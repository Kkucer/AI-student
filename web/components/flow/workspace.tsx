"use client";

import { InlineMath } from "@/components/inline-math";
import { StudySheet } from "@/components/why/study-sheet";
import { LessonAccess, useLessonRequest } from "@/components/why/lesson-request";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleCheck, LoaderCircle, RotateCcw, Route } from "lucide-react";
import { ConceptWorkspace } from "@/components/concept/workspace";
import { StudyDiscussion } from "@/components/concept/discussion";
import { isConceptPlan, saveConceptFlow, saveConceptProgress, savePreparedConceptPlan, type ConceptSession } from "@/components/concept/store";
import { DerivationWorkspace } from "@/components/derivation/workspace";
import { isPlan } from "@/components/derivation/state";
import { GuideWorkspace } from "@/components/guide/workspace";
import { Lecture } from "@/components/guide/lecture";
import { MarkdownView } from "@/components/markdown";
import { saveDeskFlow, saveGuideProgress, savePreparedPlan, type SavedSession } from "@/components/why/library";
import { memoryContext, recordLearningBatch } from "@/lib/learning-agent/memory";
import { destinations, pageNames, type FlowChange, type FlowSession, type PageKind } from "@/lib/whyboard/flow";
import { letters, readGuide } from "@/lib/whyboard/guide";
import { nodeProgress, readNodes, type NodeLesson, type NodeProgress } from "@/lib/whyboard/nodes";
import { lessonBase, moveGuide, restoreProgress } from "@/lib/whyboard/progress";
import { FlowEditor, PageIcon, PageLinks } from "./modes";

type Row = SavedSession | ConceptSession;
type Props = {row:Row;flow:FlowSession};
function saveFlow(row:Row, change:FlowChange) {
  if ("completed" in row) saveDeskFlow(row.sessionId,change);
  else saveConceptFlow(row.sessionId,change);
}

