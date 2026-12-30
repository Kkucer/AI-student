"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpenCheck, ListChecks, LoaderCircle, NotebookPen } from "lucide-react";
import { restorePreview } from "@/components/why/streaming";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { saveConceptProgress, savePreparedConceptPlan, updateNotebook, useNotebook, type ConceptSession } from "@/components/concept/store";
import { saveGuideProgress, savePreparedPlan, type SavedSession } from "@/components/why/library";
import { LessonAccess, useLessonRequest } from "@/components/why/lesson-request";
import type { ConceptPlan } from "@/lib/whyboard/types";
import { memoryContext, recordLearning } from "@/lib/learning-agent/memory";
import { readGuide } from "@/lib/whyboard/guide";
import { lessonBase, moveGuide, restoreProgress } from "@/lib/whyboard/progress";
import { LessonReading } from "./reading";
import { GuideWorkspace } from "./workspace";
import "./lecture.css";

type LessonRow=SavedSession|ConceptSession;

/** Reading never waits for an exercise. Generate and cache one set only on explicit request. */
export function Lecture({row,concept,onRecall,onPractice}:{row:LessonRow;concept?:ConceptPlan;onRecall?:()=>void;onPractice?:()=>void}) {
  const {sessionId,plan}=row;
  const notes=useNotebook(sessionId);
  const request=useLessonRequest();
  const active=useRef<AbortController|null>(null);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState<{position:"top"|"end";message:string}>();
  const [practicing,setPracticing]=useState(false);
  const scroll=useRef(0);
  const guide=readGuide(plan.guide);
  const base=lessonBase(plan,sessionId);
  const save="steps" in plan ? saveGuideProgress : saveConceptProgress;
  useEffect(()=>()=>active.current?.abort(),[]);
  useLayoutEffect(()=>{if(!concept)restorePreview(sessionId);},[sessionId,concept]);

  function markRead(){
    if(notes.read)return;
    updateNotebook(sessionId,state=>({...state,read:true}),true);
    recordLearning({...base,id:"read:"+sessionId,kind:"learned",assessment:"read",detail:"读完了「"+plan.title+"」的讲解。"});
  }
  function stop(){
    active.current?.abort();
    active.current=null;
    setPending(false);
  }
  async function practice(position:"top"|"end"){
    if(onPractice){onPractice();return;}
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setError(undefined);
    try {
      let ready=guide;
      if(!ready){
        setPending(true);
        const memory=memoryContext(base.topicId,plan.question);
        const reply=await request({action:"prepare",stage:"guide",planId:plan.id,source:"model",...(memory&&{memory})},
          controller.signal,{timeoutMs:130_000});
        controller.signal.throwIfAborted();
        ready=reply.kind==="prepared" && reply.stage==="guide" && reply.planId===plan.id ? readGuide(reply.guide) : undefined;
        if(!ready)throw new Error("练习内容不完整，请再试一次。");
        ready={...ready,entry:"try"};
        const store="steps" in plan ? savePreparedPlan : savePreparedConceptPlan;
        store(sessionId,{id:plan.id,guide:ready});
      }
      const progress=restoreProgress(ready,row.progress);
      const next=["read","intro","paused"].includes(progress.phase) ? moveGuide(ready,progress,"try") : progress;
      // The reference is already visible in this mode. Do not count a pass as unassisted.
      save(sessionId,{...next,read:true});
      scroll.current=window.scrollY;
      setPracticing(true);
    }catch(cause){
      if(!controller.signal.aborted)setError({position,message:cause instanceof Error ? cause.message : "暂时无法生成练习，请重试。"});
    }finally{
      if(active.current===controller){active.current=null;setPending(false);}
    }
  }
  function back(){
    setPracticing(false);
    requestAnimationFrame(()=>window.scrollTo({top:scroll.current,behavior:"instant"}));
  }

  const title=guide ? row.progress?.phase==="done" ? "查看练习小结" : "继续练习" : "生成练习";
  const reading=<LessonReading plan={concept ?? plan} embedded={!!concept} sessionId={sessionId} suspended={practicing} toolbar={<>
        <button className="wg-link" type="button" onClick={pending ? stop : ()=>void practice("top")} title={pending ? "停止生成" : title}>
          {pending ? <LoaderCircle size={16} className="wb-spin"/> : <ListChecks size={17}/>}{pending ? "取消生成" : "练习"}
        </button>
      </>} notice={error?.position==="top" && <p role="alert" className="cx-error">{error.message}</p>}>
        <div className="wg-actions wg-reading-end">
          <button type="button" className="wg-link" onClick={markRead} disabled={notes.read}><BookOpenCheck size={17}/>{notes.read?"读过了":"标记已读"}</button>
          {onRecall && <button type="button" className="wg-link" onClick={()=>{markRead();onRecall();}}><NotebookPen size={17}/>自己复述</button>}
          <button type="button" className="wb-quiet-button" onClick={pending ? stop : ()=>void practice("end")}>
            {pending ? <><LoaderCircle className="wb-spin" size={16}/>生成中，点击取消</> : <>{title}<ArrowRight size={16}/></>}
          </button>
        </div>
        {error?.position==="end" && <p role="alert" className="cx-error">{error.message}</p>}
      </LessonReading>;
  return <>
    <section className="wg-stage wb-wrap wl-lecture" data-phase="read" hidden={practicing}>
      {concept && concept.id!==plan.id ? <LessonAccess plan={concept}>{reading}</LessonAccess> : reading}
    </section>
    {practicing && guide && <div className="wl-practice">
      <div className="wg-bar"><button type="button" className="wb-study-back" onClick={back}><ArrowLeft size={16}/>返回讲解</button>
        <Link className="wb-study-back" href="/learn">返回提问</Link></div>
      <GuideWorkspace plan={plan} sessionId={sessionId} guide={guide} progress={restoreProgress(guide,row.progress)} onProgress={save}/>
    </div>}
  </>;
}
