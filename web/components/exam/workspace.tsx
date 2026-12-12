"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, ChevronDown, FileText, History, ListChecks } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AtlasDiagram } from "@/components/atlas/diagram";
import { buildExamPlan, examProfiles, reviewTopic, type ExamPlanItem } from "@/lib/exam/plan";
import { importExamPlan } from "@/lib/exam/plan-store";
import { defaultExamQuestionTypes, examQuestionTypes, type ExamQuestionType } from "@/lib/exam/question-types";
import { buildAtlas, placeAtlas } from "@/lib/knowledge-atlas/graph";
import { atlasSubjects, type AtlasNode } from "@/lib/knowledge-atlas/topics";
import { statusLabel, useLearningMemory } from "@/lib/learning-agent/memory";
import { record } from "@/lib/learning-agent/state";
import { createExamPaper, useExamPapers } from "@/lib/exam/paper-store";
import { PaperDetail, PaperStatus } from "./paper-detail";
import "../atlas/atlas.css";
import "../review/review.css";
import "./exam.css";

function reveal(id:string) {
  requestAnimationFrame(()=>{
    const section=document.getElementById(id);
    section?.focus({preventScroll:true});
    section?.scrollIntoView({block:"start"});
  });
}

type ExamView="scope"|"history"|{paperId:string;fromHistory:boolean};
const dateFormat=new Intl.DateTimeFormat("zh-CN",{month:"long",day:"numeric",hour:"2-digit",minute:"2-digit"});

