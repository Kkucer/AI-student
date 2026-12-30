"use client";

import { useEffect, useRef, useState } from "react";
import { announceConnectionChange, getConnection, settingsEndpoint, settingsJson, type Connection } from "./connection";

type Account={id:string;label:string;enabled:boolean;signedIn:boolean;model?:string};
type Login={id:string;url:string};
type Model={id:string;name:string};
type Props={saved:Connection;onSaved:(next:Connection)=>void;onBusy:(busy:boolean)=>void};
const usage=<a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">管理用量</a>;
async function request(action:string,id?:string,model?:string){
  const response=await fetch(settingsEndpoint+"/chatgpt",{method:"POST",headers:{"Content-Type":"application/json"},
    cache:"no-store",body:JSON.stringify({action,id,model}),signal:AbortSignal.timeout(40_000)});
  return settingsJson(response);
}
function problem(error:unknown){
  return error instanceof Error && !(error instanceof TypeError) ? error.message : "无法连接本机授权服务，请重试。";
}

export function ChatGPTSettings({saved,onSaved,onBusy}:Props){
  const [accounts,setAccounts]=useState<Account[]>([]);
  const [choice,setChoice]=useState<string>();
  const [login,setLogin]=useState<Login>();
  const [waiting,setWaiting]=useState(false);
  const [models,setModels]=useState<Model[]>([]);
  const [model,setModel]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [revision,reload]=useState(0);
  const welcome=useRef<HTMLDialogElement>(null);
  const selected=choice ?? saved.chatgpt ?? accounts[0]?.id ?? "";
  const account=accounts.find(a=>a.id===selected);
  const current=account && account.id===saved.chatgpt && saved.configured;
  const locked=waiting || busy;
  useEffect(()=>{onBusy(locked);return ()=>onBusy(false);},[locked,onBusy]);
  useEffect(()=>{
    let disposed=false,attempt:Login|undefined;
    const load=async()=>{
      const list=await request("list");
      if(disposed)return;
      setAccounts(list.accounts);
      const id=choice ?? list.active ?? list.accounts[0]?.id ?? "";
      const user:Account|undefined=list.accounts.find((a:Account)=>a.id===id);
      attempt=await request("prepare",id);
      if(disposed){void request("cancel",attempt?.id).catch(()=>{});return;}
      setLogin(attempt);
      if(user?.enabled){
        const result=await request("models",id);
        if(disposed)return;
        setModels(result.models);
        setModel(result.models.some((m:Model)=>m.id===user.model) ? user.model : result.models[0]?.id);
      }
    };
    void load().catch(e=>{if(!disposed)setError(problem(e));});
    return ()=>{
      disposed=true;
      if(attempt)void request("cancel",attempt.id).catch(()=>{});
    };
  },[choice,revision]);
  useEffect(()=>{
    if(!login || waiting)return;
    const renew=window.setTimeout(()=>reload(n=>n+1),540_000);
    return ()=>clearTimeout(renew);
  },[login,waiting]);

  function reset(id?:string){
    setWaiting(false);setModel("");setModels([]);setLogin(undefined);setChoice(id);setError("");setNotice("");
    reload(n=>n+1);
  }
  useEffect(()=>{
    if(!waiting || !login)return;
    let disposed=false,timer:number;
    const check=async()=>{
      try {
        const result=await request("status",login.id);
        if(disposed)return;
        if(result.account){reset(result.account);return;}
        timer=window.setTimeout(check,1200);
      }catch(e){if(!disposed){reset(selected);setError(problem(e));}}
    };
    timer=window.setTimeout(check,900);
    return ()=>{disposed=true;clearTimeout(timer);};
  },[waiting,login,selected]);

  async function change(action:"activate"|"disconnect"){
    setBusy(true);setError("");setNotice("");
    try {
      const result=await request(action,selected,model);
      const next=await getConnection(AbortSignal.timeout(12_000));
      onSaved(next);announceConnectionChange();
      if(action==="activate" && result.welcome)welcome.current?.showModal();
      if(action==="disconnect"){
        reset(selected);
        setNotice(result.revoked ? "已断开此账号。" : "已从本机退出。未能确认远端撤销，请在 ChatGPT 设置中断开 Whyboard。");
      }
    }catch(e){setError(problem(e));}
    finally{setBusy(false);}
  }

  return <div className="wb-plan">
    <p className="wb-field-note">用系统浏览器登录并允许 Whyboard 使用 ChatGPT 订阅，无需 API Key。可用模型、额度和额外点数取决于你的套餐与工作区设置。{usage}</p>
    {accounts.length>0 && <label>ChatGPT 账号<select disabled={locked} value={selected ?? ""} onChange={e=>reset(e.target.value)}>
      {accounts.map(a=><option value={a.id} key={a.id}>{a.label}{a.id===saved.chatgpt && saved.configured ? "（使用中）" : !a.signedIn ? "（已退出）" : ""}</option>)}
      <option value="">添加账号或工作区</option>
    </select></label>}
    {account?.signedIn && !account.enabled && <p className="wb-field-note">已登录。请再次授权，勾选允许使用 ChatGPT 订阅额度。</p>}
    {waiting ? <div className="wb-form-actions wb-plan-wait"><span role="status">请在浏览器完成授权，再回到这里。</span>
      <button className="wb-inline-action" type="button" onClick={()=>reset(selected)}>取消登录</button></div> : <>
      {models.length>0 && <label>订阅可用模型<select value={model} disabled={busy} onChange={event=>setModel(event.target.value)}>
        {models.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>}
      <div className="wb-form-actions">
        {models.length>0 && <button type="button" className="wb-button" disabled={busy || (current && saved.model===model)} onClick={()=>void change("activate")}>
          {current && saved.model===model ? "正在使用 ChatGPT 订阅" : current ? "切换模型" : "使用 ChatGPT 订阅"}</button>}
        {login && !busy && <a className={models.length ? "wb-inline-action" : "wb-chatgpt-login"} data-oai-siwc-button="" href={login.url} target="_blank" rel="noreferrer"
          onClick={()=>{setWaiting(true);setError("");setNotice("");}}>{models.length ? "重新授权" : "Continue with ChatGPT"}</a>}
        {!login && !error && <span role="status">正在准备授权…</span>}
        {account?.signedIn && <button className="wb-remove-connection" type="button" disabled={busy} onClick={()=>void change("disconnect")}>断开授权</button>}
      </div>
    </>}
    {notice && <p role="status" className="wb-form-feedback">{notice}</p>}
    {error && <p role="alert" className="wb-form-feedback error">{error} <button type="button" className="wb-inline-action" onClick={()=>reset(selected)}>重试</button></p>}
    <dialog ref={welcome} className="wb-plan-welcome" aria-label="已启用 ChatGPT 订阅">
      <h2>已启用 ChatGPT 订阅</h2><p>学习、伴读和整理笔记等模型请求会使用你的 ChatGPT 额度。你可以随时在 ChatGPT 设置中{usage}。</p>
      <button className="wb-button" type="button" onClick={()=>welcome.current?.close()}>知道了</button>
    </dialog>
  </div>;
}
