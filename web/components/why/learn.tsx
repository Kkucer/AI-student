"use client";

import { MathPreview } from "@/components/writing/math-preview";
import { InlineMath } from "@/components/inline-math";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUp, WandSparkles, History, LoaderCircle, NotebookText, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { TeachMini } from "@/components/teach/mini";
import { attachmentAccept } from "@/lib/whyboard/attachments";
import { PhotoCheckError, resolveStudyMaterials } from "@/lib/whyboard/resolve-materials";
import type { ConceptPlan, Plan, StartReply } from "@/lib/whyboard/types";
import { learningEntry, readGuide } from "@/lib/whyboard/guide";
import { hasIndependentPass, lessonBase, progressLabel, restoreProgress } from "@/lib/whyboard/progress";
import { topicDetailLabels } from "@/lib/knowledge-atlas/topic-details";
import { studyQuestion, studySelection } from "@/lib/knowledge-atlas/study-options";
import type { StudyDetail, StudyFocus } from "@/lib/knowledge-atlas/study-focus";
import { readAtlasPlacement, type AtlasPlacement } from "@/lib/knowledge-atlas/placement";
import { getAtlasTopic, type AtlasTopic } from "@/lib/knowledge-atlas/topics";
import { useCompanion } from "@/lib/companion";
import { atlasContext, memoryContext, recordLearning, useLearningMemory } from "@/lib/learning-agent/memory";
import { isGreetingOnly } from "@/lib/whyboard/input";
import { lessonOptions, pageNames, readFlow, readFlowSession, selectedFlow, startFlow } from "@/lib/whyboard/flow";
import { scripts, scriptTitle, type Script } from "@/components/teach/store";
import { ModePicker, useModes } from "@/components/flow/modes";
import { createConceptSession, isConceptPlan, isNotebookTemporary, saveConceptProgress, savePreparedConceptPlan, useConceptSessions } from "@/components/concept/store";
import { isPlan } from "@/components/derivation/state";
import { modelProviders } from "@/lib/tutor-provider";
import { officialName, useConnection } from "./connection";
import { readStudyResponse, streamType, type Preview } from "@/lib/whyboard/stream";
import { streamingMarkdown } from "@/lib/markdown-math";
import { compactAtlasTopics, isLessonSupport } from "@/lib/whyboard/lesson-support";
import { isSupportFields } from "@/lib/whyboard/validation";
import { StopGeneration, StreamingLecture, rememberPreview } from "./streaming";
import { generationLabels, trackGeneration, type GenerationStage } from "./generation";
import { LessonAccess, post, useLessonRequest } from "./lesson-request";
import { readDraft, saveDraft } from "./drafts";
import { dismissLesson, readyLessonUrl } from "./reader-notice";
import { StudyAttachmentList, useStudyAttachments } from "./study-attachments";
import { createSession, dateText, isTemporarySession, saveGuideProgress, savePreparedPlan, useHydrated, useSessions } from "./library";

const Desk = dynamic(() => import("@/components/derivation/workspace").then(mod => mod.DerivationWorkspace));
const ConceptDesk = dynamic(() => import("@/components/concept/workspace").then(mod => mod.ConceptWorkspace));
const GuideDesk = dynamic(() => import("@/components/guide/workspace").then(mod => mod.GuideWorkspace));
const LessonReading = dynamic(() => import("@/components/guide/reading").then(mod=>mod.LessonReading));
const Lecture = dynamic(() => import("@/components/guide/lecture").then(mod=>mod.Lecture));
const FlowDesk = dynamic(() => import("@/components/flow/workspace").then(mod => mod.FlowWorkspace));

type StudyRows={sessions:ReturnType<typeof useSessions>;concepts:ReturnType<typeof useConceptSessions>};

