"use client";

import { InlineMath } from "@/components/inline-math";
import { useLessonRequest } from "@/components/why/lesson-request";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check, ChevronDown, NotebookPen } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { readAtlasPlacement } from "@/lib/knowledge-atlas/placement";
import { getTopic } from "@/lib/knowledge-atlas/topics";
import { memoryContext, prerequisiteContext, recordLearning, recordPrerequisiteMistakes } from "@/lib/learning-agent/memory";
import type { ConceptPlan } from "@/lib/whyboard/types";
import { ConceptReading } from "./reading";
import { ConceptRecall } from "./recall";
import { useLessonDiscussion } from "./discussion";
import { getNotebook, isNotebookTemporary, readAssessment, updateNotebook } from "./store";
import "./workspace.css";

type Props = {plan: ConceptPlan; sessionId: string; onExit: () => void; view?: "read" | "recall"};

const errorText = (err: unknown) => err instanceof Error && err.name !== "TypeError" ? err.message : "学习服务暂时无法连接，请重试。";

export function Prerequisites({plan,onQuestion}: {plan: ConceptPlan;onQuestion: (question: string) => void}) {
  const [open,setOpen] = useState<string | null>(null);
  const prefix = useId();
  if (!plan.prerequisites.length) return null;
  return <div className="cx-pre"><h2>前置概念</h2><ul>{plan.prerequisites.map((name,i)=>{
    const body = plan.prerequisiteNotes?.find(note=>note.title===name)?.body;
    const expanded=open===name;
    return <li key={`${name}-${i}`} data-tone={i%4}><button type="button" className="cx-tag" aria-expanded={expanded} aria-controls={`${prefix}-${i}`} onClick={()=>setOpen(expanded ? null : name)}><InlineMath text={name}/><ChevronDown size={15} aria-hidden="true"/></button>
      {expanded && <div id={`${prefix}-${i}`} className="cx-pre-note">{body ? <MarkdownView source={body}/> : <button className="cx-quiet" type="button" onClick={()=>onQuestion(`「${name}」是什么意思？它怎样帮助理解「${plan.title}」？`)}>向助教了解这个概念</button>}</div>}
    </li>;
  })}</ul></div>;
}

