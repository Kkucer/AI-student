"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check, ChevronDown, MessageCircleMore, NotebookPen, Paperclip } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { readAtlasPlacement } from "@/lib/knowledge-atlas/placement";
import { getTopic } from "@/lib/knowledge-atlas/topics";
import { memoryContext, prerequisiteContext, recordLearning, recordPrerequisiteMistakes } from "@/lib/learning-agent/memory";
import type { ConceptAskRequest, ConceptPlan, GradeRequest } from "@/lib/whyboard/types";
import { ConceptReading } from "./reading";
import { ConceptRecall } from "./recall";
import { ConceptConversation } from "./conversation";
import { getNotebook, isNotebookTemporary, readAssessment, updateNotebook, useNotebook, type Passage } from "./store";
import "./workspace.css";

type Props = {plan: ConceptPlan; sessionId: string; onExit: () => void};

async function send(body: GradeRequest | ConceptAskRequest, controller: AbortController): Promise<Record<string,unknown>> {
  const timeout = AbortSignal.timeout(65_000);
  try {
    const response = await fetch("/api/whyboard", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.any([controller.signal,timeout])});
    const payload: unknown = await response.json().catch(()=>null);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("学习服务暂时无法读取，请保留输入再试一次。");
    const parsed = payload as Record<string,unknown>;
    if (!response.ok) throw new Error(typeof parsed.message === "string" ? parsed.message : "本次请求未完成，可以重试。");
    return parsed;
  } catch (error) {
    if (timeout.aborted && !controller.signal.aborted) throw new Error("等待回复超时，输入已保留，可以重试。");
    throw error;
  }
}
const errorText = (err: unknown) => err instanceof Error && err.name !== "TypeError" ? err.message : "学习服务暂时无法连接，请重试。";

function Prerequisites({plan,onQuestion}: {plan: ConceptPlan;onQuestion: (question: string) => void}) {
  const [open,setOpen] = useState<string | null>(null);
  const prefix = useId();
  if (!plan.prerequisites.length) return null;
  return <div className="cx-pre"><h2>前置概念</h2><ul>{plan.prerequisites.map((name,i)=>{
    const body = plan.prerequisiteNotes?.find(note=>note.title===name)?.body;
    const expanded=open===name;
    return <li key={`${name}-${i}`} data-tone={i%4}><button type="button" className="cx-tag" aria-expanded={expanded} aria-controls={`${prefix}-${i}`} onClick={()=>setOpen(expanded ? null : name)}>{name}<ChevronDown size={15} aria-hidden="true"/></button>
      {expanded && <div id={`${prefix}-${i}`} className="cx-pre-note">{body ? <MarkdownView source={body}/> : <button className="cx-quiet" type="button" onClick={()=>onQuestion(`「${name}」是什么意思？它怎样帮助理解「${plan.title}」？`)}>向助教了解这个概念</button>}</div>}
    </li>;
  })}</ul></div>;
}

