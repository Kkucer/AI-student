"use client";

import { InlineMath } from "@/components/inline-math";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Check, CircleCheck, CornerDownRight, NotebookPen, PencilLine } from "lucide-react";
import { StudyDiscussion } from "@/components/concept/discussion";
import { LessonReading } from "./reading";
import { MarkdownView } from "@/components/markdown";
import { answerDraftKey, readDraft, saveDraft } from "@/components/why/drafts";
import { memoryIsTemporary, recordLearningBatch, recordPrerequisiteMistakes } from "@/lib/learning-agent/memory";
import { correctChoice, letters, questionFor, type Guide } from "@/lib/whyboard/guide";
import { currentKey, guideEvents, lessonBase, moveGuide, passedChecks, supportLabel, type GuideAction, type Progress } from "@/lib/whyboard/progress";
import type { ConceptPlan, Plan } from "@/lib/whyboard/types";
import { GuideQuestion } from "./question";
import "./workspace.css";

type Lesson = Plan | ConceptPlan;
type Props = {
  plan: Lesson;
  sessionId: string;
  guide: Guide;
  progress: Progress;
  workHref?: string;
  onProgress: (sessionId: string, progress: Progress) => void;
};
type StepProps = Pick<Props,"guide"|"progress"> & {onAction: (action: GuideAction) => void};

function FullLesson({plan,sessionId,guide,progress,onAction}: StepProps & Pick<Props,"plan"|"sessionId">) {
  const complete=passedChecks(progress).length===guide.checks.length;
  return <LessonReading plan={plan} sessionId={sessionId}>
    <div className="wg-actions wg-reading-end">
      <button type="button" className="wb-button" onClick={()=>onAction("try")}>
        {complete ? "返回学习小结" : progress.attempts.length ? "合上讲解，继续试试" : "合上讲解，试一步"}<ArrowRight size={17} aria-hidden="true"/>
      </button>
      {!complete && <button type="button" className="wg-link" onClick={()=>onAction("pause")}>先到这里</button>}
    </div>
  </LessonReading>;
}

function Attempts({guide,progress,index}: Pick<StepProps,"guide"|"progress"> & {index:number}) {
  const attempts=progress.attempts.filter(item=>item.key==="main-"+index || item.key==="retry-"+index);
  return <details className="wg-attempts">
    <summary>查看作答{attempts.length>1 ? ` · ${attempts.length} 次` : ""}</summary>
    {attempts.map((attempt,i)=>{
      const question=questionFor(guide,attempt.key)!;
      return <div key={i} className="wg-attempt">
        <MarkdownView source={question.prompt}/>
        <div className="wg-answer-row"><span>你的回答</span><MarkdownView source={attempt.answer}/></div>
        {!attempt.passed && <>
          <div className="wg-answer-row"><span>参考答案</span><MarkdownView source={correctChoice(question)}/></div>
          <MarkdownView source={attempt.feedback ?? question.explanation}/>
        </>}
      </div>;
    })}
  </details>;
}

