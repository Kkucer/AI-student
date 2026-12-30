"use client";

import { useEffect, useState } from "react";
import { isOfficialModel, officialModels } from "@/lib/tutor-provider";
import { officialName, settingsEndpoint, settingsJson, type Connection } from "./connection";

type Catalog={models:string[];dailyLimits:Record<string,number>};
type Props={saved:Connection;busy:boolean;activate:(model:string)=>void};

export function OfficialSettings({saved,busy,activate}:Props){
  const [remote,setRemote]=useState<Catalog>();
  const [error,setError]=useState("");
  const [revision,reload]=useState(0);
  const [choice,setChoice]=useState("");
  const site=saved.basic?.site;
  useEffect(()=>{
    if(!site)return;
    const controller=new AbortController();
    async function load(){
      const response=await fetch(settingsEndpoint+"/official",{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
      const data=await settingsJson(response);
      if(!Array.isArray(data.models) || !data.models.length || !data.models.every((id:unknown)=>isOfficialModel(id) && Number.isSafeInteger(data.dailyLimits?.[id])))throw new Error();
      if(!controller.signal.aborted)setRemote({models:data.models,dailyLimits:data.dailyLimits});
    }
    void load().catch(()=>{if(!controller.signal.aborted)setError("暂时无法获取官方模型列表。请检查网络后重试。");});
    return ()=>controller.abort();
  },[site,revision]);

  const catalog=site ? remote : saved.basic;
  const models=catalog?.models ?? [];
  const active=saved.shared && saved.configured ? saved.model : undefined;
  const model=models.includes(choice) ? choice : active && models.includes(active) ? active : models[0];
  const current=!!model && active===model;
  const loading=site && !remote;
  return <div className="wb-plan">
    <p className="wb-field-note wb-endpoint">免登录，无需填写 API Key。{site ? `启用后，学习内容会经 ${site} 发送给所选模型的服务商。` : ""}</p>
    {error ? <p className="wb-form-feedback error" role="alert">{error} <button className="wb-inline-action" type="button" onClick={()=>{setError("");reload(n=>n+1);}}>重试</button></p> : loading ? <p role="status">正在读取官方模型…</p> : <>
      <div className="wb-official-models" role="radiogroup" aria-label="官方模型">
        {Object.keys(officialModels).map(id=><label key={id}>
          <input type="radio" name="official-model" aria-label={officialName(id)} checked={model===id} disabled={busy || !models.includes(id)} onChange={()=>setChoice(id)}/>
          <span>{officialName(id)}<small>{!models.includes(id) ? "暂未开放" : `每天 ${catalog?.dailyLimits?.[id]} 次 · ${id==="deepseek-flash" ? "日常问答、笔记整理" : "解题、推导与追问"}`}</small></span>
        </label>)}
      </div>
      {!models.length ? <p role="status" className="wb-field-note">此版本暂未开通官方线路。你可以在上方选择其他接入方式。</p> : <>
      <p className="wb-field-note">按本机匿名访客标识分模型计次，北京时间零点恢复。每次模型调用都计次，包括重试。</p>
      {saved.shared && !models.includes(saved.model ?? "") && <p role="status">原模型已下线，请重新选择。</p>}
      {current ? <span className="wb-connection-state" data-configured="true" role="status"><i/>正在使用 {officialName(active)}</span> :
        <button type="button" className="wb-button" disabled={busy} onClick={()=>activate(model)}>{busy ? "正在切换…" : `${saved.shared ? "切换到" : "使用"} ${officialName(model)}`}</button>}
      </>}
    </>}
  </div>;
}