function ConceptSession({plan,sessionId,onExit}: Props) {
  const notes = useNotebook(sessionId);
  const [chat,setChat] = useState(false);
  const [focusTicket,setFocusTicket] = useState(0);
  const [grading,setGrading] = useState(false);
  const [asking,setAsking] = useState(false);
  const [gradeError,setGradeError] = useState("");
  const [askError,setAskError] = useState("");
  const gradeController = useRef<AbortController | null>(null);
  const askController = useRef<AbortController | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const readMode = notes.mode === "read";
  const showingChat = readMode && chat;
  const localId = plan.id.startsWith("concept:") ? plan.id.slice(8) : plan.title;
  const atlas = readAtlasPlacement(plan.atlas);
  const topicId = atlas?.topicId ?? getTopic(plan.title)?.id ?? (plan.source === "local" ? localId : plan.title);
  const eventBase = {topicId,title:atlas?.title ?? plan.title,source:plan.source,sessionId,mode:"concept" as const,studyFocus:atlas?.studyFocus,question:plan.question,subject:plan.subject,
    parentIds:atlas?.parentIds ?? plan.prerequisites.map(name=>getTopic(name)?.id ?? name)};
  useEffect(()=>()=>{ gradeController.current?.abort();askController.current?.abort(); },[]);
  function cancelGrade() {
    gradeController.current?.abort();gradeController.current=null;setGrading(false);setGradeError("");
  }
  function markRead() {
    if (getNotebook(sessionId).read) return;
    updateNotebook(sessionId,state=>({...state,read:true}),true);
    recordLearning({...eventBase,id:`concept-read:${sessionId}`,kind:"learned",assessment:"read",detail:`已读完「${plan.title}」的概念介绍。`,reviewPrompt:`请用自己的话解释「${plan.title}」，说明它的适用条件。`,reviewAnswer:plan.sections[0].body});
  }
  function switchMode(mode: "read" | "recall") {
    if (mode === "recall") { markRead();askController.current?.abort();askController.current=null;setAsking(false);setAskError("");setChat(false); }
    cancelGrade();
    updateNotebook(sessionId,state=>state.mode===mode?state:{...state,mode});
  }
  function edit(value: string) {
    cancelGrade();
    updateNotebook(sessionId,state=>({...state,draft:value,draftVersion:state.draftVersion+1,assessment:null}));
  }
  async function assess() {
    const before = getNotebook(sessionId);
    if (!before.draft.trim() || before.mode!=="recall" || gradeController.current) return;
    const controller = new AbortController();gradeController.current=controller;setGrading(true);setGradeError("");
    const current = () => {
      const latest=getNotebook(sessionId);
      return !controller.signal.aborted && gradeController.current===controller && latest.mode==="recall" && latest.draftVersion===before.draftVersion && latest.draft===before.draft;
    };
    try {
      const raw = await send({action:"grade",planId:plan.id,source:plan.source,text:before.draft,memory:memoryContext(topicId,plan.title),
        ...(plan.source==="model" && {prerequisites:prerequisiteContext(topicId)})},controller);
      if (!current()) return;
      if (raw.kind!=="grade") throw new Error("没有收到复述批阅结果，原稿已保留。");
      const assessment=readAssessment(raw,before.draft);
      updateNotebook(sessionId,state=>({...state,assessment}),true);
      const id=`concept-recall:${sessionId}:${before.draftVersion}`;
      if (assessment.passed) {
        recordLearning({...eventBase,id,kind:"learned",assessment:"recall",evidence:before.draft,detail:assessment.summary,reviewPrompt:`不看介绍，解释「${plan.title}」并举例。`,reviewAnswer:plan.sections[0].body});
      } else {
        // Each quoted error retains its own evidence. Omissions have a prompt but no fabricated quote.
        const fixes=[...assessment.annotations.map(note=>({detail:note.comment,evidence:note.quote})),...assessment.missing.map(detail=>({detail,evidence:""}))];
        if (!fixes.length) fixes.push({detail:assessment.summary,evidence:""});
        fixes.forEach((note,i)=>recordLearning({...eventBase,...note,id:`${id}:${i}`,kind:"mistake",attemptId:id,stepId:"recall",stepTitle:"概念复述",reviewPrompt:`复述「${plan.title}」时，如何解释这条批注？\n${note.detail}`,reviewAnswer:note.detail}));
        recordPrerequisiteMistakes(raw.prerequisiteMistakes,before.draft,{...eventBase,attemptId:id,stepId:"recall",stepTitle:"概念复述"});
      }
    } catch (err) { if (current()) setGradeError(errorText(err)); }
    finally { if (gradeController.current===controller) {gradeController.current=null;setGrading(false);} }
  }
  function openChat(passage?: Passage | null, question?: string) {
    if (passage || question) updateNotebook(sessionId,state=>({...state,passage:passage??null,...(question ? {question} : {})}));
    setAskError("");setChat(true);setFocusTicket(n=>n+1);
  }
  function closeChat() {setChat(false);requestAnimationFrame(()=>launcher.current?.focus({preventScroll:true}));}
  async function ask() {
    const current = getNotebook(sessionId);
    const question=current.question.trim();
    if (!question || askController.current || current.mode!=="read") return;
    const controller=new AbortController();
    askController.current=controller;setAsking(true);setAskError("");
    const passage=current.passage;
    const id=crypto.randomUUID();
    const stepTitle = plan.sections.find(section=>section.id===passage?.sectionId)?.title;
    const historySummary = memoryContext(topicId,plan.title);
    const event = {...eventBase,id:`concept-ask:${id}`,kind:"question" as const,stepId:passage?.sectionId,stepTitle,
      detail:question,evidence:passage?.quote,reviewPrompt:question};
    recordLearning(event);
    try {
      const history=current.messages.slice(-8).map(msg=>({role:msg.role,content:(msg.passage ? `引用原文「${msg.passage.quote}」\n${msg.content}` : msg.content).slice(0,2000)}));
      const reply=await send({action:"conceptAsk",planId:plan.id,source:plan.source,question,...(passage ?? {}),history,memory:historySummary},controller);
      if (controller.signal.aborted || askController.current!==controller || getNotebook(sessionId).mode!=="read") return;
      if (reply.kind!=="answer" || typeof reply.message!=="string" || !reply.message.trim()) throw new Error("没有收到可读的回复，问题已保留。");
      const content=reply.message;
      updateNotebook(sessionId,state=>({...state,question:state.question===current.question ? "" : state.question,
        passage:state.passage?.sectionId===passage?.sectionId && state.passage?.quote===passage?.quote ? null : state.passage,
        messages:[...state.messages,{id:`${id}-q`,role:"user",content:question,...(passage?{passage}:{})},{id:`${id}-a`,role:"assistant",content}]}),true);
      recordLearning({...event,reviewAnswer:content});
    } catch (err) {if (!controller.signal.aborted) setAskError(errorText(err));}
    finally { if (askController.current===controller) {askController.current=null;setAsking(false);} }
  }

  return <section className="cx-workspace wb-wrap" data-view={notes.mode} data-graded={Boolean(notes.assessment) && !readMode} data-chat={showingChat}>
    <header className="cx-header"><div className="cx-crumbs"><button type="button" className="cx-quiet" onClick={onExit}><ArrowLeft size={16} aria-hidden="true"/>返回学习</button>
      <span className="cx-source">{plan.source==="local" ? "本地例题" : "联网模型"}{notes.read && <span><Check size={13} aria-hidden="true"/>已读</span>}</span></div>
      <h1>{plan.title}</h1>{plan.question && plan.question!==plan.title && <div className="cx-problem"><MarkdownView source={plan.question}/></div>}
    </header>
    {isNotebookTemporary(sessionId) && <p className="cx-error" role="status">当前无法写入浏览器存储，请在离开前复制需要保留的内容。</p>}
    <div className="cx-layout"><aside className="cx-nav" aria-label="概念学习工具">
      <div className="cx-modes" aria-label="学习方式" role="group"><button type="button" aria-pressed={readMode} onClick={()=>switchMode("read")}><BookOpen size={16} aria-hidden="true"/>阅读介绍</button>
        <button type="button" aria-pressed={!readMode} onClick={()=>switchMode("recall")}><NotebookPen size={16} aria-hidden="true"/>自己复述</button></div>
      {readMode && <Prerequisites plan={plan} onQuestion={question=>openChat(null,question)}/>}
    </aside>
    {readMode ? <ConceptReading plan={plan} read={notes.read} onRead={markRead} onRecall={()=>switchMode("recall")} onAsk={passage=>openChat(passage)}/> : <ConceptRecall value={notes.draft} result={notes.assessment} busy={grading} error={gradeError} onChange={edit} onSubmit={()=>void assess()}
      onEdit={()=>edit(notes.draft)} onRead={()=>switchMode("read")}/>}
    {showingChat && <ConceptConversation plan={plan} notes={notes} busy={asking} error={askError} focusTicket={focusTicket} onQuestion={question=>updateNotebook(sessionId,state=>({...state,question}))} onClearQuote={()=>updateNotebook(sessionId,state=>({...state,passage:null}))} onClose={closeChat} onSend={()=>void ask()}/>}
    </div>
    {readMode && !chat && <button ref={launcher} className="cx-launch" type="button" aria-expanded={false} aria-controls="cx-conversation" onClick={()=>openChat()}><MessageCircleMore size={18} aria-hidden="true"/>问点什么{notes.passage && <Paperclip size={14} aria-label="已引用原文"/>}</button>}
  </section>;
}
export function ConceptWorkspace(props: Props) {return <ConceptSession key={props.sessionId} {...props}/>;}
