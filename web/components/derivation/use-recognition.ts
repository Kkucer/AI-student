"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useLessonRequest } from "@/components/why/lesson-request";
import { recordLearning, recordPrerequisiteMistakes, prerequisiteContext } from "@/lib/learning-agent/memory";
import { studyEvidence, type StudyMaterial } from "@/lib/whyboard/attachments";
import { resolveStudyMaterials } from "@/lib/whyboard/resolve-materials";
import { conclusionLimit, locateFindings, proofLimit } from "@/lib/whyboard/free-proof";
import { lessonBase } from "@/lib/whyboard/progress";
import type { ConceptPlan, Plan, ReviewStyle } from "@/lib/whyboard/types";
import { editPaper, hasLineBreak, type Paper } from "./paper";

type Task={text:string;review:boolean;materials:StudyMaterial[]};
type Running=Task & {controller:AbortController};
type Status="idle"|"waiting"|"reading"|"reviewing"|"empty";

function stillApplies(task:Task,text:string) {
  return task.text===text || (!task.review && task.text.endsWith("\n") && text.startsWith(task.text));
}

/** At most one in flight plus the latest line break. Typing never waits on the network. */
export function useRecognition(plan:Plan|ConceptPlan,sessionId:string,paper:Paper,setPaper:Dispatch<SetStateAction<Paper>>,
  materials:StudyMaterial[],importing:boolean,style?:ReviewStyle) {
  const send=useLessonRequest();
  const [status,setStatus]=useState<Status>("idle");
  const [error,setError]=useState("");
  const active=useRef<Running|null>(null);
  const queued=useRef<Task|null>(null);
  const timer=useRef<number|undefined>(undefined);
  const latest=useRef(paper.text);
  const base=lessonBase(plan,sessionId);
  const online=plan.source==="model";
  const hasContent=!!paper.text.trim() || materials.length>0;
  const canReview=online && hasContent && !importing && paper.text.length<=proofLimit;
  const reviewing=status==="reviewing";

  useEffect(()=>()=>{
    window.clearTimeout(timer.current);
    queued.current=null;
    active.current?.controller.abort();
    active.current=null;
  },[]);

  function cancel() {
    window.clearTimeout(timer.current);
    timer.current=undefined;
    queued.current=null;
    active.current?.controller.abort();
    active.current=null;
    setStatus("idle");
    setError("");
  }
  async function run(task:Task) {
    if (!stillApplies(task,latest.current)) return;
    if (active.current) {queued.current=task;return;}
    const controller=new AbortController();
    active.current={...task,controller};
    const {text,review}=task;
    setStatus(review?"reviewing":"reading");
    setError("");
    try {
      const materials=await resolveStudyMaterials(task.materials,controller.signal);
      const reply=await send({action:"recognize",planId:plan.id,source:"model",text:text.trim()?text:"",review,
        ...(materials.length && {materials}),...(review && {style,prerequisites:prerequisiteContext(base.topicId)})},
        controller.signal,{background:!review});
      if (controller.signal.aborted || !stillApplies(task,latest.current)) return;
      if (reply.kind!=="findings" || !Array.isArray(reply.conclusions) || !reply.conclusions.every(item=>typeof item==="string") ||
          typeof reply.complete!=="boolean" || (review && typeof reply.feedback!=="string")) {
        throw new Error("没有收到完整的识别结果，演算已保留。");
      }
      const conclusions=locateFindings(reply.conclusions,text,materials).map(item=>item.quote);
      const complete=reply.complete && !!conclusions.length && latest.current.trimEnd()===text.trimEnd();
      const feedback=review && typeof reply.feedback==="string" ? reply.feedback : undefined;
      setPaper(previous=>{
        if (!stillApplies(task,previous.text)) return previous;
        // Automatic responses can contain just the latest conclusion. Keep unchanged earlier excerpts.
        const candidates=review ? conclusions : [...new Set([...conclusions,...previous.conclusions])].slice(0,conclusionLimit);
        const quotes=locateFindings(candidates,previous.text,materials).map(item=>item.quote);
        return {...previous,conclusions:quotes,complete,feedback};
      });
      setStatus(conclusions.length || review ? "idle" : "empty");
      if (complete) {
        recordLearning({...base,id:"desk-complete:"+sessionId,kind:"learned",detail:"完成了「"+plan.title+"」的推导。",
          evidence:conclusions.join("\n"),reviewPrompt:plan.question,reviewAnswer:"steps" in plan ? plan.answer : plan.sections.map(section=>section.body).join("\n\n")});
      } else if (review && reply.hasMistake && feedback && studyEvidence(text,materials).trim()) {
        const attemptId=crypto.randomUUID();
        const evidence=studyEvidence(text,materials);
        recordLearning({...base,id:attemptId,attemptId,kind:"mistake",evidence,detail:feedback,
          reviewPrompt:plan.question,reviewAnswer:feedback});
        recordPrerequisiteMistakes(reply.prerequisiteMistakes,evidence,{...base,attemptId});
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setStatus("idle");
        setError(cause instanceof Error && cause.name!=="TypeError" ? cause.message : "暂时无法识别，演算已保留。");
      }
    } finally {
      if (active.current?.controller===controller) {
        active.current=null;
        if (queued.current && timer.current===undefined) {
          const next=queued.current;
          queued.current=null;
          void run(next);
        } else if (queued.current) setStatus("waiting");
      }
    }
  }
  function edit(text:string,caret:number,inputType?:string,composing=false) {
    const previous=latest.current;
    latest.current=text;
    setPaper(current=>editPaper(current,text,materials));
    if ((active.current && !stillApplies(active.current,text)) || (queued.current && !stillApplies(queued.current,text))) cancel();
    setError("");
    if (!active.current && !queued.current) setStatus("idle");
    if (!paper.auto || !online || composing || importing || !text.trim() || text.length>proofLimit ||
        !hasLineBreak(previous,text,caret,inputType)) return;
    window.clearTimeout(timer.current);
    const next={text,materials:materials.filter(item=>!item.ocrFile && !item.image),review:false};
    queued.current=next;
    if (!active.current) setStatus("waiting");
    timer.current=window.setTimeout(()=>{
      timer.current=undefined;
      if (active.current || queued.current!==next) return;
      queued.current=null;
      void run(next);
    },400);
  }
  function review() {
    if (!canReview || reviewing) return;
    cancel();
    void run({text:latest.current,materials,review:true});
  }
  function changeFiles(remaining:StudyMaterial[]) {
    cancel();
    setPaper(current=>({...current,complete:false,feedback:undefined,
      conclusions:locateFindings(current.conclusions,current.text,remaining).map(item=>item.quote)}));
  }
  function toggleAuto() {
    if (!reviewing) cancel();
    setPaper(current=>({...current,auto:!current.auto}));
  }
  return {status,error,reviewing,canReview,edit,review,toggleAuto,changeFiles,cancel};
}