export function ExamWorkspace() {
  const memory=useLearningMemory();
  const router=useRouter();
  const atlas=useMemo(()=>buildAtlas(memory),[memory]);
  const byId=useMemo(()=>new Map(memory.map(topic=>[topic.topicId,topic])),[memory]);
  const subjects=atlasSubjects(atlas.nodes);
  const [subject,setSubject]=useState("");
  const [checked,setChecked]=useState<ReadonlySet<string>>(new Set());
  const [questionTypes,setQuestionTypes]=useState<readonly ExamQuestionType[]>(defaultExamQuestionTypes);
  const [budget,setBudget]=useState("");
  const [plan,setPlan]=useState<{scope:string;items:ExamPlanItem[];budgetMinutes?:number} | null>(null);
  const [view,setView]=useState<ExamView>("scope");
  const papers=useExamPapers();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<{message:string;settings?:boolean} | null>(null);
  const request=useRef<AbortController|null>(null);
  const selected=atlas.nodes.filter(node=>checked.has(node.id));
  const scope=JSON.stringify(selected.map(node=>node.id));
  const activeSubject=subjects.find(name=>name===subject) ?? "";
  const {visible,graph}=useMemo(()=>{
    const matching=atlas.nodes.filter(node=>node.subject===subject);
    const visible=matching.length ? matching : atlas.nodes;
    const ids=new Set(visible.map(node=>node.id));
    const graph=placeAtlas({
      nodes:visible.map(node=>({...node,parentIds:node.parentIds.filter(id=>ids.has(id))})),
      edges:atlas.edges.filter(edge=>ids.has(edge.from) && ids.has(edge.to)),
    });
    return {visible,graph};
  },[atlas,subject]);
  const allVisible=visible.length>0 && visible.every(node=>checked.has(node.id));
  const planToShow=plan?.scope===scope ? plan : null;
  useEffect(()=>()=>request.current?.abort(),[]);

  function navigate(next:ExamView) {
    if (request.current) {
      request.current.abort();
      request.current=null;
      setBusy(false);
    }
    setView(next);
    requestAnimationFrame(()=>{
      window.scrollTo(0,0);
      document.querySelector<HTMLElement>(".ex-navigation button")?.focus({preventScroll:true});
    });
  }

  function setScope(nodes:readonly AtlasNode[], include:boolean) {
    if (request.current) {
      request.current.abort();
      request.current=null;
      setBusy(false);
    }
    setError(null);
    setChecked(previous=>{
      const next=new Set(previous);
      for (const node of nodes) {
        if (include) next.add(node.id); else next.delete(node.id);
      }
      return next;
    });
  }
  function toggle(id:string) {
    const node=visible.find(item=>item.id===id);
    if (node) setScope([node],!checked.has(id));
  }

  function makePlan() {
    if (!selected.length) return;
    setError(null);
    const budgetMinutes=budget ? Number(budget) : undefined;
    const items=buildExamPlan(selected.map(node=>reviewTopic(node,byId.get(node.id))),budgetMinutes);
    if (!items.length) return;
    setPlan({scope,items,budgetMinutes});
    reveal("exam-plan");
  }

  function sendPlan() {
    if (!planToShow) return;
    try {
      importExamPlan(planToShow.items.map(item=>item.topic.topicId));
      router.push("/review?mode=exam",{transitionTypes:["wb-back"]});
    } catch {
      setError({message:"浏览器暂时无法保存考前复习计划，请检查本机存储后重试。"});
      reveal("exam-actions");
    }
  }

  function changeQuestionType(type:ExamQuestionType,checked:boolean) {
    setError(null);
    setQuestionTypes(previous=>examQuestionTypes.filter(item=>item===type ? checked : previous.includes(item)));
  }

  async function makePaper() {
    if (!selected.length || !questionTypes.length || request.current) return;
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);
    setError(null);
    try {
      const profiles=examProfiles(selected,byId);
      const response=await fetch("/api/exam-paper",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({topics:profiles,questionTypes}),cache:"no-store",
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(95_000)]),
      });
      const data:unknown=await response.json().catch(()=>null);
      if (controller.signal.aborted) return;
      if (!response.ok || !record(data) || typeof data.markdown!=="string" || !data.markdown.trim()) {
        setError({message:record(data) && typeof data.message==="string" ? data.message : "没有收到完整的试卷，请重试。",settings:response.status===409});
        return;
      }
      const saved=createExamPaper(data.markdown,profiles.map(({id,title,subject,summary})=>({id,title,subject,summary})));
      navigate({paperId:saved.id,fromHistory:false});
    } catch (failure) {
      if (!controller.signal.aborted) setError({message:failure instanceof DOMException && failure.name==="TimeoutError"
        ? "模拟卷生成超时，请重试。" : failure instanceof Error && !(failure instanceof TypeError) ? failure.message : "暂时无法连接出卷服务，请稍后重试。"});
    } finally {
      if (request.current===controller) {
        request.current=null;
        setBusy(false);
      }
    }
  }

  if (typeof view==="object") {
    const paper=papers.find(item=>item.id===view.paperId);
    return <div className="rv-page ex-page wb-wrap">
      {paper ? <PaperDetail key={paper.id} paper={paper} backLabel={view.fromHistory?"返回往期考卷":"返回考试范围"}
        onBack={()=>navigate(view.fromHistory?"history":"scope")}/> : <div className="ex-navigation">
        <button className="rv-text" type="button" onClick={()=>navigate("history")}><ArrowLeft size={17}/>返回往期考卷</button>
        <p role="status">这张考卷暂时无法打开。</p>
      </div>}
    </div>;
  }

  if (view==="history") return <div className="rv-page ex-page wb-wrap">
    <div className="ex-navigation">
      <button type="button" className="rv-text" onClick={()=>navigate("scope")}><ArrowLeft size={17} aria-hidden="true"/>返回考试范围</button>
    </div>
    <header className="rv-title"><h1>往期考卷</h1></header>
    {papers.length ? <ul className="ex-history" aria-label="往期考卷">
      {papers.map(paper=><li key={paper.id}>
        <button type="button" className="ex-history-row" onClick={()=>navigate({paperId:paper.id,fromHistory:true})}>
          <strong>{paper.title}</strong><PaperStatus paper={paper}/>
          <time dateTime={new Date(paper.createdAt).toISOString()}>{dateFormat.format(paper.createdAt)}</time>
          <ArrowRight size={17} aria-hidden="true"/>
        </button>
      </li>)}
    </ul> : <p className="ex-model-note">从考试范围生成的模拟卷会保存在这里。</p>}
  </div>;

  return <div className="rv-page ex-page wb-wrap">
    <header className="rv-title"><h1>考试</h1><p>圈出考试范围，安排考前复习或生成一份模拟卷。</p></header>
    <div className="ex-navigation ex-history-entry">
      <button className="ex-secondary" type="button" onClick={()=>navigate("history")}><History size={17} aria-hidden="true"/>往期考卷</button>
    </div>
    {!atlas.nodes.length ? <section className="rv-empty">
      <h2>还没有可选的考试范围</h2><p>学过的知识点会出现在考试范围里。</p>
      <Link className="rv-primary" href="/learn">开始学习 <ArrowRight size={16} aria-hidden="true"/></Link>
    </section> : <section className="ka-page ex-scope" aria-labelledby="exam-scope-title">
      <h2 id="exam-scope-title">选择考试范围</h2>
      <div className="ex-scope-tools">
        <div className="ka-toolbar ka-subjects" role="group" aria-label="按学科查看考试范围">
          <button type="button" className="ka-filter" aria-pressed={!activeSubject} onClick={()=>setSubject("")}>全部学科</button>
          {subjects.map(name=><button key={name} type="button" className="ka-filter" aria-pressed={activeSubject===name} onClick={()=>setSubject(name)}>{name}</button>)}
        </div>
        <button type="button" className="ex-bulk" onClick={()=>setScope(visible,!allVisible)}>
          {allVisible?"取消全选":"全选"}{activeSubject || "全部知识点"}
        </button>
      </div>
      <div className="ka-board ex-board">
        <AtlasDiagram graph={graph} checkedIds={checked} onToggle={toggle}/>
        <aside className="ka-details ex-actions" id="exam-actions" tabIndex={-1} aria-label="考试操作">
          <div className="ex-selection">
            <p className="ex-count" aria-live="polite"><strong>{selected.length}</strong> 个知识点已选</p>
            <button type="button" className="ex-clear" disabled={!selected.length} onClick={()=>setScope(selected,false)}>清空选择</button>
          </div>
          <p className="ex-scope-caption">{selected.length ? atlasSubjects(selected).join("、") : "点击图谱节点可勾选或取消。"}</p>
          <div className="ex-action-buttons">
            <form className="ex-plan-actions" onSubmit={event=>{event.preventDefault();makePlan();}}>
              <button type="submit" className="rv-primary" disabled={!selected.length}>
                <ListChecks size={17} aria-hidden="true"/>生成复习计划
              </button>
              <details className="rv-rules ex-plan-disclosure">
                <summary>指定复习时间 <ChevronDown size={14} aria-hidden="true"/></summary>
                <label className="ex-plan-budget">预计复习时间（分钟）
                  <input type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} inputMode="numeric"
                    value={budget} placeholder="留空则全部复习" onChange={event=>{setBudget(event.target.value);setPlan(null);}}
                    onInvalid={event=>{
                      const disclosure=event.currentTarget.closest("details");
                      if (disclosure) disclosure.open=true;
                    }}/>
                </label>
              </details>
            </form>
            <button type="button" className="ex-secondary" disabled={!selected.length || !questionTypes.length || busy} onClick={makePaper}>
              <FileText size={17} aria-hidden="true"/>{busy?"正在生成模拟卷…":"生成考前模拟卷"}
            </button>
          </div>
          <fieldset className="ex-question-types" disabled={busy}>
            <legend>个性化试卷</legend>
            <div className="ex-question-options">{examQuestionTypes.map(type=><label key={type}>
              <input type="checkbox" checked={questionTypes.includes(type)} onChange={event=>changeQuestionType(type,event.target.checked)}/>
              {type}
            </label>)}</div>
            {!questionTypes.length && <p className="ex-model-note" role="status">请至少勾选一种题型。</p>}
          </fieldset>
          <p className="ex-model-note">出卷时，所选知识点的学习情况会发送给已连接的模型。</p>
          {busy && <p className="ex-progress" role="status">正在依据考试范围和记忆情况出题。</p>}
          {error && <p className="rv-error" role="alert">{error.message}{error.settings && <> <Link href="/settings">前往设置</Link></>}</p>}
        </aside>
      </div>
    </section>}
    {planToShow && <section className="ex-result" id="exam-plan" tabIndex={-1} aria-labelledby="exam-plan-title">
      <h2 id="exam-plan-title">考前复习计划</h2>
      <p>{planToShow.budgetMinutes===undefined ? "按错因、复习时机和记忆保留率排序。"
        : `预计 ${planToShow.items.reduce((total,item)=>total+item.minutes,0)} 分钟，覆盖 ${planToShow.items.length} / ${selected.length} 个知识点。`}</p>
      <ol className="ex-queue" aria-label="考前复习清单">{planToShow.items.map(({topic,reason,minutes})=><li key={topic.topicId}>
        <div><strong className="rv-topic-name">{topic.title}</strong>
          <span>{planToShow.budgetMinutes!==undefined && `约 ${minutes} 分钟 · `}{reason}</span></div>
        <span className="rv-state" data-status={topic.status}>{statusLabel[topic.status]}</span>
      </li>)}</ol>
      <button type="button" className="rv-primary" onClick={sendPlan}>导入复习 <ArrowRight size={16} aria-hidden="true"/></button>
    </section>}
  </div>;
}
