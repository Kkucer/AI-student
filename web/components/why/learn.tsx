"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUp, BookOpen, LoaderCircle, Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { attachmentAccept } from "@/lib/whyboard/attachments";
import type { Plan, StartReply, StudyMode } from "@/lib/whyboard/types";
import { topicDetailLabels } from "@/lib/knowledge-atlas/topic-details";
import { studyQuestion, studySelection } from "@/lib/knowledge-atlas/study-options";
import { conceptFocus, derivationFocus, type StudyDetail, type StudyFocus } from "@/lib/knowledge-atlas/study-focus";
import { readAtlasPlacement } from "@/lib/knowledge-atlas/placement";
import { getAtlasTopic, type AtlasTopic } from "@/lib/knowledge-atlas/topics";
import { atlasContext, memoryContext, recordLearning, useLearningMemory } from "@/lib/learning-agent/memory";
import { createConceptSession, isConceptPlan, useConceptSessions } from "@/components/concept/store";
import { modelProviders } from "@/lib/tutor-provider";
import { useConnection } from "./connection";
import { StudyAttachmentList, useStudyAttachments } from "./study-attachments";
import { createSession, dateText, isTemporarySession, useHydrated, useSessions } from "./library";

const Desk = dynamic(() => import("@/components/derivation/workspace").then(mod => mod.DerivationWorkspace), {loading: () => <p className="wb-wait" role="status">正在打开演算纸…</p>});
const ConceptDesk = dynamic(() => import("@/components/concept/workspace").then(mod => mod.ConceptWorkspace), {loading: () => <p className="wb-wait" role="status">正在打开概念笔记…</p>});
const draftKey = "whyboard:question-draft:v1";
const modes: {value:StudyMode;label:string}[] = [{value:"auto",label:"自动识别"},{value:"derivation",label:"公式推导"},{value:"concept",label:"概念理解"}];

function updateDraft(text: string) {
  try { if (text) sessionStorage.setItem(draftKey,text); else sessionStorage.removeItem(draftKey); }
  catch { /* The active input remains usable if storage is unavailable. */ }
}
function loadDraft() { try { return sessionStorage.getItem(draftKey) || ""; } catch { return ""; } }
function hasSteps(plan: unknown): plan is Plan {
  return !!plan && typeof plan === "object" && "steps" in plan && Array.isArray(plan.steps) && plan.steps.length > 0;
}