function QuestionComposer({ topic, readingTitle, materialReference, focus, sessions, concepts, historyOpen }: StudyRows & {
  topic?: AtlasTopic; readingTitle?:string; materialReference?: string; focus?: StudyFocus | StudyDetail;
  historyOpen?:boolean;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const modes=useModes();
  const [teaching,setTeaching]=useState(false);
  const [scriptId,setScriptId]=useState<string>();
  const drafts=useMemo(()=>hydrated && !teaching ? scripts() : [],[hydrated,teaching]);
  const history=hydrated && (sessions.length>0 || concepts.length>0 || !!historyOpen || drafts.length>0);
  const flow=selectedFlow(modes);
  const [showHistory,setShowHistory] = useState(!!historyOpen);
  const [edited,setEdited] = useState<string | null>(null);
  const initialQuestion = topic && focus ? studyQuestion(topic, focus) : topic?.title ?? readingTitle;
  const question = edited ?? initialQuestion ?? (hydrated ? readDraft() : "");
  const [busy,setBusy] = useState(false);
  const [stage,setStage]=useState<GenerationStage>("waiting");
  const [preview,setPreview]=useState<Preview>();
  const [hint,setHint]=useState("");
  const [diagnostic,setDiagnostic]=useState("");
  const [waitingLong,setWaitingLong] = useState(false);
  const [error,setError] = useState<string | PhotoCheckError>("");
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging,setDragging] = useState(false);
  const attachments = useStudyAttachments([],true);
  const photoCount = attachments.materials.filter(item=>item.ocrFile).length;
  const request = useRef<AbortController | null>(null);
  const {connection,error:connectionError,reload} = useConnection();
  const providerName = connection?.shared ? "官方 · "+officialName(connection.model) : connection?.chatgpt ? "ChatGPT 订阅" : connection?.provider==="custom" ? connection.providerName : connection?.provider ? modelProviders[connection.provider].label : "模型";

  useEffect(() => () => request.current?.abort(),[]);
  // Only returning to an idle composer can open a lecture automatically.
  useEffect(()=>{
    if(!hydrated || teaching || busy || question || showHistory || dragging || attachments.items.length || attachments.importing)return;
    const resume=()=>{
      const url=readyLessonUrl();
      if(url && !location.search && !request.current && input.current?.value==="" && !document.querySelector("dialog[open]"))router.push(url);
    };
    window.addEventListener("whyboard-activated",resume);
    return ()=>window.removeEventListener("whyboard-activated",resume);
  },[hydrated,teaching,busy,question,showHistory,dragging,attachments.items.length,attachments.importing,router]);
  useEffect(()=>{
    if(!busy) return;
    const timer=window.setTimeout(()=>setWaitingLong(true),25_000);
    return ()=>window.clearTimeout(timer);
  },[busy]);
  function change(text: string) { setEdited(text); setError(""); setDiagnostic(""); saveDraft(text); }
  function importFiles(files: File[]) {
    if (!files.length || busy || attachments.importing) return;
    setError("");
    void attachments.add(files);
  }
  async function submit(event: FormEvent | React.MouseEvent, directAll=false) {
    event.preventDefault();
    if (request.current || attachments.importing) return;
    const selectedFiles = directAll ? attachments.materials.map(item=>item.ocrFile ? {...item,photoMode:"direct" as const} : item) : attachments.materials;
    if (attachments.items.some(item=>item.status==="failed")) {
      setError("有文件未能导入。请先移除失败的文件，再重新添加或提交。"); return;
    }
    if (!question.trim() && !selectedFiles.length) {
      setError("先写下问题或导入文件。"); input.current?.focus({preventScroll:true}); return;
    }
    const prompt = question.trim() || "请根据已导入的材料，带我学习其中一个核心内容。";
    if (!selectedFiles.length && isGreetingOnly(prompt)) {
      setError("写下一个知识点或具体问题，或导入学习资料，我再为你准备讲解。");
      input.current?.focus({preventScroll:true});
      return;
    }
    if (!connection?.configured) {setError("请在设置中连接模型，问题已为你保留。");return;}
    const controller = new AbortController();
    request.current=controller;
    setError("");setDiagnostic("");setHint("");setWaitingLong(false);setBusy(true);setPreview(undefined);
    const lecture=modes.selected==="auto";
    const guided=modes.selected==="guided";
    const options=lessonOptions(flow);
    // For automatic routes the server waits for a confirmed reading page before sending text.
    const showPreview=lecture || guided || (flow?.pages[0]?.kind==="concept" && options.mode==="concept");
    const active=()=>!controller.signal.aborted && request.current===controller;
    const update=(stage:GenerationStage)=>{if(active())setStage(stage);};
    const timing=trackGeneration(update);
    let study:Promise<Record<string,unknown>>|undefined;
    let showingText=false;
    const timer = window.setTimeout(()=>controller.abort("timeout"),205_000);
    try {
      const materials=await resolveStudyMaterials(selectedFiles,controller.signal,update);
      controller.signal.throwIfAborted();
      const selected = topic && (prompt === initialQuestion || prompt.includes(topic.title)) ? topic : undefined;
      const memory = memoryContext(selected?.id, prompt);
      timing.sent(guided ? "planning" : showPreview ? "waiting" : "practice");
      const parallel=showPreview && !guided && !materials.length && !(selected && materialReference) && !options.withConcept;
      const response = await fetch("/api/whyboard",{method:"POST",headers:{"Content-Type":"application/json",Accept:streamType,"X-Whyboard-Lesson":"split",
        ...(parallel && {"X-Whyboard-Agents":"parallel"})},signal:controller.signal,
        body:JSON.stringify({action:"start",question:prompt,...options,...(guided && {autoFlow:true}),...(!showPreview && {hidePreview:true}),source:"model",...(memory ? {memory} : {}),
          ...(materials.length ? {materials} : {}), ...(selected && materialReference && {materialReference})})});
      const {data:payload,status,earlyPreview}=await readStudyResponse(response,value=>{
        if(!active() || !showPreview)return;
        if(value.body){showingText=true;timing.preview();}
        setPreview(value);
      },timing.progress,parallel ? ticket=>{
        if(!active())return;
        study=runStudyAgent(ticket,controller.signal,selected?.id,focus,body=>{
          if(active() && !showingText){timing.hint();setHint(body);}
        });
        // A fast failure can precede the teacher by many seconds. The original
        // promise is consumed by finishAtlas once the lesson has been saved.
        void study.catch(()=>{});
      } : undefined,timing.measure);
      controller.signal.throwIfAborted();
      if (status>=400) throw new Error(typeof payload?.message === "string" ? payload.message : "暂时无法准备学习内容，请重试。");
      const data: StartReply=payload;
      let sessionId: string;
      let destination: string;
      if (data?.plan?.source!=="model") throw new Error("没有收到完整的学习内容。题目已保留，可以重试。");
      const useSelected = !!selected && atlasContext().some(item => item.id === selected.id);
      data.plan.atlas={topicId:"pending-"+data.plan.id,
        title:useSelected && selected ? selected.title : data.plan.title,parentIds:[],dependentIds:[],relatedIds:[],
        mergedIds:useSelected && selected ? [selected.id] : [],
        ...(useSelected && focus && {studyFocus:{id:focus.id,label:focus.label,mode:focus.mode,originalTopicId:focus.originalTopicId}})};
      const route=flow ?? (modes.selected==="guided" && Array.isArray(data.pages) ?
        readFlow({name:"智能引导",pages:data.pages.map(kind=>({kind}))}) : undefined);
      const workflow=route && startFlow(route);
      if (workflow && modes.selected==="guided") workflow.automatic=true;
      if ((options.mode!=="auto" && options.mode!==data.kind) ||
          (options.withConcept && (data.kind!=="derivation" || !isConceptPlan(data.plan.concept)))) {
        throw new Error("模型没有返回所选流程需要的完整页面，题目已保留，请重试。");
      }
      if (data.kind === "concept" && isConceptPlan(data.plan)) {
        sessionId=createConceptSession(data.plan,workflow,lecture);
        destination=`/learn?concept=${encodeURIComponent(sessionId)}`;
      } else if (data.kind === "derivation" && isPlan(data.plan)) {
        sessionId=createSession(data.plan,workflow,lecture);
        destination=`/learn?session=${encodeURIComponent(sessionId)}`;
      } else { throw new Error("没有收到完整的学习内容，请补充问题后重试。"); }
      if(study)finishAtlas(sessionId,data.plan,data.plan.atlas,study);
      const reading=showPreview && (lecture || workflow?.current===data.kind);
      if(reading){
        timing.finish(sessionId,!!earlyPreview);
        rememberPreview(sessionId);
      }
      saveDraft("");router.push(workflow || lecture ? destination : destination+"&prepare=1",{scroll:!reading});
    } catch (error) {
      if(request.current===controller)setPreview(undefined);
      if (!controller.signal.aborted || controller.signal.reason === "timeout") {
        setDiagnostic(timing.failed());
        setError(controller.signal.aborted ? "准备内容超时。题目已保留，可以再试一次。" : error instanceof PhotoCheckError ? error : error instanceof Error && error.name!=="TypeError" ? error.message : "无法连接学习服务，请检查连接后重试。");
      }
      controller.abort();
    } finally {clearTimeout(timer);if (request.current===controller) {request.current=null;setWaitingLong(false);setBusy(false);} }
  }
  function stop(){
    request.current?.abort();
    requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
  }
  if(preview?.body)return <StreamingLecture draft={preview} stop={busy?stop:undefined}/>;
  return <section className="wb-question" data-teach={teaching} aria-labelledby="wb-question-title"><div className="wb-question-inner">
    <h1 id="wb-question-title">{teaching ? "这次，换你来讲" : "今天想学什么？"}</h1>
    <ModePicker modes={modes} disabled={busy || !hydrated} teaching={teaching} onTeach={active=>{if(!active)setScriptId(undefined);setTeaching(active);}}>
    {teaching ? <TeachMini initialId={scriptId} initialTopic={question} configured={!!connection?.configured} provider={providerName??"模型"} topic={topic}/> : <>
    <form ref={form} className="wb-composer" onSubmit={submit} aria-busy={busy || attachments.importing}
      data-dragging={dragging || undefined}
      onDragEnter={event=>{
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragDepth.current++;
        if (!busy && !attachments.importing) setDragging(true);
      }}
      onDragOver={event=>{
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = busy || attachments.importing ? "none" : "copy";
      }}
      onDragLeave={()=>{
        if (dragDepth.current > 0 && --dragDepth.current === 0) setDragging(false);
      }}
      onDrop={event=>{
        if (!event.dataTransfer.types.includes("Files") && !event.dataTransfer.files.length) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        importFiles(Array.from(event.dataTransfer.files));
      }}>{dragging && <span className="wb-file-drop" aria-hidden="true">松开即可导入</span>}
      <label className="wb-visually-hidden" htmlFor="wb-question-input">学习问题</label>
      <textarea ref={input} id="wb-question-input" value={question} maxLength={1600} readOnly={busy}
        placeholder="写下想弄懂的问题，或拖入学习资料…" onChange={e=>change(e.target.value)}
        onPaste={event=>{
          const images=Array.from(event.clipboardData.files).filter(file=>file.type.startsWith("image/"));
          if(images.length && !event.clipboardData.getData("text/plain")) {event.preventDefault();importFiles(images);}
        }}
        onKeyDown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229){e.preventDefault();form.current?.requestSubmit();}}}/>
      <div className="wb-composer-tools">
        <input ref={fileInput} type="file" aria-label="选择文件" accept={attachmentAccept} multiple hidden
          onChange={event=>{
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            importFiles(selected);
          }}/>
        <button type="button" className="wb-add wb-import-button" aria-label="导入文件" title="导入文件"
          disabled={busy || attachments.importing} onClick={()=>fileInput.current?.click()}>
          <Plus size={20} aria-hidden="true"/>
        </button>
        {history && <button type="button" className="wb-add wb-history-toggle" aria-expanded={showHistory} aria-controls="wb-history" aria-label="学习记录" title="学习记录" onClick={()=>setShowHistory(!showHistory)}>
          <History size={18} aria-hidden="true"/><span>学习记录</span>
        </button>}
        <span className="wb-source-picker"><span className="wb-status-dot" data-active={!!connection?.configured}/>
          <Link href="/settings" title={connection?.configured ? providerName+" · "+connection.model : undefined}>{connection?.configured ? providerName : connection?.basic ? "选择模型" : "连接模型"}</Link>
          {connection?.chatgpt && connection.configured && <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">管理用量</a>}
        </span>
        <button className="wb-send" type="submit" disabled={busy || attachments.importing || (!connection && !connectionError)} aria-label="开始学习" title="开始学习（Enter 发送，Shift + Enter 换行）">{busy ? <LoaderCircle size={19} className="wb-spin" aria-hidden="true"/> : <ArrowUp size={20} aria-hidden="true"/>}</button>
      </div>
    </form>
    <MathPreview value={question}/>
    <StudyAttachmentList items={attachments.items} error={attachments.error} disabled={busy}
      onDirect={(id,selected)=>{attachments.direct(id,selected);setError("");}}
      onRemove={id=>{attachments.remove(id);setError("");}}/>
    </>}
    </ModePicker>
    {!teaching && <>
    {busy ? <div className="wb-composer-note" role="status">{generationLabels[stage]}{waitingLong && " 问题已保留。"} <StopGeneration stop={stop}/>
      {hint && <p className="wb-study-hint">学习提示：<InlineMath text={hint}/></p>}</div> :
      !error && connection?.configured ? <p className="wb-composer-note">开始后，问题、相关学习记录摘要、已有知识点的名称和简述{attachments.materials.length || materialReference ? "及相关资料" : ""}会{connection.shared ? `经 ${[connection.sharedSite,connection.model==="gpt-6.2-sol" && "xhyapi.com"].filter(Boolean).join("、") || "Whyboard 官方线路"} 转发至 ${officialName(connection.model)}` : `发送至 ${providerName}`}。</p>
      : !error && connection?.basic ? <p className="wb-composer-note"><Link href="/settings#model">选择官方基础模型</Link>，无需填写 API Key。</p>
      : !error && connectionError ? <p className="wb-composer-note">{connectionError} <button className="wb-inline-action" type="button" onClick={reload}>重试</button></p> : null}
    {error && <div className="wb-question-feedback error" role="alert"><p>{error instanceof PhotoCheckError ? error.message : error}</p>
      {diagnostic && <details className="wb-generation-diagnostic"><summary>生成用时</summary>{diagnostic}</details>}
      {error instanceof PhotoCheckError && photoCount>0 && <div className="wb-feedback-actions">
        <button type="button" className="wb-inline-action" onClick={event=>void submit(event,true)}>{photoCount===1 ? "直接发送这张图" : `直接发送全部 ${photoCount} 张图`}</button>
        <button type="button" className="wb-inline-action" onClick={()=>form.current?.requestSubmit()}>重试识别</button>
      </div>}
      {!connection?.configured && <Link href="/settings">模型设置</Link>}
    </div>}
    {history && <div id="wb-history" hidden={!showHistory}>{showHistory && <LearningHistory sessions={sessions} concepts={concepts}
      drafts={drafts} openScript={id=>{setScriptId(id);setTeaching(true);setShowHistory(false);window.scrollTo({top:0,behavior:"instant"});}}/>}</div>}
    </>}
  </div></section>;
}

