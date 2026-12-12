"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isModelId, modelProviders, type ModelProvider } from "@/lib/tutor-provider";
import { useConnection, readConnection, settingsEndpoint, type Connection } from "./connection";

type Operation = "save" | "test" | "remove";
const providerIds = Object.keys(modelProviders) as ModelProvider[];

function ConnectionForm({saved, onSaved}:{saved:Connection;onSaved:(state:Connection)=>void}) {
  const [provider,setProvider] = useState<ModelProvider>(saved.provider ?? "deepseek");
  const [model,setModel] = useState(saved.model ?? modelProviders[provider].defaultModel);
  const [operation,setOperation] = useState<Operation | null>(null);
  const [feedback,setFeedback] = useState<{error:boolean; text:string} | null>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const retain = saved.configured && saved.provider === provider;
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function perform(action: Operation) {
    if (controller.current) return;
    const key = keyInput.current?.value.trim();
    if (action !== "remove") {
      if (!isModelId(model.trim())) {setFeedback({error:true,text:"请填写服务商提供的模型 ID。"});return;}
      if (!key && !retain) {setFeedback({error:true,text:"请填写此服务商的 API Key。"});keyInput.current?.focus();return;}
    }
    const request = new AbortController();
    controller.current = request;
    const timeout = window.setTimeout(()=>request.abort("timeout"),42000);
    setOperation(action); setFeedback(null);
    try {
      const response = await fetch(action === "test" ? `${settingsEndpoint}/test` : settingsEndpoint,{
        signal:request.signal,cache:"no-store",method:action==="remove"?"DELETE":action==="test"?"POST":"PUT",
        headers:{"Content-Type":"application/json"},
        ...(action!=="remove" ? {body:JSON.stringify({provider,model:model.trim(),...(key ? {apiKey:key}: {})})}:{}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "模型设置暂时无法保存。请重试。");
      if (action === "test") {
        if (data.ok !== true) throw new Error("未收到连接测试结果，请重试。");
        setFeedback({error:false,text:"模型已响应测试请求。"});
      } else {
        const updated = readConnection(data);
        if (keyInput.current) keyInput.current.value="";
        onSaved(updated);
        setFeedback({error:false,text:action==="save" ? "连接已保存。现在可以返回学习，选择联网模型。" : "连接已移除。"});
      }
    } catch (error) {
      if (!request.signal.aborted || request.signal.reason === "timeout") {
        setFeedback({error:true,text:request.signal.aborted ? "连接请求超时，请重试。" : error instanceof Error && error.name !== "TypeError" ? error.message : "无法连接设置服务，请重试。"});
      }
    } finally { clearTimeout(timeout);controller.current=null;setOperation(null); }
  }

  const busy = operation !== null;
  return <form className="wb-settings-form" onSubmit={e=>{e.preventDefault();void perform("save");}}>
    <div className="wb-form-head"><h2><KeyRound size={21} strokeWidth={1.6} aria-hidden="true"/>模型连接</h2>
      <span className="wb-connection-state" data-configured={saved.configured}><i/>{saved.configured ? "已保存" : "待配置"}</span></div>
    <fieldset disabled={busy || saved.scope==="unavailable"}>
      <div className="wb-fields-row"><label>服务商<select value={provider} onChange={e=>{
        const next=e.target.value as ModelProvider;setProvider(next);setModel(next===saved.provider && saved.model?saved.model:modelProviders[next].defaultModel);
        if (keyInput.current) keyInput.current.value="";setFeedback(null);
      }}>{providerIds.map(id=><option key={id} value={id}>{modelProviders[id].label}</option>)}</select></label>
      <label>模型 ID<input type="text" autoComplete="off" spellCheck={false} value={model} list="wb-model-options" maxLength={160} onChange={e=>{setModel(e.target.value);setFeedback(null);}} required/>
        <datalist id="wb-model-options">{modelProviders[provider].models.map(item=><option key={item.id} value={item.id}/>)}</datalist></label></div>
      <label>API Key<input ref={keyInput} type="password" spellCheck={false} autoComplete="off" maxLength={1024} placeholder={retain ? "已保存密钥，留空可继续使用" : "粘贴服务商提供的密钥"}/></label>
      <p className="wb-field-note">{saved.reason || "密钥由服务端保存。可以先测试连接，再保存配置。"}</p>
      <div className="wb-form-actions"><button className="wb-button" type="submit">{operation === "save" ? "正在保存…" : "保存连接"}<Check size={17} aria-hidden="true"/></button>
        <button className="wb-quiet-button" type="button" onClick={()=>void perform("test")}>{operation === "test" ? "正在测试…" : "测试连接"}</button>
        {saved.configured && <button className="wb-remove-connection" type="button" onClick={()=>void perform("remove")}>{operation === "remove" ? "正在移除…" : "移除连接"}</button>}
      </div>
    </fieldset>
    {saved.scope === "unavailable" && <p role="status" className="wb-settings-unavailable">{saved.reason}</p>}
    {feedback && <p className={`wb-form-feedback ${feedback.error ? "error" : "success"}`} role={feedback.error?"alert":"status"}>{feedback.text}</p>}
  </form>;
}

const learningKeys = new Set(["whyboard:atlas-reorganizations:v1", "whyboard:sessions:v1", "whyboard:concept:sessions:v1", "whyboard:exam-plan:v1"]);
const learningPrefixes = ["whyboard:desk:v1:", "whyboard:concept:notes:v1:", "whyboard:memory:v1:event:", "whyboard:exam-paper:v1:"];

function LearningReset() {
  const [confirm,setConfirm]=useState(false);
  const [error,setError]=useState(false);
  function clear() {
    try {
      const storage=window.localStorage;
      const keys=Array.from({length:storage.length},(_,index)=>storage.key(index));
      for (const key of keys) if (key && (learningKeys.has(key) || learningPrefixes.some(prefix=>key.startsWith(prefix)))) storage.removeItem(key);
      window.sessionStorage.removeItem("whyboard:question-draft:v1");
      window.location.replace("/learn");
    } catch { setError(true); }
  }
  return <section aria-label="学习数据" className="wb-learning-reset">
    {confirm ? <>
      <p>清空当前浏览器的学习记录、图谱、复习进度和往期考卷后无法恢复。模型连接会保留。</p>
      <div className="wb-form-actions">
        <button type="button" className="wb-quiet-button" onClick={()=>{setConfirm(false);setError(false);}}>取消</button>
        <button type="button" className="wb-quiet-button" onClick={clear}>确认清空学习数据</button>
      </div>
      {error && <p role="alert">暂时无法清空浏览器中的学习数据，请重试。</p>}
    </> : <button type="button" className="wb-inline-action" onClick={()=>setConfirm(true)}>清空学习数据</button>}
  </section>;
}

export function ModelSettings() {
  const {connection,error,setConnection,reload}=useConnection();
  return <section className="wb-settings-page wb-wrap"><div className="wb-settings-content">
    <Link href="/learn" className="wb-back"><ArrowLeft size={16} aria-hidden="true"/> 返回学习</Link>
    <div className="wb-page-title"><h1>模型设置</h1><p>连接自己的模型，学习自选题目，批阅复述或进行问答复习。</p></div>
    {connection ? <ConnectionForm saved={connection} onSaved={setConnection}/> : error ? <div className="wb-form-feedback error" role="alert">{error} <button className="wb-inline-action" type="button" onClick={reload}>重新读取</button></div> : <p className="wb-reading-status" role="status"><LoaderCircle size={16} className="wb-spin"/>正在读取连接…</p>}
    <p className="wb-settings-foot"><Link href="/learn">开始学习 <ArrowRight size={15} aria-hidden="true"/></Link></p>
    <LearningReset/>
  </div></section>;
}
