"use client";

import { InlineMath } from "@/components/inline-math";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { showModal } from "./modal";
import { ArrowRight, ExternalLink, RefreshCw } from "lucide-react";
import { modelProviders, readTarget, targetIdentity } from "@/lib/tutor-provider";
import { readStudyResponse, streamType, type OnPreview } from "@/lib/whyboard/stream";
import { lessonSnapshot } from "@/lib/whyboard/resume";
import { resolveStudyMaterials } from "@/lib/whyboard/resolve-materials";
import type { BookRequest, ChapterRequest, ConceptPlan, LessonRequest, ListenRequest, Plan, ResumeRequest } from "@/lib/whyboard/types";
import { isRecord } from "@/lib/whyboard/validation";
import { useConnection, type Connection } from "./connection";
import { liveLessonPrefix } from "./drafts";

type Target = Pick<ResumeRequest,"target"|"model">;
type Options = {onPreview?:OnPreview;background?:boolean;timeoutMs?:number;branch?:{plan:Plan;joins:string[]}};
type RequestLesson = (input:LessonRequest,signal:AbortSignal,options?:Options)=>Promise<Record<string,unknown>>;
type Prompt = {message:string;disconnected:boolean;finish:(target?:Target)=>void};
const Requests=createContext<RequestLesson|null>(null);
export function useLessonRequest() {
  const request=useContext(Requests);
  if (!request) throw new Error("学习记录尚未打开。");
  return request;
}

class LessonFailure extends Error {
  constructor(message:string,readonly recoverable:boolean,readonly disconnected:boolean) { super(message); }
}
export async function post(input:LessonRequest|ResumeRequest|ListenRequest|ChapterRequest|BookRequest,signal:AbortSignal,ms:number,onPreview?:OnPreview) {
  const timeout=AbortSignal.timeout(ms);
  try {
    const response=await fetch("/api/whyboard",{method:"POST",cache:"no-store",signal:AbortSignal.any([signal,timeout]),
      headers:{"Content-Type":"application/json",...(onPreview && {Accept:streamType})},body:JSON.stringify(input)});
    const {data,status}=await readStudyResponse(response,onPreview);
    signal.throwIfAborted();
    if (!isRecord(data)) throw new Error("学习服务没有返回完整内容，原记录已保留。");
    if (status>=400) {
      const recoverable=(status===410 && data.code==="lesson-expired") ||
        (status===409 && (data.code==="model-changed" || data.code==="connection-required"));
      const message=data.code==="connection-required" ? "在线连接已断开，请先在设置中连接模型。" :
        typeof data.message==="string" ? data.message : "请求未完成，请重试。";
      throw new LessonFailure(message,recoverable,data.code==="connection-required");
    }
    return data;
  } catch(error) {
    if (timeout.aborted && !signal.aborted) throw new Error("等待回复超时，输入已保留。请再试一次。");
    throw error;
  }
}

