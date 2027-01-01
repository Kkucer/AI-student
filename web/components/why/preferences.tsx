"use client";

import { ArrowUp, Check, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useHydrated } from "./library";
import { changeAppearance, desktopPreferences, useAppearance, useReducedMotion, type ReaderState, type UpdateState } from "./appearance";
import { motionKey, themeKey, themes } from "./themes";

function Switch({label,hint,checked,disabled,onChange}:{
  label:string;hint?:string;checked:boolean;disabled?:boolean;onChange:()=>void;
}) {
  return <label className="wb-preference">
    <span>{label}{hint && <small>{hint}</small>}</span>
    <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={onChange}/>
  </label>;
}

function Updates(){
  const [state,setState]=useState<UpdateState>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    let active=true,request=0;
    function refresh(){
      const id=++request;
      void desktopPreferences()?.postMessage("update:status").then(value=>{
        if(active && id===request){setState(value);setError(false);}
      }).catch(()=>{if(active && id===request)setError(true);});
    }
    refresh();window.addEventListener("whyboard-update",refresh);
    return ()=>{active=false;window.removeEventListener("whyboard-update",refresh);};
  },[]);
  useEffect(()=>{
    if(!state?.autoApply || state.busy)return;
    let timer:number;
    function reset(){
      clearTimeout(timer);
      timer=window.setTimeout(()=>{
        if(document.hidden || document.querySelector('.wb-settings-form[data-edited=true],.wb-settings-form :focus')){reset();return;}
        void desktopPreferences()?.postMessage("update:idle").catch(()=>setError(true));
      },30_000);
    }
    const events=["keydown","pointerdown","wheel","input","visibilitychange","focusout"];
    reset();events.forEach(name=>document.addEventListener(name,reset));
    return ()=>{clearTimeout(timer);events.forEach(name=>document.removeEventListener(name,reset));};
  },[state?.autoApply,state?.busy]);
  async function send(action:string){
    try {await desktopPreferences()!.postMessage(`update:${action}`);setError(false);}
    catch {setError(true);}
  }
  const busy=!state || state.busy;
  return <section className="wb-updates" aria-labelledby="updates" aria-busy={!!state?.busy}>
    <div className="wb-update-head">
      <div><h2 id="updates">软件更新</h2>
        <p>Whyboard {state?.current}{!!state?.checked && <> · 上次检查 {new Date(state.checked*1000).toLocaleString("zh-CN",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"})}</>}</p>
      </div>
      <button type="button" className="wb-quiet-button" disabled={busy} onClick={()=>void send("check")}><RefreshCw size={15} aria-hidden="true"/>检查更新</button>
    </div>
    <Switch label="自动热更新" hint="每天检查并下载新版本。设置页空闲 30 秒后，自动退出空闲的伴读并应用网页更新。重启前会先询问你。"
      checked={!!state?.automatic} disabled={!state} onChange={()=>void send(state?.automatic ? "off" : "on")}/>
    <div className="wb-update-actions">
      <p role={error || state?.error ? "alert" : "status"}>{error ? "无法读取更新状态，请重新打开设置。" : state?.message || "从 GitHub 私有仓库检查更新，需要本机 Git 和 SSH 访问权限。"}</p>
      {state?.latest && <button className="wb-button" type="button" disabled={busy} onClick={()=>void send(state.ready ? "install" : "download")}>
        {state.ready ? state.hot ? "立即热更新" : "安装并重启" : `下载 ${state.latest}`}</button>}
      <button className="wb-inline-action" type="button" disabled={busy} onClick={()=>void send("local")}>选择本地安装包…</button>
    </div>
  </section>;
}

const bubbleMark="M9.76 13.4 13.4 24.6 18.58 15.08 22.5 24.6 28.24 13.4";
function BubbleTransparency({initial}:{initial:number}) {
  const [percent,setPercent]=useState(initial);
  const [error,setError]=useState(false);
  const revision=useRef(0);
  async function change(value:number){
    const request=++revision.current;
    setPercent(value);setError(false);
    try {
      const saved=await desktopPreferences()!.postMessage(`bubble:${value}`);
      if(request===revision.current && saved.bubbleTransparency!==value)setError(true);
    } catch {if(request===revision.current)setError(true);}
  }
  const opacity=1-percent/100;
  const depth=Math.min(opacity,1-opacity);
  const white=(alpha:number)=>`rgba(255,255,255,${alpha})`;
  return <div className="wb-bubble-setting">
    <label htmlFor="bubble-transparency">悬浮球背景透明度<small>数值越高，白色圆底越透明，W 保持清晰。</small></label>
    <div className="wb-bubble-control">
      <span className="wb-bubble-preview" aria-hidden="true">
        <svg width="38" height="38" viewBox="0 0 38 38" strokeLinejoin="round" strokeLinecap="round" fill="none" style={{
          background:`radial-gradient(ellipse 31% 12.5% at 28% 15.5%,${white(1.36*depth)},${white(0)}),
            radial-gradient(ellipse 32% 16% at 77% 84%,${white(0.84*depth)},${white(0)}),
            linear-gradient(${white(opacity+0.16*depth)},${white(opacity-0.20*depth)} 42%,${white(opacity-0.36*depth)} 72%,${white(opacity+0.18*depth)})`,
        }}>
          <path d={bubbleMark} stroke="var(--bubble-outline)" strokeOpacity="0.9" strokeWidth="4.464"/>
          <path d={bubbleMark} stroke="var(--bubble-ink,var(--scene-accent))" strokeWidth="2.464"/>
        </svg>
      </span>
      <input type="range" id="bubble-transparency" min="0" max="100" step="1" value={percent}
        aria-valuetext={`${percent}%`} onChange={event=>void change(event.currentTarget.valueAsNumber)}/>
      <output htmlFor="bubble-transparency">{percent}%</output>
      <button type="button" className="wb-inline-action" disabled={percent===50 && !error} onClick={()=>void change(50)}>恢复默认</button>
    </div>
    {error && <p role="alert">未能保存透明度，请重新调整。</p>}
  </div>;
}

function ReaderControls() {
  const [state,setState]=useState<ReaderState>();
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    let version=0;
    function refresh() {
      const request=++version;
      void desktopPreferences()?.postMessage("status").then(result=>{
        if(version===request)setState(result);
      }).catch(()=>{if(version===request)setError("无法读取伴读状态，请重新打开设置。");});
    }
    refresh();
    window.addEventListener("whyboard-reader-change",refresh);
    window.addEventListener("focus",refresh);
    return ()=>{
      version++;
      window.removeEventListener("whyboard-reader-change",refresh);
      window.removeEventListener("focus",refresh);
    };
  },[]);
  async function update(action:string) {
    setPending(true);setError("");
    try {setState(await desktopPreferences()!.postMessage(action));}
    catch {setError("未能更改伴读设置，请重试。");}
    finally {setPending(false);}
  }
  return <>
    <Switch label="桌面伴读" hint={state?.running ? "关闭伴读或退出 Whyboard 会关闭 PDF，并丢弃未发送的伴读草稿。" : "打开悬浮提问框，阅读时可随时框选提问。"}
      checked={!!state?.running} disabled={!state || pending} onChange={()=>void update(state?.running ? "close" : "open")}/>
    <Switch label="启动 Whyboard 时自动打开伴读" checked={!!state?.startup} disabled={!state || pending}
      onChange={()=>void update(state?.startup ? "startup:0" : "startup:1")}/>
    {typeof state?.bubbleTransparency==="number" && <BubbleTransparency initial={state.bubbleTransparency}/>}
    {error && <p role="alert">{error}</p>}
    <Updates/>
  </>;
}