function QuestionComposer({ topic, preferredMode, materialReference, focus }: {
  topic?: AtlasTopic; preferredMode?: string; materialReference?: string; focus?: StudyFocus | StudyDetail;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [mode,setMode] = useState<StudyMode>(() => modes.find(item=>item.value===preferredMode)?.value ?? topic?.mode ?? "auto");
  const [edited,setEdited] = useState<string | null>(null);
  const selectedMode = mode === "auto" ? focus?.mode : mode;
  const selectedFocus = focus && (focus.id === conceptFocus.id || focus.id === derivationFocus.id
    ? selectedMode === "derivation" ? derivationFocus : conceptFocus
    : { ...focus, mode: selectedMode ?? focus.mode });
  const question = edited ?? (topic && selectedFocus ? studyQuestion(topic, selectedFocus) : topic?.question) ?? (hydrated ? loadDraft() : "");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging,setDragging] = useState(false);
  const attachments = useStudyAttachments();
  const request = useRef<AbortController | null>(null);
  const {connection,error:connectionError,reload} = useConnection();
  const providerName = connection?.provider ? modelProviders[connection.provider].label : "模型";

  useEffect(() => () => request.current?.abort(),[]);
  function change(text: string) { setEdited(text); setError(""); updateDraft(text); }
  function importFiles(files: File[]) {
    if (!files.length || busy || attachments.importing) return;
    setError("");
    void attachments.add(files);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (request.current || attachments.importing) return;
    const materials = attachments.materials;
    if (!question.trim() && !materials.length) {
      setError("先写下问题或导入文件。"); input.current?.focus(); return;
    }
    if (!connection?.configured) {setError("请先在设置中连接模型。");return;}
    const controller = new AbortController();
    request.current=controller;
    setError("");setBusy(true);
    const timer = window.setTimeout(()=>controller.abort("timeout"),160_000);
    try {
      const prompt = question.trim() || "请根据已导入的材料，带我学习其中一个核心内容。";
      const memory = memoryContext(topic?.id, prompt);
      const atlasTopics = atlasContext();
      const useSelected = topic && selectedFocus && atlasTopics.some(item => item.id === topic.id);
      const response = await fetch("/api/whyboard",{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,
        body:JSON.stringify({action:"start",question:prompt,mode:useSelected ? selectedFocus.mode : mode,source:"model",...(memory ? {memory} : {}),
          ...(materials.length ? {materials} : {}), ...(materialReference && {materialReference}), atlasTopics,
          ...(useSelected && { atlasTarget: topic.id, studyFocus: {
            id: selectedFocus.id, label: selectedFocus.label, mode: selectedFocus.mode, originalTopicId: selectedFocus.originalTopicId,
          } })})});
      const data: StartReply & {message?:string} = await response.json();
      const message = data && typeof data === "object" && "message" in data ? data.message : undefined;
      if (!response.ok) throw new Error(typeof message === "string" ? message : "暂时无法准备学习内容，请重试。");
      let sessionId: string;
      let destination: string;
      const placement = readAtlasPlacement(data?.plan?.atlas);
      if (!placement) throw new Error("没有收到完整的图谱比对结果。题目已保留，可以重试。");
      if (data.kind === "concept" && isConceptPlan(data.plan)) {
        sessionId=createConceptSession(data.plan);
        destination=`/learn?concept=${encodeURIComponent(sessionId)}`;
      } else if (data.kind === "derivation" && hasSteps(data.plan)) {
        sessionId=createSession(data.plan);
        destination=`/learn?session=${encodeURIComponent(sessionId)}`;
      } else { throw new Error("没有收到完整的学习内容，请补充问题后重试。"); }
      recordLearning({topicId:placement.topicId,title:placement.title,kind:"opened",id:`atlas-start:${sessionId}`,
        source:"model",atlas:placement,studyFocus:placement.studyFocus,mode:data.kind,sessionId,question:data.plan.question,subject:data.plan.subject});
      updateDraft("");router.push(destination);
    } catch (error) {
      if (!controller.signal.aborted || controller.signal.reason === "timeout") {
        setError(controller.signal.aborted ? "准备内容超时。题目已保留，可以再试一次。" : error instanceof Error && error.name!=="TypeError" ? error.message : "无法连接学习服务，请检查连接后重试。");
      }
    } finally {clearTimeout(timer);if (request.current===controller) {request.current=null;setBusy(false);} }
  }
  return <section className="wb-question" aria-labelledby="wb-question-title"><div className="wb-question-inner">
    <h1 id="wb-question-title">今天想学什么？</h1>
    <div className="wb-study-modes" role="group" aria-label="学习模式">{modes.map(item=><button type="button" key={item.value} aria-pressed={mode===item.value} disabled={busy} onClick={()=>{setMode(item.value);setError("");}}>{item.label}</button>)}</div>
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
        placeholder={mode==="concept"?"写下想理解的概念…":mode==="derivation"?"写下题目和已知条件…":"写下一个问题、公式或概念…"} onChange={e=>change(e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing){e.preventDefault();form.current?.requestSubmit();}}}/>
      <StudyAttachmentList items={attachments.items} error={attachments.error} disabled={busy}
        onRemove={id=>{attachments.remove(id);setError("");}}/>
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
        <span className="wb-source-picker"><span className="wb-status-dot"/>
          {connection?.configured ? providerName : <Link href="/settings">连接模型</Link>}
        </span>
        <button className="wb-send" type="submit" disabled={busy || attachments.importing} aria-label="开始学习" title="开始学习（⌘ / Ctrl + Enter）">{busy ? <LoaderCircle size={19} className="wb-spin" aria-hidden="true"/> : <ArrowUp size={20} aria-hidden="true"/>}</button>
      </div>
    </form>
    {busy ? <p className="wb-composer-note" role="status">正在准备学习内容并逐项比对知识图谱…</p> :
      !error && connection?.configured ? <p className="wb-composer-note">开始后，问题、相关学习记录摘要、已有知识点的名称和简述{attachments.materials.length || materialReference ? "及资料中的相关文字" : ""}会发送至 {providerName}。</p>
      : !error && connectionError ? <p className="wb-composer-note">{connectionError} <button className="wb-inline-action" type="button" onClick={reload}>重试</button></p> : null}
    {error && <div className="wb-question-feedback error" role="alert"><p>{error}</p>
      {!connection?.configured && <Link href="/settings">模型设置</Link>}
    </div>}
  </div></section>;
}