function ConceptSession({plan,sessionId,onExit,view}: Props) {
  const send=useLessonRequest();
  const [grading,setGrading] = useState(false);
  const [gradeError,setGradeError] = useState("");
  const gradeController = useRef<AbortController | null>(null);
  const localId = plan.id.startsWith("concept:") ? plan.id.slice(8) : plan.title;
  const atlas = readAtlasPlacement(plan.atlas);
  const topicId = atlas?.topicId ?? getTopic(plan.title)?.id ?? (plan.source === "local" ? localId : plan.title);
  const eventBase = {topicId,title:atlas?.title ?? plan.title,source:plan.source,sessionId,mode:"concept" as const,studyFocus:atlas?.studyFocus,question:plan.question,subject:plan.subject,
    parentIds:atlas?.parentIds ?? plan.prerequisites.map(name=>getTopic(name)?.id ?? name)};
  const {notes,openChat,chat,cancelDiscussion,panel,trigger,display,revisionHistory,citation,inquiry}=useLessonDiscussion(plan,eventBase,state=>
    (view ?? state.mode)==="read" ? {page:"concept"} : {page:"recall",draft:state.draft,
      focus:state.assessment && [state.assessment.summary,...state.assessment.missing,...state.assessment.annotations.map(item=>item.comment)].join("\n") || undefined});
  const readMode = (view ?? notes.mode) === "read";
  const showingChat = chat;
  useEffect(()=>()=>gradeController.current?.abort(),[]);
  function cancelGrade() {
    gradeController.current?.abort();gradeController.current=null;setGrading(false);setGradeError("");
  }
  function markRead() {
    if (getNotebook(sessionId).read) return;
    updateNotebook(sessionId,state=>({...state,read:true}),true);
    recordLearning({...eventBase,id:`concept-read:${sessionId}`,kind:"learned",assessment:"read",detail:`已读完「${plan.title}」的概念介绍。`,reviewPrompt:`请用自己的话解释「${plan.title}」，说明它的适用条件。`,reviewAnswer:plan.sections[0].body});
  }
  function switchMode(mode: "read" | "recall") {
    if (mode === "recall") markRead();
    cancelDiscussion();
    cancelGrade();
    updateNotebook(sessionId,state=>state.mode===mode?state:{...state,mode});
  }
  function edit(value: string) {
    cancelGrade();
    updateNotebook(sessionId,state=>({...state,draft:value,draftVersion:state.draftVersion+1,assessment:null}));
  }
  async function assess() {
    const before = getNotebook(sessionId);
    if (!before.draft.trim() || (view ?? before.mode)!=="recall" || gradeController.current) return;
    const controller = new AbortController();gradeController.current=controller;setGrading(true);setGradeError("");
    const current = () => {
      const latest=getNotebook(sessionId);
      return !controller.signal.aborted && gradeController.current===controller && (view ?? latest.mode)==="recall" && latest.draftVersion===before.draftVersion && latest.draft===before.draft;
    };
    try {
      const raw = await send({action:"grade",planId:plan.id,source:plan.source,text:before.draft,memory:memoryContext(topicId,plan.title),
        ...(plan.source==="model" && {prerequisites:prerequisiteContext(topicId)})},controller.signal);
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

  return <section className="cx-workspace wb-wrap" data-view={view ?? notes.mode} data-embedded={!!view} data-graded={Boolean(notes.assessment) && !readMode} data-chat={showingChat}>
    <header className="cx-header">{!view && <div className="cx-crumbs"><button type="button" className="cx-quiet" onClick={onExit}><ArrowLeft size={16} aria-hidden="true"/>返回学习</button>
      <span className="cx-source">{plan.source==="local" ? "本地例题" : "联网模型"}{notes.read && <span><Check size={13} aria-hidden="true"/>已读</span>}</span></div>}
      <div className="cx-topic-bar"><h1><InlineMath text={plan.title}/></h1>{trigger}</div>
      {plan.question && plan.question!==plan.title && <div className="cx-problem"><MarkdownView source={plan.question}/></div>}
      {readMode && revisionHistory}
    </header>
    {isNotebookTemporary(sessionId) && <p className="cx-error" role="status">当前无法写入浏览器存储，请在离开前复制需要保留的内容。</p>}
    <div className="cx-layout">{(!view || (readMode && plan.prerequisites.length>0)) && <aside className="cx-nav" aria-label="概念学习工具">
      {!view && <div className="cx-modes" aria-label="学习方式" role="group"><button type="button" aria-pressed={readMode} onClick={()=>switchMode("read")}><BookOpen size={16} aria-hidden="true"/>阅读介绍</button>
        <button type="button" aria-pressed={!readMode} onClick={()=>switchMode("recall")}><NotebookPen size={16} aria-hidden="true"/>自己复述</button></div>}
      {readMode && <Prerequisites plan={plan} onQuestion={question=>openChat(null,question)}/>}
    </aside>}
    {readMode ? <ConceptReading plan={display} inquiry={plan.source==="model" ? inquiry : undefined} citation={citation} read={notes.read} onRead={markRead} onRecall={view?undefined:()=>switchMode("recall")} onAsk={passage=>openChat(passage)}/> : <ConceptRecall value={notes.draft} result={notes.assessment} busy={grading} error={gradeError} onChange={edit} onSubmit={()=>void assess()}
      onEdit={()=>edit(notes.draft)} onRead={view?undefined:()=>switchMode("read")}/>}
    {showingChat && panel}
    </div>
  </section>;
}
export function ConceptWorkspace(props: Props) {return <ConceptSession key={props.sessionId} {...props}/>;}