function LearningHistory({sessions,concepts,drafts,openScript}:StudyRows & {drafts:Script[];openScript:(id:string)=>void}) {
  const rows=[...sessions,...concepts,...drafts].sort((a,b)=>b.updated-a.updated);
  return <section className="wb-learning-history" aria-label="学习记录">
    <div className="wb-history-heading">
      <h2>学习记录</h2>
      <Link href="/library"><NotebookText size={16} aria-hidden="true"/>全部笔记</Link>
      <Link href="/library?view=organize"><WandSparkles size={16} aria-hidden="true"/>AI 整理笔记</Link>
    </div>
    <ul>{rows.map(row=>{
      if("prompts" in row)return <li key={"script:"+row.id}><button type="button" onClick={()=>openScript(row.id)}>
        <strong><InlineMath text={scriptTitle(row)}/></strong><span>我的讲稿</span>
        <time dateTime={new Date(row.updated).toISOString()}>{dateText(row.updated)}</time><ArrowRight size={16} aria-hidden="true"/>
      </button></li>;
      const guide=readGuide(row.plan.guide);
      const flow=readFlowSession(row.flow);
      const info=row.lecture && !row.progress ? "讲义" : flow && flow.current!=="quiz" && flow.current!=="derivation" ? pageNames[flow.current] :
        guide && (!flow || flow.current==="quiz") ? progressLabel(guide,restoreProgress(guide,row.progress)) :
        flow?.current==="quiz" ? pageNames.quiz :
        flow?.current==="derivation" ? pageNames.derivation :
        "completed" in row ? row.total>0 && row.completed===row.total?"已推完":"自由推导" : "概念笔记";
      const href="/learn?"+("completed" in row?"session":"concept")+"="+encodeURIComponent(row.sessionId);
      return <li key={row.sessionId}><Link href={href}><strong><InlineMath text={row.plan.title}/></strong><span>{info}</span><time dateTime={new Date(row.updated).toISOString()}>{dateText(row.updated)}</time><ArrowRight size={16} aria-hidden="true"/></Link></li>;
    })}</ul>
  </section>;
}
function MissingRecord() {
  return <section className="wb-empty wb-wrap"><h1>找不到这份学习记录</h1><p>请使用保存它的浏览器，或重新提交问题。</p><Link href="/learn" className="wb-button">返回学习</Link></section>;
}