// IDs in the saved notebook and proof must stay stable. Only translate IDs at the network boundary.
const aliasKey=(id:string)=>liveLessonPrefix+id;
const validAlias=(id:unknown):id is string=>typeof id==="string" && /^(?:concept-)?model-[a-f0-9-]{36}$/.test(id);
function readAlias(id:string) {
  try {
    const value=sessionStorage.getItem(aliasKey(id));
    if (validAlias(value)) return value;
  } catch { /* The current tab can keep using its in-memory map. */ }
  return id;
}
export function LessonAccess({plan,children}:{plan:Plan|ConceptPlan;children:ReactNode}) {
  const aliases=useRef(new Map<string,string>());
  const pending=useRef<Prompt|null>(null);
  const mounted=useRef(false);
  const [prompt,setPrompt]=useState<Prompt|null>(null);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;pending.current?.finish();};
  },[]);
  const request=useCallback<RequestLesson>(async (input,signal,options={})=>{
    if ("materials" in input && input.materials?.some(item=>item.ocrFile)) {
      input={...input,materials:await resolveStudyMaterials(input.materials,signal)};
    }
    const {planId}=input;
    const liveId=()=>input.source==="model" ? aliases.current.get(planId) ?? readAlias(planId) : planId;
    async function send(id:string) {
      const data=await post({...input,planId:id},signal,options.timeoutMs ?? 65_000,options.onPreview);
      if (input.action!=="prepare") return data;
      if (data.planId!==id) throw new Error("未收到本次学习的内容，请重试。");
      return {...data,planId};
    }
    const original=liveId();
    try { return await send(original); }
    catch(error) {
      if (input.source!=="model" || !(error instanceof LessonFailure) || !error.recoverable) throw error;
      signal.throwIfAborted();
      // A background atlas job or an already hidden page should never interrupt the learner.
      if (options.background || !mounted.current) throw new Error(error.message+" 点击重试可确认连接。");
      if (original!==liveId()) return send(liveId());
      const branch=planId!==plan.id ? options.branch : undefined;
      const saved=branch?.plan ?? plan;
      if (saved.id!==planId || saved.source!=="model") throw error;
      if (pending.current) throw new Error("请先完成当前的恢复确认，再重试。");
      const target=await new Promise<Target|undefined>(resolve=>{
        const cancel=()=>finish();
        function finish(value?:Target) {
          signal.removeEventListener("abort",cancel);
          pending.current=null;
          setPrompt(null);
          resolve(value);
        }
        signal.addEventListener("abort",cancel,{once:true});
        pending.current={message:error.message,disconnected:error.disconnected,finish};
        setPrompt(pending.current);
      });
      signal.throwIfAborted();
      if (!target) throw new Error("已保留本地进度，需要时可重试。");
      const data=await post({action:"resume",source:"model",...target,lesson:lessonSnapshot(saved,branch?.joins)},signal,15_000);
      if (data.kind!=="resumed" || !validAlias(data.planId)) throw new Error("暂时无法恢复这份讲解，原记录已保留。");
      aliases.current.set(planId,data.planId);
      try { sessionStorage.setItem(aliasKey(planId),data.planId); } catch { /* Keep the in-memory alias. */ }
      signal.throwIfAborted();
      return send(data.planId);
    }
  },[plan]);
  return <Requests.Provider value={request}>{children}
    {prompt && <ResumeDialog prompt={prompt} title={plan.title}/>}
  </Requests.Provider>;
}

function selectedTarget(connection:Connection|null):Target|undefined {
  if (!connection?.configured || !connection.model) return;
  const {provider,model}=connection;
  if(connection.shared)return {target:"whyboard:official",model};
  if(!provider)return;
  if(connection.chatgpt)return {target:`chatgpt:${connection.chatgpt}`,model};
  if (provider!=="custom") return {target:provider,model};
  const config=readTarget(connection,connection.scope==="local");
  if (config) return {target:targetIdentity({provider,model,...config}),model};
}
function ResumeDialog({prompt,title}:{prompt:Prompt;title:string}) {
  const {connection,error,reload}=useConnection();
  const target=selectedTarget(connection);
  const provider=connection?.provider;
  const name=connection?.shared ? "Whyboard 官方" : connection?.chatgpt ? "ChatGPT 订阅" : provider==="custom" ? connection?.providerName : provider && modelProviders[provider].label;
  return <dialog className="wf-editor wb-resume" ref={showModal} aria-labelledby="wb-resume-heading"
    onCancel={event=>{event.preventDefault();prompt.finish();}}>
    <div className="wf-editor-body">
      <h2 id="wb-resume-heading">继续这份学习</h2>
      <p>{target && prompt.disconnected ? "模型已重新连接，可以从本地记录恢复。" : prompt.message}</p>
      <strong><InlineMath text={title}/></strong>
      {target && !error ? <>
        <p>将用本地保存的题目、讲解和已有练习恢复教案，保留原进度。不会重新上传原题附件。</p>
        <p>确认后会用 <b>{name} · {target.model}</b> 重试刚才的操作，{connection?.shared ? "会占用官方额度" : "可能产生模型费用"}。</p>
        {provider==="custom" && <p className="wb-resume-host">{connection?.baseUrl}</p>}
      </> : error || connection ? <>
        <p role="alert">{error || "请在新标签页保存模型连接，然后回到这里重新检查。"}</p>
        <a className="wb-inline-action" href="/settings" target="_blank" rel="noopener">打开模型设置<ExternalLink size={15}/></a>
      </> : <p role="status">正在确认当前模型…</p>}
    </div>
    <div className="wf-editor-foot">
      <button type="button" className="wb-quiet-button" onClick={()=>prompt.finish()}>暂不恢复</button>
      {target && !error ? <button type="button" className="wb-button" onClick={()=>prompt.finish(target)}>恢复并继续<ArrowRight size={16}/></button> :
        <button type="button" className="wb-button" disabled={!error && !connection} onClick={reload}>重新检查<RefreshCw size={16}/></button>}
    </div>
  </dialog>;
}
