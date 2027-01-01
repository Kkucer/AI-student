"use client";

import { useEffect, useSyncExternalStore } from "react";
import { defaultTheme, motionKey, themeKey, themes, type Palette } from "./themes";

const eventName = "whyboard-appearance";
const getPalette = () => themes.find(t=>t.id===document.documentElement.dataset.palette)?.id ?? defaultTheme.id;
const getPaused = () => document.documentElement.dataset.motion === "paused";
const reducedMedia = "(prefers-reduced-motion: reduce)";
export const prefersReduced = () => window.matchMedia(reducedMedia).matches;
function watchReduced(notify:()=>void) {
  const media=window.matchMedia(reducedMedia);
  media.addEventListener("change",notify);
  return ()=>media.removeEventListener("change",notify);
}
export function useReducedMotion() {
  return useSyncExternalStore(watchReduced,prefersReduced,()=>true);
}

function subscribe(notify:()=>void) {
  window.addEventListener(eventName,notify);
  return ()=>window.removeEventListener(eventName,notify);
}

function apply(key:string, value:string|null) {
  const root=document.documentElement;
  if(key===themeKey) {
    const theme=themes.find(t=>t.id===value) ?? defaultTheme;
    root.dataset.palette=theme.id;
    root.dataset.theme=theme.tone;
  } else if(key===motionKey) root.dataset.motion=value==="1" ? "paused" : "";
  else return;
  window.dispatchEvent(new Event(eventName));
}

export function changeAppearance(...[key,value]:[typeof themeKey,Palette]|[typeof motionKey,"1"|"0"]) {
  apply(key,value);
  try {localStorage.setItem(key,value);return true;} catch {return false;}
}

export function useAppearance() {
  const palette=useSyncExternalStore(subscribe,getPalette,()=>defaultTheme.id);
  const paused=useSyncExternalStore(subscribe,getPaused,()=>false);
  return {palette,paused};
}

export type UpdateState={current:string;latest:string;checked:number;automatic:boolean;busy:boolean;message:string;ready:boolean;hot:boolean;autoApply:boolean;error:boolean};
export type ReaderState={running:boolean;startup:boolean;bubbleTransparency?:number};
export function desktopPreferences() {
  type Handler = {
    postMessage(command:"update:status"):Promise<UpdateState>;
    postMessage(command:string):Promise<ReaderState>;
  };
  return (window as Window & {webkit?:{messageHandlers?:{whyboardPreferences?:Handler}}}).webkit?.messageHandlers?.whyboardPreferences;
}

export function useSyncAppearance() {
  useEffect(()=>{
    function sync() {
      const paper=getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content",paper);
      void desktopPreferences()?.postMessage(`appearance:${getPalette()}:${getPaused()?1:0}`).catch(()=>{});
    }
    function storage(event:StorageEvent) {
      if(event.storageArea!==localStorage)return;
      if(event.key===null) {apply(themeKey,null);apply(motionKey,null);}
      else apply(event.key,event.newValue);
    }
    sync();
    window.addEventListener(eventName,sync);
    window.addEventListener("storage",storage);
    return ()=>{window.removeEventListener(eventName,sync);window.removeEventListener("storage",storage);};
  },[]);
}