export function FlowWorkspace({row,flow}:Props) {
  const router=useRouter();
  const {plan,sessionId}=row;
  const {current,pages}=flow;
  const targets=destinations(pages,current);
  const guided=flow.automatic;
  const index=pages.findIndex(page=>page.kind===current);
  const [editing,setEditing]=useState(false);
  const [opened,setOpened]=useState<PageKind[]>([current]);
  const guide=readGuide(plan.guide);
  const nodes=readNodes(flow.nodes);
  const extra=flow.supplement?.question===plan.question && flow.supplement.source==="model" ? flow.supplement : undefined;
  const proof="steps" in plan ? plan : isPlan(extra) ? extra : undefined;
  const notes="steps" in plan ? isConceptPlan(plan.concept) ? plan.concept : isConceptPlan(extra) ? extra : undefined : plan;
  const reading=current==="concept" || current==="recall";
  const stage=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    window.scrollTo({top:0,behavior:"instant"});
    stage.current?.focus({preventScroll:true});
  },[current]);
  function apply(nextPages:FlowSession["pages"],kind:PageKind,name?:string) {
    if (!nextPages.some(page=>page.kind===kind)) return;
    setOpened(previous=>nextPages.map(page=>page.kind).filter(item=>previous.includes(item) || item===kind));
    const leftReading=current!==kind && (current==="concept" && !!notes || current==="nodes" && !!nodes);
    saveFlow(row,{...(nextPages!==pages && {pages:nextPages}),...(name && {name}),current:kind,read:flow.read || leftReading});
  }
  function visit(kind:PageKind) {
    if (targets.includes(kind)) apply(pages,kind);
  }
  function activity() {
    const exit=()=>router.push("/learn");
    if (current==="derivation") {
      if (!proof) return null;
      const desk=<DerivationWorkspace embedded plan={{...proof,atlas:plan.atlas,subject:plan.subject}} sessionId={sessionId} onExit={exit}/>;
      return proof===extra ? <LessonAccess plan={proof}>{desk}</LessonAccess> : desk;
    }
    if (reading) {
      if (!notes) return null;
      const concept={...notes,atlas:plan.atlas,subject:plan.subject};
      if(current==="concept") return <Lecture row={row} concept={concept} onPractice={targets.includes("quiz") ? ()=>visit("quiz") : undefined}/>;
      const notebook=<ConceptWorkspace row={{sessionId,plan:concept,updated:row.updated}} embedded onExit={exit}/>;
      return notes===extra ? <LessonAccess plan={notes}>{notebook}</LessonAccess> : notebook;
    }
    if (current==="quiz") {
      if (!guide) return null;
      guide.entry="try";
      const restored=restoreProgress(guide,row.progress);
      const progress=restored.phase==="intro" || restored.phase==="read" ? moveGuide(guide,restored,"try") : restored;
      return <GuideWorkspace plan={plan} sessionId={sessionId} guide={guide} progress={flow.read ? {...progress,read:true} : progress}
        onProgress={"completed" in row ? saveGuideProgress : saveConceptProgress}/>;
    }
    if (current==="nodes") {
      return nodes && <KeyNodes row={row} flow={flow} lesson={nodes}/>;
    }
    return <p className="wb-wait" role="alert">这份记录缺少当前页面的内容，请重新提交问题。</p>;
  }
  return <div className="wf-session" data-page={current} ref={stage} tabIndex={-1}>
    <div className="wf-bar wb-wrap">
      <Link className="wb-study-back" href="/learn"><ArrowLeft size={16} aria-hidden="true"/>返回学习</Link>
      <div className="wf-current" aria-current="step">
        {!Object.values(pageNames).includes(flow.name) && <span>{flow.name}{guided && ` · ${index+1}/${pages.length}`}</span>}
        <strong><PageIcon kind={current}/>{pageNames[current]}</strong>
      </div>
      {guided ? index>0 && <button type="button" className="wf-adjust" onClick={()=>apply(pages,pages[index-1].kind)}><ArrowLeft size={16}/>上一步</button> : <button type="button" className="wf-adjust" onClick={()=>setEditing(true)} aria-label="调整本次流程" title="调整本次流程">
        <Route size={17} aria-hidden="true"/><span>调整流程</span>
      </button>}
      <nav aria-label="本页导航" className="wf-nav">
        {targets.length ? <PageLinks pages={pages} current={current} onVisit={visit}/> :
          <Link href="/learn">结束学习<Check size={16} aria-hidden="true"/></Link>}
      </nav>
    </div>
    {editing && <FlowEditor session={{flow,apply}} close={()=>setEditing(false)}/>}
    {/* Keep an in-flight preparation alive across branches. Returning to the page reuses it. */}
    {!proof && (current==="derivation" || opened.includes("derivation")) && <PrepareActivity row={row} stage="derivation" visible={current==="derivation"}/>}
    {!notes && (reading || opened.includes("concept") || opened.includes("recall")) && <PrepareActivity row={row} stage="concept" visible={reading}/>}
    {!guide && (current==="quiz" || opened.includes("quiz")) && <PrepareActivity row={row} stage="guide" visible={current==="quiz"}/>}
    {!nodes && (current==="nodes" || opened.includes("nodes")) && <PrepareActivity row={row} stage="nodes" visible={current==="nodes"}/>}
    {activity()}
  </div>;
}