const atlasJobEvent="whyboard-atlas-job-finished";
// Keep even local graph processing failures out of the teacher's stream.
async function runStudyAgent(ticket:string,signal:AbortSignal,target:string|undefined,focus:StudyFocus|StudyDetail|undefined,hint:(text:string)=>void){
  const atlasTopics=compactAtlasTopics(atlasContext());
  const atlasTarget=target && atlasTopics.some(topic=>topic.id===target) ? target : undefined;
  // The helper has a 60s model deadline. If it finishes first, allow time for
  // the teacher's validation and possible format correction before the join.
  return post({action:"prepare",stage:"atlas",source:"model",planId:ticket,atlasTopics,atlasTarget,
    ...(atlasTarget && focus && {studyFocus:{id:focus.id,label:focus.label,mode:focus.mode,originalTopicId:focus.originalTopicId}})},
    signal,170_000,({body})=>{
      const text=streamingMarkdown(body).trim();
      if(text && text.length<=100)hint(text);
    });
}

const atlasActiveKey=(id:string)=>`whyboard:atlas-active:v1:${id}`;
const atlasErrorKey=(id:string)=>`whyboard:atlas-error:v1:${id}`;
const temporaryJobs=new Map<string,string|null>();
function atlasJobValue(key:string) {
  if(temporaryJobs.has(key))return temporaryJobs.get(key) ?? null;
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeAtlasJobValue(key:string,value:string|null) {
  try {
    if(value===null) window.localStorage.removeItem(key); else window.localStorage.setItem(key,value);
    temporaryJobs.delete(key);
  } catch { temporaryJobs.set(key,value); }
}
// Persist only known categories, never provider messages or lesson content.
const jobReasons={
  timeout:"整理超时",interrupted:"整理已中断",offline:"连接已断开",expired:"教案已过期",changed:"模型已切换",
  quota:"模型额度不足",limited:"请求过于频繁",access:"模型未授权",size:"上下文过长",truncated:"回复被截断",
  format:"回复格式有误",connections:"图谱关联无效",unavailable:"服务暂不可用",cancelled:"恢复已取消",
  subject:"学科缺失",suggestions:"追问缺失",links:"标签缺失",prerequisites:"前置知识有误",partial:"部分信息缺失",
  unknown:"整理未完成",
};
function jobFailure(error:unknown):keyof typeof jobReasons {
  const text=error instanceof Error ? error.message : "";
  if(/超时|等待.*超过.*秒/.test(text))return "timeout";
  if(/过期/.test(text))return "expired";
  if(/设置已切换/.test(text))return "changed";
  if(/已保留本地进度/.test(text))return "cancelled";
  if(/未授权|权限/.test(text))return "access";
  if(/频率|频繁/.test(text))return "limited";
  if(/余额|额度/.test(text))return "quota";
  if(/断开|无法连接/.test(text) || error instanceof TypeError)return "offline";
  if(/超出长度|截断/.test(text))return "truncated";
  if(/过长|单次限制/.test(text))return "size";
  if(/图谱关联/.test(text))return "connections";
  if(/格式|结构化|核对|不完整/.test(text))return "format";
  if(/服务|模型请求/.test(text))return "unavailable";
  return "unknown";
}

function AtlasPreparation({sessionId,plan}:{sessionId:string;plan:Plan|ConceptPlan}) {
  const request=useLessonRequest();
  const [attempt,setAttempt]=useState(0);
  const currentAtlas=useMemo(()=>readAtlasPlacement(plan.atlas),[plan.atlas]);
  const pending=!!currentAtlas?.topicId.startsWith("pending-");
  const retryFields=isSupportFields(plan.missingSupport) ? plan.missingSupport : undefined;
  const [failure,setFailure]=useState(()=>atlasJobValue(atlasErrorKey(sessionId)) ??
    (retryFields && !atlasJobValue(atlasActiveKey(sessionId)) ? retryFields.length===1 ? retryFields[0] : "partial" : null));
  useEffect(()=>{
    if (!currentAtlas || (!pending && !retryFields)) return;
    const errorKey=atlasErrorKey(sessionId), activeKey=atlasActiveKey(sessionId);
    const finish=()=>setFailure(atlasJobValue(errorKey));
    const onStorage=(event:StorageEvent)=>{if(event.key===errorKey)finish();};
    const eventName=atlasJobEvent+":"+sessionId;
    window.addEventListener(eventName,finish);
    window.addEventListener("storage",onStorage);
    const cleanup=()=>{window.removeEventListener(eventName,finish);window.removeEventListener("storage",onStorage);};
    if (atlasJobValue(errorKey)) return cleanup;
    const activeSince=Number(atlasJobValue(activeKey));
    if (activeSince) {
      const staleAfter=window.setTimeout(()=>{
        if(atlasJobValue(activeKey)===String(activeSince)) {
          writeAtlasJobValue(activeKey,null);
          writeAtlasJobValue(errorKey,"interrupted");
          finish();
        }
      },Math.max(0,120_000-(Date.now()-activeSince)+100));
      return ()=>{window.clearTimeout(staleAfter);cleanup();};
    }
    // A saved partial lesson may outlive its local status marker.
    if(retryFields && !attempt)return cleanup;
    const atlasTopics=pending ? compactAtlasTopics(atlasContext(),currentAtlas.topicId.startsWith("pending-reader-")) : [];
    const requestedTarget=currentAtlas.mergedIds.find(id=>atlasTopics.some(topic=>topic.id===id));
    finishAtlas(sessionId,plan,currentAtlas,request({action:"prepare",stage:"atlas",source:"model",planId:plan.id,atlasTopics,
      ...(retryFields && {retryFields}),
      ...(requestedTarget && {atlasTarget:requestedTarget}), ...(requestedTarget && currentAtlas.studyFocus && {studyFocus:currentAtlas.studyFocus})},
      new AbortController().signal,{background:attempt===0,timeoutMs:70_000}));
    return cleanup;
  },[attempt,currentAtlas,pending,plan,retryFields,sessionId,request]);
  if(!pending && !retryFields) return null;
  // This job can finish while the student is reading or typing. Use the spare
  // space on the back row so completion doesn't move the entire lesson.
  const slot=typeof document!=="undefined" && document.getElementById("wb-page-status");
  const reason=failure && Object.hasOwn(jobReasons,failure) ? jobReasons[failure as keyof typeof jobReasons] : jobReasons.unknown;
  const graphOnly=retryFields ? retryFields.length===1 && retryFields[0]==="connections" : !!plan.suggestions.length;
  const notice=<p className="wg-atlas-status" role="status" aria-live="polite">
    {!failure ? <><LoaderCircle size={14} className="wb-spin" aria-hidden="true"/>{graphOnly ? "正在整理图谱" : "正在整理学习要点"}</> :
      <><span>{reason}</span><button type="button" title={retryFields ? "只补齐缺失的内容，保留已有讲解" : "重新整理，保留已有讲解"}
        onClick={()=>{writeAtlasJobValue(atlasErrorKey(sessionId),null);setFailure(null);setAttempt(value=>value+1);}}>重试</button></>}
  </p>;
  return slot ? createPortal(notice,slot) : notice;
}

function finishAtlas(sessionId:string,plan:Plan|ConceptPlan,currentAtlas:AtlasPlacement,work:Promise<Record<string,unknown>>){
  const errorKey=atlasErrorKey(sessionId),activeKey=atlasActiveKey(sessionId);
  const pending=currentAtlas.topicId.startsWith("pending-");
  const retryFields=isSupportFields(plan.missingSupport) ? plan.missingSupport : undefined;
  writeAtlasJobValue(activeKey,String(Date.now()));
  void work.then(data=>{
    if(data.kind!=="prepared"||data.stage!=="atlas"||data.planId!==plan.id||typeof data.subject!=="string") throw new Error("图谱关联结果不完整。");
    const missingSupport=isSupportFields(data.missingSupport) ? data.missingSupport : undefined;
    const atlas=pending && !missingSupport?.includes("connections") ? readAtlasPlacement(data.atlas) : undefined;
    if(pending && !atlas && !missingSupport?.includes("connections"))throw new Error("图谱关联结果不完整。");
    const updatedAtlas=atlas ? {...atlas,mergedIds:[...new Set([...atlas.mergedIds,currentAtlas.topicId])],
      ...(currentAtlas.studyFocus && {studyFocus:currentAtlas.studyFocus})} : currentAtlas;
    const support=isLessonSupport(data.support,missingSupport) ? {...data.support} : undefined;
    if((!plan.suggestions.length || retryFields || missingSupport) && !support)throw new Error("辅助内容不完整。");
    // After reconnecting, the server may not have every locally saved note.
    if(support && retryFields && !retryFields.includes("prerequisites"))support.prerequisiteNotes=plan.prerequisiteNotes ?? [];
    const placement={id:plan.id,subject:data.subject,atlas:updatedAtlas,missingSupport};
    writeAtlasJobValue(errorKey,missingSupport ? missingSupport.length===1 ? missingSupport[0] : "partial" : null);
    if("steps" in plan) savePreparedPlan(sessionId,placement,support);
    else savePreparedConceptPlan(sessionId,placement,support);
    const subjectUpdated=!pending && retryFields?.includes("subject") && data.subject!==plan.subject;
    if(atlas || subjectUpdated){
      const base=lessonBase({...plan,...placement},sessionId);
      recordLearning({...base,kind:"opened",id:`${atlas ? "atlas-start" : "atlas-subject"}:${sessionId}`,source:plan.source,atlas:updatedAtlas,
        studyFocus:updatedAtlas.studyFocus,question:plan.question,subject:data.subject});
    }
  }).catch(error=>{
    writeAtlasJobValue(errorKey,jobFailure(error));
  }).finally(()=>{
    writeAtlasJobValue(activeKey,null);
    window.dispatchEvent(new Event(atlasJobEvent+":"+sessionId));
  });
}

function PreparingLesson({sessionId,plan,readyHref}:{sessionId:string;plan:Plan|ConceptPlan;readyHref:string}) {
  const router=useRouter();
  const request=useLessonRequest();
  const records=useLearningMemory();
  const recordsRef=useRef(records);
  useEffect(()=>{recordsRef.current=records;},[records]);
  const controller=useRef<AbortController|null>(null);
  const prepareRef=useRef<()=>Promise<void>>(async()=>{});
  const [attempt,setAttempt]=useState(0);
  const [status,setStatus]=useState<"loading"|"ready"|"error">(()=>
    readGuide(plan.guide) ? "ready" : "loading");
  const [message,setMessage]=useState("");
  const currentAtlas=useMemo(()=>readAtlasPlacement(plan.atlas),[plan.atlas]);
  const prepare=useCallback(async()=>{
    if (controller.current) return;
    const currentGuide=readGuide(plan.guide);
    if (currentGuide) {
      setStatus("ready");
      return;
    }
    const active=new AbortController();
    controller.current=active;
    try {
      const requestedTarget=currentAtlas?.mergedIds[0];
      const memory=memoryContext(requestedTarget,plan.question);
      const data=await request({action:"prepare",stage:"guide",source:"model",planId:plan.id,...(memory && {memory})},
        active.signal,{background:attempt===0,timeoutMs:130_000});
      if (data.kind!=="prepared" || data.stage!=="guide" || data.planId!==plan.id) throw new Error("关键问题准备结果不完整，可以重试。");
      const guide=readGuide(data.guide);
      if (!guide) throw new Error("关键问题准备结果未通过核对，可以重试。");
      const prior=(requestedTarget ? recordsRef.current.find(item=>item.topicId===requestedTarget) : undefined) ??
        recordsRef.current.find(item=>item.title===plan.title && item.subject===plan.subject);
      const updatedGuide={...guide,entry:learningEntry(plan.question,guide.entry,hasIndependentPass(prior,currentAtlas?.studyFocus?.id))};
      const updatedPlan={id:plan.id,guide:updatedGuide};
      controller.current=null;
      if ("steps" in plan) savePreparedPlan(sessionId,updatedPlan);
      else savePreparedConceptPlan(sessionId,updatedPlan);
      setStatus("ready");
    } catch (error) {
      if (!active.signal.aborted) {
        setMessage(error instanceof Error ? error.message : "讲解已保留，关键问题暂时没有准备好。");
        setStatus("error");
      }
    } finally {
      if (controller.current===active) controller.current=null;
    }
  },[attempt,currentAtlas,plan,sessionId,request]);
  useEffect(()=>{prepareRef.current=prepare;},[prepare]);
  useEffect(()=>{
    let active=true;
    void Promise.resolve().then(()=>{
      if(!active) return;
      void prepareRef.current();
    });
    return ()=>{active=false;controller.current?.abort();};
  },[attempt,sessionId]);
  return <section className="wg-stage wb-wrap wg-prepare-stage">
    <div className="wg-bar"><Link className="wg-link" href="/learn"><ArrowRight size={16} aria-hidden="true"/>返回提问</Link></div>
    <LessonReading plan={plan} sessionId={sessionId}>
      <div className="wg-preparing" role={status==="error"?"alert":"status"} aria-live="polite">
        {status==="loading" ? <><LoaderCircle size={17} className="wb-spin" aria-hidden="true"/>正在准备关键问题。你可以先阅读讲解。</> :
          status==="error" ? <>{message || "讲解已保留，关键问题暂时没有准备好。"} <button type="button" className="wb-inline-action" onClick={()=>{setMessage("");setStatus("loading");setAttempt(value=>value+1);}}>重试</button></> :
          <>关键问题已准备好。<button type="button" className="wb-button" onClick={()=>router.replace(readyHref)}>进入关键问题<ArrowRight size={17} aria-hidden="true"/></button></>}
      </div>
    </LessonReading>
  </section>;
}

type LearnProps = {historyOpen?:boolean;sessionId?:string;conceptId?:string;topicId?:string;work?:boolean;focusId?:string;prepare?:boolean};
export function Learn({historyOpen,sessionId,conceptId,topicId,work,focusId,prepare}: LearnProps) {
  useEffect(()=>{const id=sessionId || conceptId;if(id)dismissLesson(id);},[sessionId,conceptId]);
  const {notes}=useCompanion();
  const sessions=useSessions();
  const concepts=useConceptSessions();
  const memory=useLearningMemory();
  const ready=useHydrated();
  const router=useRouter();
  if ((sessionId || conceptId || topicId) && !ready) return <p className="wb-wait" role="status">正在打开学习记录…</p>;
  if (conceptId || sessionId) {
    const row=conceptId ? concepts.find(item=>item.sessionId===conceptId) : sessions.find(item=>item.sessionId===sessionId);
    if (!row) return <MissingRecord/>;
    const id=row.sessionId;
    const path="/learn?"+(conceptId?"concept":"session")+"="+encodeURIComponent(id);
    const guide=readGuide(row.plan.guide);
    const leave=()=>router.push(guide && work ? path : "/learn");
    const temporary=conceptId ? isNotebookTemporary(id) : isTemporarySession();
    const flow=readFlowSession(row.flow);
    const pending=prepare || (!guide && row.plan.atlas?.topicId.startsWith("pending-"));
    return <LessonAccess key={id} plan={row.plan}>{temporary && <p role="status" className="wb-storage-notice">当前浏览器无法保存记录，刷新后会丢失本次进度。</p>}
      {(guide || flow || row.lecture) && row.plan.source==="model" && (row.plan.atlas?.topicId.startsWith("pending-") || isSupportFields(row.plan.missingSupport)) &&
        <AtlasPreparation key={"atlas:"+id} sessionId={id} plan={row.plan}/>}
      {row.lecture && !work ? ("completed" in row ? <Lecture row={row}/> : <ConceptDesk row={row} onExit={leave}/>) :
       flow ? <FlowDesk key={id} row={row} flow={flow}/> :
       pending && row.plan.source==="model" ? <PreparingLesson key={"prepare:"+id} sessionId={id} plan={row.plan} readyHref={path}/> :
       guide && !work ? <GuideDesk key={id} sessionId={id} plan={row.plan} guide={guide} progress={restoreProgress(guide,row.progress)}
        workHref={path+"&work=1"} onProgress={conceptId ? saveConceptProgress : saveGuideProgress}/>
      : "completed" in row ? <Desk key={id} sessionId={id} plan={row.plan} onExit={leave}/>
      : <ConceptDesk key={id} row={row} onExit={leave}/>}
    </LessonAccess>;
  }
  const topic=topicId ? getAtlasTopic(topicId,memory) : undefined;
  // Opening a standalone note pre-fills only its title. Its clips stay local.
  const readingTitle=topicId && !topic ? notes.find(note=>note.id===topicId)?.title : undefined;
  const record = topic && memory.find(entry => entry.topicId === topic.id);
  const excerpts = [...new Set(record?.events.toReversed().flatMap(event => event.kind === "imported" && event.evidence
    ? [`来源：${event.materialName ?? "已导入资料"}\n${event.evidence}`,
      ...(event.topicDetails ?? []).map(item => `${topicDetailLabels[item.kind]}：${item.body}\n原文：${item.quote}`)] : []))];
  const focus = topic && studySelection(focusId, record);
  const selected = focus && "body" in focus ? [focus.body, focus.quote ?? ""] : [];
  const materialReference = [...selected, ...excerpts.slice(0, 4)].filter(Boolean).join("\n\n").slice(0, 6000);
  return <QuestionComposer key={[topicId,focusId,historyOpen].join("|")} historyOpen={historyOpen} topic={topic} materialReference={materialReference} focus={focus}
    readingTitle={readingTitle} sessions={sessions} concepts={concepts}/>;
}