function LearningHistory({sessions,concepts}:{sessions:ReturnType<typeof useSessions>;concepts:ReturnType<typeof useConceptSessions>}) {
  const rows=[...sessions.map(s=>({id:`d:${s.sessionId}`,href:`/learn?session=${encodeURIComponent(s.sessionId)}`,title:s.plan.title,
    info:s.completed===s.total?"已推完":`推导 ${s.completed} / ${s.total} 步`,time:s.updated})),
    ...concepts.map(s=>({id:`c:${s.sessionId}`,href:`/learn?concept=${encodeURIComponent(s.sessionId)}`,title:s.plan.title,info:"概念讲解",time:s.updated}))].sort((a,b)=>b.time-a.time);
  return <section className="wb-learning-history wb-wrap" aria-labelledby="wb-learning-history-title"><h2 id="wb-learning-history-title"><BookOpen size={18} aria-hidden="true"/>学习记录</h2>
    {rows.length ? <ul>{rows.map(r=><li key={r.id}><Link href={r.href}><strong>{r.title}</strong><span>{r.info}</span><time dateTime={new Date(r.time).toISOString()}>{dateText(r.time)}</time><ArrowRight size={16} aria-hidden="true"/></Link></li>)}</ul> : <p>学过的题目和概念会保存在这里。</p>}
  </section>;
}
function MissingRecord() {
  return <section className="wb-empty wb-wrap"><h1>找不到这份学习记录</h1><p>请使用保存它的浏览器，或重新提交问题。</p><Link href="/learn" className="wb-button">返回学习</Link></section>;
}

type LearnProps = {sessionId?:string;conceptId?:string;topicId?:string;preferredMode?:string;focusId?:string};
export function Learn({sessionId,conceptId,topicId,preferredMode,focusId}: LearnProps) {
  const sessions=useSessions();
  const concepts=useConceptSessions();
  const memory=useLearningMemory();
  const ready=useHydrated();
  const router=useRouter();
  const leave=()=>router.push("/learn");
  if ((sessionId || conceptId || topicId) && !ready) return <p className="wb-wait" role="status">正在打开学习记录…</p>;
  if (conceptId) {
    const record=concepts.find(item=>item.sessionId===conceptId);
    return record ? <ConceptDesk key={record.sessionId} sessionId={record.sessionId} plan={record.plan} onExit={leave}/> : <MissingRecord/>;
  }
  if (sessionId) {
    const session=sessions.find(item=>item.sessionId===sessionId);
    return session ? <>{isTemporarySession() && <p role="status" className="wb-storage-notice">当前浏览器无法保存记录，刷新后会丢失本次进度。</p>}
      <Desk key={session.sessionId} sessionId={session.sessionId} plan={session.plan} onExit={leave}/></> : <MissingRecord/>;
  }
  const topic=topicId ? getAtlasTopic(topicId,memory) : undefined;
  const record = topic && memory.find(entry => entry.topicId === topic.id);
  const excerpts = [...new Set(record?.events.toReversed().flatMap(event => event.kind === "imported" && event.evidence
    ? [`来源：${event.materialName ?? "已导入资料"}\n${event.evidence}`,
      ...(event.topicDetails ?? []).map(item => `${topicDetailLabels[item.kind]}：${item.body}\n原文：${item.quote}`)] : []))];
  const focus = topic && studySelection(focusId, record);
  const selected = focus && "body" in focus ? [focus.body, focus.quote ?? ""] : [];
  const materialReference = [...selected, ...excerpts.slice(0, 4)].filter(Boolean).join("\n\n").slice(0, 6000);
  return <>
    <QuestionComposer key={[topicId,preferredMode,focusId].join("|")} topic={topic} preferredMode={preferredMode} materialReference={materialReference} focus={focus}/>
    {ready && <LearningHistory sessions={sessions} concepts={concepts}/>}
  </>;
}
