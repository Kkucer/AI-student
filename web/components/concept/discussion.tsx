"use client";

import { useLessonRequest } from "@/components/why/lesson-request";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MessageCircleMore, Paperclip } from "lucide-react";
import { answerText } from "@/components/derivation/state";
import { memoryContext, recordLearning } from "@/lib/learning-agent/memory";
import type { OnPreview } from "@/lib/whyboard/stream";
import type { ConceptPlan, Plan, StudyActivity } from "@/lib/whyboard/types";
import type { StudyMaterial } from "@/lib/whyboard/attachments";
import { lessonBase } from "@/lib/whyboard/progress";
import type { LearningInput } from "@/lib/learning-agent/state";
import { formulaReference } from "@/lib/whyboard/lecture";
import { useRevisions } from "./revisions";
import { ConceptConversation } from "./conversation";
import { getNotebook, updateNotebook, useNotebook, type Notebook, type Passage } from "./store";
import "./workspace.css";

type ReadingPlan = Pick<ConceptPlan,"id" | "title" | "sections" | "source" | "suggestions"> & {nodeLesson?:boolean};
type ResumeFormula = (draft:string)=>boolean;
type FormulaThread = {passage:Passage; text:boolean; resume:ResumeFormula; previous:Pick<Notebook,"question"|"passage">};
export type InlineDiscussion={
  messages:Notebook["messages"];
  send:(question:string,passage:Passage|null,signal:AbortSignal,onPreview:OnPreview)=>Promise<string>;
  show:(passage:Passage,draft:string|undefined,resume:ResumeFormula,text:boolean)=>void;
  sidebarBusy:boolean;
};
type Subject = Omit<LearningInput,"kind"> & { sessionId: string };
export type CurrentWork = StudyActivity & {draft?:string;materials?:StudyMaterial[]};
const labels={derivation:"当前演算",concept:"概念讲解",recall:"我的复述",guide:"当前讲解",quiz:"当前练习",nodes:"当前节点"};

function readingFocus(plan:ReadingPlan) {
  // Read the visible section at send time. Only take text from this lesson's data.
  const sections=Array.from(document.querySelectorAll<HTMLElement>(".cx-reading [data-concept-body]"));
  const element=sections.find(node=>{
    const box=node.getBoundingClientRect();
    return box.bottom>Math.min(innerHeight*.34,240) && box.top<innerHeight;
  });
  const section=plan.sections.find(item=>item.id===element?.dataset.conceptBody);
  return section?.title;
}