// Do not reveal the solution while preparing a recall task. Fetch only pages the learner opens.
type Activity="guide"|"nodes"|"derivation"|"concept";
const preparing:Record<Activity,string>={
  guide:"正在准备小题…",nodes:"正在整理推理中的关键选择…",derivation:"正在准备演算纸…",concept:"正在为这道题补充概念讲解…",
};
function PrepareActivity({row,stage,visible}:{row:Row;stage:Activity;visible:boolean}) {
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  const request=useLessonRequest();
  const {id,title}=row.plan;
  const prepare=useEffectEvent(async (controller:AbortController)=>{
    const {plan,sessionId}=row;
    const topic=plan.atlas?.topicId.startsWith("pending-") ? plan.atlas.mergedIds[0] : plan.atlas?.topicId;
    const memory=memoryContext(topic,plan.question);
    try {
      const data=await request({action:"prepare",stage,source:"model",planId:id,memory},
        controller.signal,{background:retry===0 || !visible,timeoutMs:115_000});
      if (controller.signal.aborted) return;
      if (data?.kind!=="prepared" || data.stage!==stage || data.planId!==id) throw new Error("未收到本次学习的内容，请重试。");
      if (stage==="concept" || stage==="derivation") {
        const supplement=data.supplement;
        if (!((stage==="concept" && isConceptPlan(supplement)) ||
              (stage==="derivation" && isPlan(supplement))) ||
            supplement.question!==plan.question || supplement.source!=="model") throw new Error("新增内容与本课不符，请重试。");
        saveFlow(row,{supplement});
      } else if (stage==="nodes") {
        const nodes=readNodes(data.lesson);
        if (!nodes) throw new Error("关键节点讲解不完整，请重试。");
        saveFlow(row,{nodes,nodeProgress:undefined});
      } else {
        const guide=readGuide(data.guide);
        if (!guide) throw new Error("题目没有通过核对，请重试。");
        guide.entry="try";
        if ("steps" in plan) savePreparedPlan(sessionId,{id,guide});
        else savePreparedConceptPlan(sessionId,{id,guide});
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error && err.name==="Error" ? err.message : "暂时无法连接学习服务，请检查服务后重试。");
    }
  });
  useEffect(()=>{
    const controller=new AbortController();
    void Promise.resolve().then(()=>{if (!controller.signal.aborted) void prepare(controller);});
    return ()=>controller.abort();
  },[stage,id,retry]);
  if (!visible) return null;
  return <section className="wg-stage wb-wrap"><StudyDiscussion plan={row.plan} sessionId={row.sessionId}
    work={{page:stage==="guide" ? "quiz" : stage,focus:preparing[stage]}}>{trigger=><StudySheet title={title} actions={trigger}>
    <div className="wb-study-content wf-preparing" role={error?"alert":"status"}>{error ?
      <>{error}<button type="button" className="wb-inline-action" onClick={()=>{setError("");setRetry(n=>n+1);}}>重试</button></> :
      <><LoaderCircle size={17} className="wb-spin" aria-hidden="true"/>{preparing[stage]} </>}</div>
  </StudySheet>}</StudyDiscussion></section>;
}