export function Preferences() {
  const {palette,paused}=useAppearance();
  const hydrated=useHydrated();
  const desktop=hydrated && !!desktopPreferences();
  const reduced=useReducedMotion() && hydrated;
  const [saved,setSaved]=useState(true);
  return <section className="wb-preferences" aria-label="使用偏好">
    <fieldset><legend>主题</legend>
      <div className="wb-palettes">
        {themes.map(theme=><label key={theme.id}>
          <input type="radio" name="theme" value={theme.id} checked={theme.id===palette}
            onChange={()=>setSaved(changeAppearance(themeKey,theme.id))}/>
          <span className="wb-swatch" data-palette={theme.id} aria-hidden="true">
            <i>ƒ(x)</i><span><ArrowUp size={13} strokeWidth={2.4}/></span>
          </span>
          <span className="wb-swatch-name">{theme.name}{theme.id===palette && <Check size={15} strokeWidth={2.4} aria-hidden="true"/>}</span>
        </label>)}
      </div>
    </fieldset>
    <Switch label="暂停动画" hint={reduced && !paused ? "系统已开启减少动态效果，背景和页面切换动画已暂停。" : desktop ? "停止背景和页面切换动画，伴读批注一次显示完整内容。" : "停止背景和页面切换动画。"}
      checked={paused} onChange={()=>setSaved(changeAppearance(motionKey,paused?"0":"1"))}/>
    {!saved && <p role="alert">无法保存外观偏好，更改仅在本页生效。</p>}
    {desktop && <ReaderControls/>}
  </section>;
}