/** Keep input local. Take a fresh snapshot of the visible activity when the learner sends a question. */
export function useLessonDiscussion(plan:ReadingPlan,eventBase:Subject,work:CurrentWork|((notes:Notebook)=>CurrentWork)) {
  const requestDesk=useLessonRequest();
  const {sessionId,topicId}=eventBase;
  const notes=useNotebook(sessionId);
  const {display,history:revisionHistory,answerAction}=useRevisions(sessionId,plan,notes,eventBase.mode==="derivation"?"derivation":"concept");
  const currentWork=typeof work==="function" ? work(notes) : work;
  const {page,focus,draft,materials}=currentWork;
  const field=page==="quiz" ? "quizQuestion" : "question";
  const canQuote=page==="guide" || page==="concept" || page==="nodes";
  const contains=(sections:ReadingPlan["sections"],candidate:Passage)=>sections.some((section,i)=>section.id===candidate.sectionId &&
    sections.slice(i).map(s=>s.body).join("\n\n").replace(/\s+/g," ").includes(candidate.quote.replace(/\s+/g," ")));
  const activePassage=(candidate:Passage|null)=>canQuote && candidate && contains(display.sections,candidate) ? candidate : null;
  const [chat,setChat] = useState(false);
  const [thread,setThread] = useState<FormulaThread>();
  const [focusTicket,setFocusTicket] = useState(0);
  const [asking,setAsking] = useState(false);
  const [preview,setPreview]=useState("");
  const [askError,setAskError] = useState("");
  const askController = useRef<AbortController | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  useEffect(()=>()=>askController.current?.abort(),[]);
  function cancelDiscussion() {
    askController.current?.abort();
    askController.current=null;
    setAsking(false);setPreview("");setAskError("");setChat(false);
  }
  function openChat(passage?: Passage | null, question?: string) {
    if (passage || question) {
      setThread(undefined);
      updateNotebook(sessionId,state=>({...state,passage:passage??null,...(question ? {question} : {})}));
    }
    setAskError("");setChat(true);setFocusTicket(n=>n+1);
  }
  function finishThread() {
    if (!thread) return;
    updateNotebook(sessionId,state=>({...state,...thread.previous}));
    setThread(undefined);
  }
  function closeChat(restoreFocus=true) {
    if (!askController.current && !getNotebook(sessionId).question) finishThread();
    setChat(false);
    if(restoreFocus)requestAnimationFrame(()=>launcher.current?.focus({preventScroll:true}));
  }
  function showFormula(passage:Passage,draft:string|undefined,resume:ResumeFormula,text:boolean) {
    if (askController.current) return;
    const current=getNotebook(sessionId);
    const previous=thread?.previous ?? {question:current.question,passage:current.passage};
    setThread({passage,resume,previous,text});
    updateNotebook(sessionId,state=>({...state,question:draft ?? (thread ? state.question : ""),passage}));
    openChat();
  }
  function returnToFormula() {
    if (!thread || askController.current) return;
    if (!thread.resume(getNotebook(sessionId).question)) {
      setAskError("讲义内容已变化，请重新选择原文。草稿仍在侧栏。");
      return;
    }
    finishThread();
    setChat(false);
  }
  async function send(question:string,passage:Passage|null,signal:AbortSignal,onPreview:OnPreview,inline?:"formula"|"depth"){
    const current=getNotebook(sessionId);
    const id=crypto.randomUUID();
    const stepTitle = plan.sections.find(section=>section.id===passage?.sectionId)?.title;
    const historySummary = memoryContext(topicId,plan.title);
    const event = {...eventBase,id:`lesson-ask:${id}`,kind:"question" as const,stepId:passage?.sectionId,stepTitle,
      detail:question,evidence:passage?.quote,reviewPrompt:question};
    const history=current.messages.slice(-8).map(msg=>({role:msg.role,content:(msg.passage ? `引用原文「${msg.passage.quote}」\n${msg.content}` : msg.content).slice(0,2000)}));
    // The online plan stays immutable. Treat a selection from a local revision
    // as student-supplied context, never as a verified quote from the original.
    const quoted=!plan.nodeLesson && passage && contains(plan.sections,passage) ? passage : null;
    const reference=passage && formulaReference(display.sections,passage);
    // Node text is prepared separately; its offsets are not original lesson IDs.
    const visible=plan.nodeLesson && passage ? [passage.quote,reference?.context,focus].filter(Boolean).join("\n") :
      passage && !quoted ? (inline && reference ? passage.quote+"\n"+reference.context : passage.quote) :
      reference?.context || (inline==="depth" ? plan.title : focus || (canQuote ? readingFocus(plan) : undefined));
    const context={planId:plan.id,source:plan.source,question,history,memory:historySummary,
      activity:{page,...(visible?.trim() && {focus:visible.slice(0,6000)})},
      ...(!inline && draft?.trim() && {draft}),...(!inline && materials?.length && {materials})};
    const reply=await requestDesk(eventBase.mode==="derivation"
      ? {action:"ask",...context,quote:quoted?.quote}
      : {action:"conceptAsk",...context,...(passage && !plan.nodeLesson && {sectionId:passage.sectionId,quote:quoted?.quote})},signal,{onPreview});
    signal.throwIfAborted();
    const content=answerText(reply);
    updateNotebook(sessionId,state=>({...state,...(!inline && {[field]:state[field]===current[field] ? "" : state[field],
      passage:!thread && state.passage?.sectionId===passage?.sectionId && state.passage?.quote===passage?.quote ? null : state.passage}),
      messages:[...state.messages,{id:`${id}-q`,role:"user",content:question,...(inline && {inline}),...(passage?{passage}:{})},{id:`${id}-a`,role:"assistant",content}]}),true);
    if(inline!=="depth")recordLearning({...event,reviewAnswer:content});
    return content;
  }

  const inquiry:InlineDiscussion={
    messages:notes.messages,
    send:(question,passage,signal,preview)=>send(question,passage,signal,preview,passage ? "formula" : "depth"),
    show:showFormula,sidebarBusy:asking,
  };

  async function ask() {
    const current = getNotebook(sessionId);
    const question=current[field]?.trim();
    if (!question || askController.current) return;
    const controller=new AbortController();
    askController.current=controller;
    setAsking(true);setAskError("");setPreview("");
    try {
      await send(question,activePassage(current.passage),controller.signal,({body})=>{
        if(!controller.signal.aborted && askController.current===controller)setPreview(body);
      });
    } catch (err) {if (!controller.signal.aborted) setAskError(err instanceof Error && err.name!=="TypeError" ? err.message : "没有收到回复，问题已保留。");}
    finally { if (askController.current===controller) {askController.current=null;setAsking(false);setPreview("");} }
  }

  const passage=activePassage(notes.passage);
  const citation=useMemo(()=>chat && passage ? formulaReference(display.sections,passage) : undefined,[chat,passage,display.sections]);
  const panel = chat && <ConceptConversation citation={citation?.label} answerAction={plan.nodeLesson ? undefined : answerAction} plan={plan} notes={{...notes,passage,question:notes[field]??""}} busy={asking} error={askError}
    preview={preview} onStop={()=>askController.current?.abort()} heading="问 AI" focusTicket={focusTicket} contextLabel={labels[page]} draft={draft} focus={focus} fileCount={materials?.length}
    onQuestion={question=>updateNotebook(sessionId,state=>({...state,[field]:question}))}
    returnLabel={thread?.text ? "回到原文下方" : "回到原式追问"}
    onReturnToFormula={thread && passage && passage.sectionId===thread.passage.sectionId && passage.at===thread.passage.at && passage.quote===thread.passage.quote ? returnToFormula : undefined}
    onClearQuote={()=>{setThread(undefined);updateNotebook(sessionId,state=>({...state,passage:null}));}}
    onClose={()=>closeChat()} onSend={()=>void ask()}/>;
  const trigger = <button ref={launcher} className="cx-launch" type="button" aria-expanded={chat}
    aria-controls={chat?"cx-conversation":undefined} onClick={()=>chat ? closeChat() : openChat()}><MessageCircleMore size={18} aria-hidden="true"/>
    问 AI{passage && <Paperclip size={14} aria-label="已引用原文"/>}</button>;
  return {openChat, closeChat, chat, panel, trigger, cancelDiscussion, notes, display, revisionHistory, citation, inquiry};
}

/** Shared side panel for pages without a selectable reading passage. */
export function StudyDiscussion({plan,sessionId,work,children}:{
  plan:Plan|ConceptPlan;sessionId:string;work:CurrentWork;children:(trigger:ReactNode)=>ReactNode;
}) {
  const {trigger,chat,panel}=useLessonDiscussion({...plan,sections:[]},lessonBase(plan,sessionId),work);
  return <div className="cx-workspace cx-study" data-chat={chat} data-activity={work.page}>
    <div className="cx-study-main">{children(trigger)}</div>
    {panel}
  </div>;
}