function KeyNodes({row,flow,lesson}:Props & {lesson:NodeLesson}) {
  const {nodes}=lesson;
  const {index,answers}=nodeProgress(lesson,flow.nodeProgress);
  const node=nodes[index];
  const attempts=answers[index];
  const last=attempts.at(-1);
  const solved=nodes.map((item,i)=>answers[i].some(choice=>letters[choice]===item.correct));
  const complete=solved.every(Boolean);
  const next=solved.findIndex((done,i)=>!done && i>index);
  const nextIndex=next===-1 ? solved.indexOf(false) : next;
  const {plan,sessionId}=row;
  const heading=useRef<HTMLHeadingElement>(null);
  const feedback=useRef<HTMLDivElement>(null);
  function update(progress:NodeProgress) { saveFlow(row,{nodeProgress:progress}); }
  function open(i:number) {
    update({index:i,answers});
    requestAnimationFrame(()=>{
      heading.current?.focus({preventScroll:true});
      heading.current?.scrollIntoView({block:"nearest"});
    });
  }
  function choose(option:number) {
    if (solved[index] || attempts.includes(option)) return;
    const passed=letters[option]===node.correct;
    const branch=node.choices[option];
    const correct=node.choices[letters.indexOf(node.correct)];
    const base=lessonBase(plan,sessionId);
    const id=`node:${sessionId}:${index}:${option}`;
    const finished=passed && solved.every((done,i)=>done || i===index);
    recordLearningBatch([{
      ...base,id,attemptId:id,kind:passed?"step-pass":"mistake",stepId:"node-"+index,stepTitle:node.title,stepNumber:index+1,
      detail:branch.reason,evidence:branch.label,assisted:true,reviewPrompt:node.lead+"\n\n"+node.prompt,
      reviewAnswer:correct.label+"\n\n"+correct.reason,
    },...(finished ? [{...base,kind:"learned" as const,id:"nodes:"+sessionId,assisted:true,detail:"完成了全部关键节点的选择与讲解。"}] : [])]);
    update({index,answers:answers.map((items,i)=>i===index ? [...items,option] : items)});
    requestAnimationFrame(()=>{
      const element=feedback.current;
      if (!element) return;
      if (passed) element.focus({preventScroll:true});
      if (element.getBoundingClientRect().bottom>window.innerHeight-16) element.scrollIntoView({block:"nearest"});
    });
  }
  const context=[node.title,node.lead,node.prompt,...node.choices.map((option,i)=>letters[i]+". "+option.label),
    ...attempts.map(i=>"我选了 "+letters[i]+"。"+node.choices[i].reason)].join("\n");
  return <section className="wg-stage wf-nodes wb-wrap">
    <StudyDiscussion plan={plan} sessionId={sessionId} work={{page:"nodes",focus:context}}>
    {trigger=><StudySheet className="wf-node-sheet" title={plan.title} actions={trigger}>
    <div className="wf-node-layout wb-study-content">
      <nav className="wf-outline" aria-label="选择讲解节点">
        {nodes.map((item,i)=><button type="button" key={i} aria-current={i===index?"step":undefined}
          aria-label={`节点 ${i+1}，${item.title}${solved[i]?"，已完成":""}`} onClick={()=>open(i)}>
          <span data-done={solved[i]}>{solved[i]?<Check size={15}/>:i+1}</span><strong><InlineMath text={item.title}/></strong>
        </button>)}
      </nav>
      <section className="wf-branch">
        <h2 ref={heading} tabIndex={-1}><InlineMath text={node.title}/></h2>
        <MarkdownView source={node.lead} className="wf-lead"/>
        <MarkdownView source={node.prompt} className="wg-prompt"/>
        <div className="wg-choices" role="group" aria-label="选择推理方向">
          {node.choices.map((choice,i)=><button type="button" key={i} disabled={solved[index] || attempts.includes(i)}
            data-result={attempts.includes(i) ? letters[i]===node.correct?"right":"wrong" : undefined} onClick={()=>choose(i)}>
            <span className="wg-letter">{letters[i]}</span><MarkdownView source={choice.label}/>
          </button>)}
        </div>
        {last!==undefined && <div ref={feedback} tabIndex={-1} role="status" className="wf-why wb-study-feedback" data-passed={solved[index]}>
          <strong>{solved[index]?<CircleCheck size={18}/>:<RotateCcw size={16}/>}{solved[index]?"这条思路成立":"再想想这个条件"}</strong>
          <MarkdownView source={node.choices[last].reason}/>
          {attempts.length>1 && <details><summary>回看其他选择的解释</summary>
            {attempts.slice(0,-1).map(i=><div key={i}><span>{letters[i]}</span><MarkdownView source={node.choices[i].reason}/></div>)}
          </details>}
        </div>}
        {complete ? <p className="wf-node-done"><Check size={18}/>已走完全部关键节点，可点选节点回看。</p> :
          solved[index] && <button type="button" className="wb-button" onClick={()=>open(nextIndex)}>下一节点<ArrowRight size={16}/></button>}
      </section>
    </div>
    </StudySheet>}
    </StudyDiscussion>
  </section>;
}