function Outcome({guide,progress,onAction,embedded}: StepProps & {embedded:boolean}) {
  const {phase,attempts}=progress;
  const done=passedChecks(progress);
  const last=attempts.at(-1);
  const extra=last?.key==="practice";
  if (phase==="paused") {
    return <>
      <h1>{!attempts.length ? "已读完讲解" : "这一步留到下次"}</h1>
      <p className="wg-message">下次可以从「{guide.checks[done.length].focus}」继续。</p>
      <div className="wg-actions">
        <Link href="/learn" className="wb-button">返回提问</Link>
        <button type="button" className="wb-quiet-button" onClick={()=>onAction("try")}>现在试试</button>
        {!embedded && <button type="button" className="wg-link" onClick={()=>onAction("read")}>回看讲解</button>}
      </div>
    </>;
  }
  if (phase==="done") {
    return <>
      <h1 className="wg-finished"><CircleCheck size={31} aria-hidden="true"/>初步学习完成</h1>
      <ul className="wg-skills">{done.map((attempt,index)=>{
        const item=questionFor(guide,attempt.key)!;
        return <li key={attempt.key}>
          <div className="wg-skill-title"><strong>{guide.checks[index].focus}</strong><span data-assisted={attempt.support!=="direct"}>{supportLabel[attempt.support]}</span></div>
          <MarkdownView source={attempt.feedback ?? item.explanation}/>
          <Attempts guide={guide} progress={progress} index={index}/>
        </li>;
      })}</ul>
      {done.some(item=>item.support==="retry" || item.support==="hint") &&
        <p className="wg-note">已记下用过提示或补讲的地方，复习时会优先检查。</p>}
      <div className="wg-actions">
        <Link href="/learn" className="wb-button">学到这里<Check size={17} aria-hidden="true"/></Link>
        <button type="button" className="wb-quiet-button" onClick={()=>onAction("practice")}>{extra?"查看加练结果":"再练一题"}</button>
        {!embedded && <button type="button" className="wg-link" onClick={()=>onAction("read")}>回看讲解</button>}
      </div>
    </>;
  }
  if (!last) return null;
  const item=questionFor(guide,last.key)!;
  return <>
    <h1>{extra ? last.passed ? "这道变式答对了" : "换个情境，再看这个关键点" : "这一步再看看"}</h1>
    <div className="wg-explanation">
      <MarkdownView className="wg-original" source={item.prompt}/>
      <div className="wg-answer-row"><span>你的回答</span><MarkdownView source={last.answer}/></div>
      {!last.passed && <div className="wg-answer-row"><span>参考答案</span><MarkdownView source={correctChoice(item)}/></div>}
      <MarkdownView className="wg-reason" source={last.feedback ?? item.explanation}/>
      {last.feedback && <details><summary>查看讲解</summary><MarkdownView source={item.explanation}/></details>}
    </div>
    {extra ? <>
      <p className="wg-note">{last.passed ? supportLabel[last.support]+"。已记入本次加练。" : "这个疑点已记入复习，初步学习仍然算完成。"}</p>
      <div className="wg-actions">
        <Link className="wb-button" href="/learn">学到这里</Link>
        <button type="button" className="wg-link" onClick={()=>onAction("summary")}>返回学习小结</button>
        {!embedded && <button type="button" className="wg-link" onClick={()=>onAction("read")}>回看讲解</button>}
      </div>
    </> : <div className="wg-actions">
      <button type="button" className="wb-button" onClick={()=>onAction("try")}>{last.key.startsWith("retry")?"再试原题":"换个例子试试"}<ArrowRight size={17} aria-hidden="true"/></button>
      {!embedded && <button type="button" className="wb-quiet-button" onClick={()=>onAction("read")}>看完整讲解</button>}
      <button type="button" className="wg-link" onClick={()=>onAction("pause")}>下次再练</button>
    </div>}
  </>;
}

