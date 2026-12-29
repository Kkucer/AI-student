"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ArrowUpRight, X } from "lucide-react";

const key="whyboard:reader-ready:v1";
type Ready={id:string;concept:boolean;title:string};
const href=({id,concept}:Ready)=>`/learn?${concept?"concept":"session"}=${id}`;
function snapshot(){try{return localStorage.getItem(key);}catch{return null;}}
function latest(raw:string|null):Ready|undefined{
  try{
    const item=raw && JSON.parse(raw);
    if(typeof item?.id==="string" && /^[a-f0-9-]{36}$/i.test(item.id) && typeof item.title==="string" && typeof item.concept==="boolean")return item;
  }catch{ /* A damaged shortcut must not affect the saved lessons. */ }
}
function subscribe(notify:()=>void){
  const remote=(event:StorageEvent)=>{if(!event.key || event.key===key)notify();};
  window.addEventListener("storage",remote);window.addEventListener(key,notify);
  return ()=>{window.removeEventListener("storage",remote);window.removeEventListener(key,notify);};
}
export function publishLesson(item:Ready){
  try{localStorage.setItem(key,JSON.stringify(item));window.dispatchEvent(new Event(key));}
  catch{ /* The full lecture is already in learning history. */ }
}
export function dismissLesson(id:string){
  if(latest(snapshot())?.id===id){localStorage.removeItem(key);window.dispatchEvent(new Event(key));}
}
export function readyLessonUrl(){
  const item=latest(snapshot());
  return item && href(item);
}
export function ReaderNotice(){
  const item=latest(useSyncExternalStore(subscribe,snapshot,()=>null));
  if(!item)return null;
  return <div className="wb-reader-notice" role="status">
    <Link href={href(item)} prefetch={false}><span>伴读讲解已生成：{item.title}</span><ArrowUpRight size={16} aria-hidden="true"/></Link>
    <button type="button" aria-label="收起伴读提醒" onClick={()=>dismissLesson(item.id)}><X size={15}/></button>
  </div>;
}
