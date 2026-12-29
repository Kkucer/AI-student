"use client";

import { StudySheet } from "@/components/why/study-sheet";
import { useLessonRequest } from "@/components/why/lesson-request";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check } from "lucide-react";
import { readAtlasPlacement } from "@/lib/knowledge-atlas/placement";
import { getTopic } from "@/lib/knowledge-atlas/topics";
import { memoryContext, prerequisiteContext, recordLearning, recordPrerequisiteMistakes } from "@/lib/learning-agent/memory";
import { Lecture } from "@/components/guide/lecture";
import { ConceptRecall } from "./recall";
import { useLessonDiscussion } from "./discussion";
import { getNotebook, isNotebookTemporary, readAssessment, updateNotebook, useNotebook, type ConceptSession } from "./store";
import "./workspace.css";

type Props = {row:ConceptSession; onExit: () => void; embedded?:boolean};

const errorText = (err: unknown) => err instanceof Error && err.name !== "TypeError" ? err.message : "学习服务暂时无法连接，请重试。";

export function ConceptWorkspace(props:Props) {
  const {row,embedded}=props;
  const notes=useNotebook(row.sessionId);
  if (!embedded && notes.mode==="read") return <Lecture row={row} onRecall={()=>{
    updateNotebook(row.sessionId,state=>({...state,mode:"recall"}));
    window.scrollTo(0,0);
  }}/>;
  return <RecallWorkspace key={row.sessionId} {...props}/>;
}

function RecallWorkspace({row:{plan,sessionId},onExit,embedded}: Props) {
  const send=useLessonRequest();
  const [grading,setGrading] = useState(false);
  const [gradeError,setGradeError] = useState("");
  const gradeController = useRef<AbortController | null>(null);
  const localId = plan.id.startsWith("concept:") ? plan.id.slice(8) : plan.title;
  const atlas = readAtlasPlacement(plan.atlas);
  const topicId = atlas?.topicId ?? getTopic(plan.title)?.id ?? (plan.source === "local" ? localId : plan.title);
  const eventBase = {topicId,title:atlas?.title ?? plan.title,source:plan.source,sessionId,mode:"concept" as const,studyFocus:atlas?.studyFocus,question:plan.question,subject:plan.subject,
    parentIds:atlas?.parentIds ?? plan.prerequisites.map(name=>getTopic(name)?.id ?? name)};
  const {notes,chat,panel,trigger}=useLessonDiscussion(plan,eventBase,state=>
    ({page:"recall",draft:state.draft,
      focus:state.assessment && [state.assessment.summary,...state.assessment.missing,...state.assessment.annotations.map(item=>item.comment)].join("\n") || undefined}));
  useEffect(()=>()=>gradeController.current?.abort(),[]);
  function cancelGrade() {
    gradeController.current?.abort();gradeController.current=null;setGrading(false);setGradeError("");
  }
  function read() {
    cancelGrade();
    updateNotebook(sessionId,state=>({...state,mode:"read"}));
    window.scrollTo(0,0);
  }
  function edit(value: string) {
    cancelGrade();
    updateNotebook(sessionId,state=>({...state,draft:value,draftVersion:state.draftVersion+1,assessment:null}));
  }
  async function assess() {
    const before = getNotebook(sessionId);
    if (!before.draft.trim() || gradeController.current) return;
    const controller = new AbortController();gradeController.current=controller;setGrading(true);setGradeError("");
    const current = () => {
      const latest=getNotebook(sessionId);
      return !controller.signal.aborted && gradeController.current===controller && (embedded || latest.mode==="recall") && latest.draftVersion===before.draftVersion && latest.draft===before.draft;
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

  return <section className="cx-workspace wb-wrap" data-view="recall" data-embedded={!!embedded} data-graded={Boolean(notes.assessment)} data-chat={chat}>
    {!embedded && <div className="cx-crumbs"><button type="button" className="wb-study-back" onClick={onExit}><ArrowLeft size={16} aria-hidden="true"/>返回学习</button>
      <span className="cx-source">{plan.source==="local" ? "本地例题" : "联网模型"}{notes.read && <span><Check size={13} aria-hidden="true"/>已读</span>}</span></div>}
    {isNotebookTemporary(sessionId) && <p className="cx-error" role="status">当前无法写入浏览器存储，请在离开前复制需要保留的内容。</p>}
    <div className="cx-layout">
      <StudySheet title={plan.title} question={plan.question!==plan.title ? plan.question : undefined} actions={<>
        {!embedded && !chat && <button type="button" className="wb-study-tool" onClick={read}><BookOpen size={16} aria-hidden="true"/>返回讲解</button>}
        {trigger}
      </>}>
        <ConceptRecall value={notes.draft} result={notes.assessment} busy={grading} error={gradeError} onChange={edit} onSubmit={()=>void assess()}
          onEdit={()=>edit(notes.draft)} onRead={embedded?undefined:read}/>
      </StudySheet>
      {chat && panel}
    </div>
  </section>;
}
