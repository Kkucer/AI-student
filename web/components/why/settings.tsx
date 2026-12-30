"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiPaths, apiProtocolFromUrl, gatewayBaseUrl, isModelId, modelProviders, presetProtocol, readTarget, type ApiProtocol, type CustomTarget, type ModelConfig, type Preset } from "@/lib/tutor-provider";
import { announceConnectionChange, getConnection, useConnection, readConnection, settingsEndpoint, settingsFailure, settingsJson, type Connection } from "./connection";
import { clearDrafts } from "./drafts";
import { Preferences } from "./preferences";
import { ChatGPTSettings } from "./chatgpt-settings";
import { OfficialSettings } from "./official-settings";

type Operation = "save" | "test" | "remove" | "models";
const presets = Object.keys(modelProviders) as Preset[];
type FormFields = CustomTarget & {model:string};

function presetFields(id:Preset):FormFields {
  const preset=modelProviders[id];
  return {providerName:preset.label,baseUrl:preset.baseUrl,protocol:presetProtocol(id),model:preset.defaultModel};
}
function initialFields(saved:Connection):FormFields {
  if(saved.shared || saved.chatgpt)return {providerName:"",model:"",baseUrl:"",protocol:"chat"};
  if (saved.provider && saved.provider!=="custom") return {...presetFields(saved.provider),model:saved.model ?? modelProviders[saved.provider].defaultModel};
  return {providerName:saved.providerName ?? "",model:saved.model ?? "",baseUrl:saved.baseUrl ?? "",protocol:saved.protocol ?? "chat"};
}
function sameTarget(a:CustomTarget,b:CustomTarget) {
  return a.providerName===b.providerName && a.baseUrl===b.baseUrl && a.protocol===b.protocol;
}
function ConnectionForm({saved, onSaved}:{saved:Connection;onSaved:(state:Connection)=>void}) {
  const [mode,setMode]=useState(saved.chatgpt ? "chatgpt" : saved.shared || (!saved.configured && saved.basic) ? "basic" : "api");
  const [switching,setSwitching]=useState(false);
  const [switchError,setSwitchError]=useState("");
  const [authorizing,setAuthorizing]=useState(false);
  const [fields,setFields] = useState(()=>initialFields(saved));
  const [apiBaseline,setApiBaseline]=useState(()=>initialFields(saved));
  const {providerName,baseUrl,protocol,model}=fields;
  const [operation,setOperation] = useState<Operation | null>(null);
  const [catalog,setCatalog] = useState<{url:string;models:string[]} | null>(null);
  // Only remember the destination. The unsaved key stays in the password input.
  const [keyUrl,setKeyUrl]=useState("");
  const [approvedUrl,setApprovedUrl]=useState("");
  const [hasDraftKey,setHasDraftKey]=useState(false);
  const [deviceDefault,setDeviceDefault]=useState(false);
  const [feedback,setFeedback] = useState<{error:boolean; text:string} | null>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const target=readTarget({...fields,baseUrl:baseUrl.trim()},saved.scope==="local");
  const address=readTarget({...fields,providerName:"draft",baseUrl:baseUrl.trim()},saved.scope==="local");
  const url=address ? gatewayBaseUrl(address.baseUrl) : "";
  const changedUrl=!!(keyUrl && url && keyUrl!==url);
  const models=catalog?.url===url ? catalog.models : [];
  const preset=presets.find(id=>modelProviders[id].label.toLowerCase()===providerName.trim().toLowerCase());
  const stored = saved.configured && !saved.shared && !saved.chatgpt;
  const editingOwn = stored && !saved.localDefault;
  const fallback = saved.localDefault && !deviceDefault;
  const retain = stored && deviceDefault===!!saved.localDefault && !!target && sameTarget(initialFields(saved),target);
  const unchanged=retain && saved.model===model.trim() && !hasDraftKey;
  function change(values:Partial<FormFields>) {
    const next={...fields,...values};
    if (next.baseUrl!==baseUrl) setApprovedUrl("");
    if (!keyUrl && hasDraftKey && values.providerName && values.baseUrl) setKeyUrl(gatewayBaseUrl(values.baseUrl));
    setFields(next);
    setFeedback(null);
  }
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function perform(action: Operation) {
    if (controller.current) return;
    const key = keyInput.current?.value.trim();
    let config:ModelConfig | undefined;
    if (action !== "remove") {
      if (!providerName.trim()) {setFeedback({error:true,text:"请填写供应商名称。"});return;}
      if (action!=="models" && !isModelId(model.trim())) {setFeedback({error:true,text:"请填写模型 ID，支持带组织名和斜杠的模型名称。"});return;}
      if (!target) {setFeedback({error:true,text:"请核对 API 地址和接口格式。地址中请勿包含查询参数或密钥。"});return;}
      if (!key && !retain) {setFeedback({error:true,text:"请填写当前供应商的 API Key。"});keyInput.current?.focus();return;}
      if (key && changedUrl && approvedUrl!==url) {
        setFeedback({error:true,text:"地址已更换。请确认是否向新地址使用这把 API Key，或填入新的密钥。"});
        return;
      }
      if (key) setKeyUrl(url);
      config = preset && sameTarget(target,presetFields(preset)) ? {provider:preset,model:model.trim()} : {provider:"custom",...target,model:model.trim()};
    }
    const request = new AbortController();
    controller.current = request;
    const timeout = window.setTimeout(()=>request.abort("timeout"),saved.scope==="local" && (action==="save" || action==="remove") ? 12_000 : 42_000);
    setOperation(action); setFeedback(null);
    try {
      const probe=action==="test" || action==="models";
      const useDefault = action==="remove" ? saved.localDefault : deviceDefault;
      const endpoint = probe ? `${settingsEndpoint}/${action}` : settingsEndpoint + (useDefault ? "?default=1" : "");
      const response = await fetch(endpoint,{
        signal:request.signal,cache:"no-store",method:action==="remove"?"DELETE":probe?"POST":"PUT",
        headers:{"Content-Type":"application/json"},
        ...(action!=="remove" ? {body:JSON.stringify({...config,...(key ? {apiKey:key}: {})})}:{}),
      });
      const data = await settingsJson(response);
      if (action==="models") {
        if (!Array.isArray(data.models) || !data.models.length || !data.models.every(isModelId)) {
          throw new Error("没有获取到可用模型。可以直接填写模型 ID。");
        }
        setCatalog({url,models:data.models});
      } else if (action === "test") {
        if (data.ok !== true) throw new Error("未收到连接测试结果，请重试。");
        setFeedback({error:false,text:"连接测试通过。模型已返回测试结果，测试不会自动保存配置。"});
      } else {
        const updated = readConnection(data);
        if (action==="save" && (saved.scope==="local" || saved.scope==="browser")) {
          // Verify the browser can use the HttpOnly session cookie before clearing the field.
          const confirmed=await getConnection(request.signal);
          if (!confirmed.configured || confirmed.shared || confirmed.temporary || confirmed.localDefault!==deviceDefault || !sameTarget(initialFields(confirmed),initialFields(updated)) || confirmed.model!==updated.model) {
            throw new Error("没有读回刚保存的连接。请允许本站使用 Cookie 后重试。");
          }
        }
        if (keyInput.current) keyInput.current.value="";
        setHasDraftKey(false);
        setKeyUrl("");
        setApprovedUrl("");
        if (action==="remove") setCatalog(null);
        setFields(initialFields(updated));
        setApiBaseline(initialFields(updated));
        setDeviceDefault(false);
        onSaved(updated);
        announceConnectionChange();
        setFeedback({error:false,text:action==="save" ? (updated.localDefault ? "已设为本机默认，允许本机其他浏览器使用。" : "个人连接已保存，下次打开会自动使用。")
          : updated.localDefault ? "已移除当前连接，已恢复本机默认。" : saved.localDefault ? "本机默认连接和密钥已移除。" : "连接已移除。"});
      }
    } catch (error) {
      if (!request.signal.aborted || request.signal.reason === "timeout") {
        const message=!request.signal.aborted && error instanceof Error && !(error instanceof TypeError) ?
          error.message : settingsFailure(saved.scope==="local",request.signal.aborted);
        setFeedback({error:true,text:(action==="test" ? "模型测试失败。" : action==="models" ? "查询列表失败。" : "")+message});
      }
    } finally { clearTimeout(timeout);controller.current=null;setOperation(null); }
  }

  const busy = operation !== null || switching;
  const apiEdited=!sameTarget(fields,apiBaseline) || model!==apiBaseline.model || hasDraftKey || deviceDefault;
  const confirmApi=!!saved.chatgpt || !!saved.shared;
  const showApi=mode==="api" && !confirmApi;
  async function switchSource(modelId?:string){
    const request=new AbortController();
    controller.current=request;
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(15000)]);
    setSwitching(true);setSwitchError("");setFeedback(null);
    try {
      await settingsJson(await fetch(settingsEndpoint,{method:"POST",cache:"no-store",signal,headers:{"Content-Type":"application/json"},
        body:JSON.stringify(modelId ? {source:"basic",model:modelId} : {source:"api"})}));
      const updated=await getConnection(signal);
      if(modelId ? !updated.shared || !updated.configured || updated.model!==modelId : updated.shared || updated.chatgpt){
        throw new Error("未能确认接入方式，请允许 Cookie 后重试。");
      }
      if(!modelId){
        if(!apiEdited)setFields(initialFields(updated));
        setApiBaseline(initialFields(updated));
      }
      onSaved(updated);announceConnectionChange();
    }catch(error){
      if(!request.signal.aborted)setSwitchError(error instanceof Error && !(error instanceof TypeError) && !signal.aborted ? error.message : "暂时无法确认接入方式，请重试。");
    }finally{controller.current=null;setSwitching(false);}
  }
  return <form className="wb-settings-form" noValidate={!showApi} data-edited={apiEdited || busy || authorizing} onSubmit={e=>{e.preventDefault();if(showApi)void perform("save");}}>
    {saved.scope!=="unavailable" && <label>接入方式<select value={mode} disabled={busy || authorizing}
      onChange={event=>{setMode(event.target.value);setSwitchError("");}}>
      {(saved.basic || saved.shared) && <option value="basic">Whyboard 官方 · 基础模型{!saved.basic ? "（暂未开放）" : ""}</option>}
      {saved.scope==="local" && <option value="chatgpt">ChatGPT · 订阅授权</option>}
      <option value="api">模型服务商 · API Key</option>
    </select></label>}
    {mode==="basic" && <OfficialSettings saved={saved} busy={switching} activate={switchSource}/>}
    {mode==="chatgpt" && <ChatGPTSettings saved={saved} onSaved={onSaved} onBusy={setAuthorizing}/>}
    {mode==="api" && confirmApi && <>
      <p className="wb-field-note">切换后会恢复已保存的 API 连接，后续请求可能产生费用。若尚未配置，可以在下一步填写。已授权的 ChatGPT 账号会保留在本机。</p>
      <button type="button" className="wb-quiet-button" disabled={switching} onClick={()=>void switchSource()}>切回原连接</button>
    </>}
    {switchError && <p className="wb-form-feedback error" role="alert">{switchError}</p>}
    <div hidden={!showApi} inert={!showApi}>
    <div className="wb-form-head"><h2><KeyRound size={21} strokeWidth={1.6} aria-hidden="true"/>{saved.localDefault ? "本机默认连接" : "个人 API"}</h2>
      <span className="wb-connection-state" data-configured={unchanged || !!fallback}><i/>{fallback ? "使用中" : unchanged ? (saved.temporary ? "临时使用中" : "已保存") : stored ? "修改未保存" : "未保存"}</span></div>
    {fallback && saved.scope!=="unavailable" && <h3 className="wb-personal-heading">{deviceDefault ? "设置本机默认" : "使用个人 API"}</h3>}
    <fieldset disabled={busy || saved.scope==="unavailable"}>
      <div className="wb-presets">
        <span>快速填入</span>
        {presets.map(id=><button type="button" key={id} onClick={()=>change(presetFields(id))}>{modelProviders[id].label}</button>)}
      </div>
      <div className="wb-fields-row">
        <label>供应商名称<input type="text" autoComplete="off" spellCheck={false} value={providerName} maxLength={64}
          placeholder="自定义名称" onChange={e=>change({providerName:e.target.value})} required/></label>
        <label>接口格式<select value={protocol} onChange={e=>{
          const next=e.target.value as ApiProtocol;
          const suffix=apiProtocolFromUrl(baseUrl);
          change({protocol:next,...(suffix && {baseUrl:baseUrl.trim().replace(/\/+$/,"").slice(0,-apiPaths[suffix].length)})});
        }}>
          <option value="chat">OpenAI Chat Completions</option>
          <option value="responses">OpenAI Responses</option>
          <option value="messages">Anthropic Messages</option>
        </select></label>
      </div>
      <label>API 地址<input type="url" autoComplete="off" autoCapitalize="none" spellCheck={false} value={baseUrl} maxLength={1024}
        placeholder="https://api.example.com/v1" onChange={e=>change({baseUrl:e.target.value,protocol:apiProtocolFromUrl(e.target.value) ?? protocol})}
        onBlur={()=>{if (!keyUrl && url && keyInput.current?.value.trim()) setKeyUrl(url);}} required/></label>
      <p className="wb-field-note wb-endpoint">{address ? <>请求地址 <code>{url + apiPaths[protocol]}</code>
        {address.baseUrl!==url && <>（已补齐 /v1）</>}</> :
        <>支持基础地址或完整接口地址。{saved.scope==="local" ? "外部 API 请用 HTTPS，本机可用 localhost 或 127.0.0.1。" : "请使用 HTTPS。"}</>}</p>
      <label>API Key<input ref={keyInput} type="password" spellCheck={false} autoComplete="off" maxLength={1024}
        onChange={e=>{const filled=!!e.target.value.trim();setHasDraftKey(filled);setKeyUrl(filled ? url : "");setApprovedUrl("");setCatalog(null);setFeedback(null);}}
        placeholder={retain ? "已保存密钥，留空可继续使用" : editingOwn ? "原连接的密钥已保留，请填写此连接的密钥" : "粘贴供应商或中转站提供的密钥"}/></label>
      {changedUrl && <label className="wb-key-destination"><input type="checkbox" checked={approvedUrl===url}
        onChange={event=>{setApprovedUrl(event.target.checked ? url : "");setFeedback(null);}}/>
        <span>允许在新地址 <bdi>{url}</bdi> 使用已填的 API Key</span></label>}
      <div className="wb-model-row">
        <label>模型 ID<input type="text" autoComplete="off" spellCheck={false} value={model} list="wb-model-options" maxLength={160}
          placeholder="手动输入模型 ID，或从列表选择" onChange={e=>change({model:e.target.value})} required/>
          <datalist id="wb-model-options">{(models.length ? models : preset ? modelProviders[preset].models.map(item=>item.id) : []).map(id=><option key={id} value={id}/>)}</datalist>
        </label>
        {models.length ? <select aria-label="可用模型" value={models.includes(model)?model:""} onChange={e=>change({model:e.target.value})}>
          <option value="" disabled>选择模型（{models.length}）</option>
          {models.map(id=><option key={id} value={id}>{id}</option>)}
        </select> :
          <button type="button" className="wb-quiet-button" onClick={()=>void perform("models")}>{operation==="models"?"正在获取…":"获取模型"}</button>}
      </div>
      {models.length>0 && <p className="wb-field-note wb-catalog-note">已获取 {models.length} 个模型。{!feedback && "点「测试连接」可验证所选模型能否实际回复。"}</p>}
      {saved.scope==="local" && !editingOwn && <label className="wb-key-destination wb-default-model">
        <input type="checkbox" checked={deviceDefault} onChange={event=>{setDeviceDefault(event.target.checked);setFeedback(null);}}/>
        <span>{saved.localDefault ? "修改本机默认" : "设为本机默认"}，允许本机其他浏览器使用</span>
      </label>}
      <p className="wb-field-note">{deviceDefault ? "本机默认密钥以明文保存在用户目录 ~/.whyboard/，不会提交到 GitHub。" :
        saved.temporary ? "当前连接为临时连接。直接点「保存连接」即可长期记住，无需再填密钥。" :
        saved.scope==="account" ? "个人密钥加密保存在当前账户，随时可以移除。" :
        fallback ? "个人密钥加密保存，仅此浏览器使用。刷新或重启后无需重填。" : saved.reason}
      </p>
      <div className="wb-form-actions"><button className="wb-button" type="submit">{operation === "save" ? "正在保存…" : "保存连接"}<Check size={17} aria-hidden="true"/></button>
        <button className="wb-quiet-button" type="button" onClick={()=>void perform("test")}>{operation === "test" ? "正在测试…" : "测试连接"}</button>
        {stored && <button className="wb-remove-connection" type="button" onClick={()=>void perform("remove")}>{operation === "remove" ? "正在移除…" : saved.localDefault ? "移除本机默认" : saved.temporary ? "移除临时连接" : "移除个人连接"}</button>}
      </div>
    </fieldset>
    {feedback && <p className={`wb-form-feedback ${feedback.error ? "error" : "success"}`} role={feedback.error?"alert":"status"}>{feedback.text}</p>}
    </div>
  </form>;
}