export function GuideWorkspace({sessionId,plan,guide,progress,workHref,onProgress}: Props) {
  const {phase}=progress;
  const active=phase==="test" || phase==="practice";
  const key=active ? currentKey(progress) : phase;
  const root=useRef<HTMLDivElement>(null);
  const derivation="steps" in plan;

  useEffect(()=>{
    const content=root.current;
    if (!content) return;
    content.focus({preventScroll:true});
    window.scrollTo({top:0,behavior:"instant"});
  },[key]);

  function act(action: GuideAction, mistakes?: unknown) {
    const next=moveGuide(guide,progress,action);
    if (next===progress) return;
    if (typeof action==="object") saveDraft("",answerDraftKey(sessionId,action.key));
    const events=guideEvents(plan,sessionId,guide,progress,action);
    recordLearningBatch(events);
    const miss=events.find(event=>event.kind==="mistake");
    if (miss?.attemptId && miss.evidence) {
      recordPrerequisiteMistakes(mistakes,miss.evidence,{...miss,attemptId:miss.attemptId});
    }
    onProgress(sessionId,next);
  }
  return <section className="wg-stage wb-wrap" data-phase={phase}>
    {workHref && <div className="wg-bar">
      <Link className="wg-link" href="/learn"><ArrowLeft size={16} aria-hidden="true"/>返回学习</Link>
      <Link className="wg-link" href={workHref}>
        {derivation ? <><PencilLine size={16} aria-hidden="true"/>打开演算纸</> : <><NotebookPen size={16} aria-hidden="true"/>打开复述笔记</>}
      </Link>
    </div>}
    {memoryIsTemporary() && <p className="wb-storage-notice" role="status">浏览器暂时无法保存学习记录。</p>}
    <div className="wg-focus" ref={root} tabIndex={-1} aria-label={plan.title} role="region">
      {phase==="read" ? <FullLesson plan={plan} sessionId={sessionId} guide={guide} progress={progress} onAction={act}/> :
        <GuideActivity key={key} plan={plan} sessionId={sessionId} guide={guide} progress={progress} embedded={!workHref} act={act}/>}
    </div>
  </section>;
}

function GuideActivity({plan,sessionId,guide,progress,embedded,act}:Pick<Props,"plan"|"sessionId"|"guide"|"progress"> & {
  embedded:boolean;act:(action:GuideAction,mistakes?:unknown)=>void;
}) {
  const {phase}=progress;
  const active=phase==="test" || phase==="practice";
  const key=active ? currentKey(progress) : phase;
  const lesson=lessonBase(plan,sessionId);
  const derivation="steps" in plan;
  const [draft,setDraft]=useState(()=>active?readDraft(answerDraftKey(sessionId,key)).slice(0,1200):"");
  const question=active && questionFor(guide,key);
  const last=progress.attempts.at(-1);
  const focus=question ? [question.prompt,...question.choices.map((choice,i)=>letters[i]+". "+choice),
    progress.hints.includes(key) && question.hint].filter(Boolean).join("\n") :
    phase==="intro" ? guide.lead : (phase==="done" ? progress.attempts : last?[last]:[]).map(attempt=>{
      const item=questionFor(guide,attempt.key);
      return [item?.prompt,"我的作答："+attempt.answer,attempt.feedback ?? item?.explanation].join("\n");
    }).join("\n");
  return <StudyDiscussion plan={plan} sessionId={sessionId} work={{page:phase==="intro"?"guide":"quiz",focus,draft}}>
    {trigger=><article className="wg-page">
      <div className="cx-topic-bar">
        {phase==="intro" ? <h1><InlineMath text={plan.title}/></h1> : active ? <h1 className="wg-topic"><InlineMath text={plan.title}/></h1> :
          <div className="wg-topic"><CornerDownRight size={15} aria-hidden="true"/><InlineMath text={plan.title}/></div>}
        {trigger}
      </div>
      {phase==="intro" ? <>
        <MarkdownView source={guide.lead} className="wg-lead"/>
        <div className="wg-actions">
          <button type="button" className="wb-button" onClick={()=>act("read")}><BookOpen size={18} aria-hidden="true"/>{derivation?"看完整推导":"看完整讲解"}</button>
          <button type="button" className="wb-quiet-button" onClick={()=>act("try")}>我先试试<ArrowRight size={17} aria-hidden="true"/></button>
        </div>
      </> : <>
        {active ? <GuideQuestion draft={draft} setDraft={setDraft} embedded={embedded} sessionId={sessionId} planId={plan.id} topicId={lesson.topicId} guide={guide} progress={progress} onAction={act}/> :
          <Outcome embedded={embedded} guide={guide} progress={progress} onAction={act}/>}
      </>}
    </article>}
  </StudyDiscussion>;
}