const learningKeys = new Set(["whyboard:books:v1", "whyboard:atlas-reorganizations:v1", "whyboard:sessions:v1", "whyboard:concept:sessions:v1", "whyboard:exam-plan:v1", "whyboard:reader-ready:v1"]);
const learningPrefixes = ["whyboard:markdown:v1:", "whyboard:teach:v1:", "whyboard:desk:v1:", "whyboard:desk:v2:", "whyboard:concept:notes:v1:", "whyboard:memory:v1:event:", "whyboard:exam-paper:v1:"];

function LearningReset() {
  const [confirm,setConfirm]=useState(false);
  const [error,setError]=useState(false);
  function clear() {
    try {
      const storage=window.localStorage;
      const keys=Array.from({length:storage.length},(_,index)=>storage.key(index));
      for (const key of keys) if (key && (learningKeys.has(key) || learningPrefixes.some(prefix=>key.startsWith(prefix)))) storage.removeItem(key);
      clearDrafts();
      window.location.replace("/learn");
    } catch { setError(true); }
  }
  return <section aria-label="学习数据" className="wb-learning-reset">
    {confirm ? <>
      <p>清空当前浏览器的学习记录、笔记与批注、讲稿、图谱、复习进度和往期考卷后无法恢复。模型连接会保留。</p>
      <div className="wb-form-actions">
        <button type="button" className="wb-quiet-button" onClick={()=>{setConfirm(false);setError(false);}}>取消</button>
        <button type="button" className="wb-quiet-button" onClick={clear}>确认清空学习数据</button>
      </div>
      {error && <p role="alert">暂时无法清空浏览器中的学习数据，请重试。</p>}
    </> : <button type="button" className="wb-inline-action" onClick={()=>setConfirm(true)}>清空学习数据</button>}
  </section>;
}

export function ModelSettings() {
  const {connection,error,setConnection,reload}=useConnection(false);
  return <section className="wb-settings-page wb-wrap"><div className="wb-settings-content">
    <div className="wb-page-title">
      <h1>设置</h1>
      <Link href="/learn" className="wb-back"><ArrowLeft size={16} aria-hidden="true"/>返回学习</Link>
    </div>
    <Preferences/>
    <h2 className="wb-model-title" id="model">模型设置</h2>
    {connection ? <ConnectionForm saved={connection} onSaved={setConnection}/> : error ? <div className="wb-form-feedback error" role="alert">{error} <button className="wb-inline-action" type="button" onClick={reload}>重新读取</button></div> : <p className="wb-reading-status" role="status"><LoaderCircle size={16} className="wb-spin"/>正在读取连接…</p>}
    <p className="wb-settings-foot"><Link href="/learn">开始学习 <ArrowRight size={15} aria-hidden="true"/></Link></p>
    <LearningReset/>
  </div></section>;
}
