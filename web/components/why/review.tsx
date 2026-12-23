"use client";

import { InlineMath } from "@/components/inline-math";
import Link from "next/link";
import { ArrowRight, ChevronDown, History } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { MarkdownView } from "@/components/markdown";
import { ReviewExercise } from "@/components/review/exercise";
import { getAtlasTopic, getTopic } from "@/lib/knowledge-atlas/topics";
import { memoryIsTemporary, statusLabel, useLearningMemory, type TopicMemory } from "@/lib/learning-agent/memory";
import { reviewThreshold } from "@/lib/learning-agent/forgetting";
import { reviewTopic } from "@/lib/exam/plan";
import { cancelExamPlan, useImportedExamPlan } from "@/lib/exam/plan-store";
import { TopicMemoryPanel } from "./topic-memory";
import { dateText, useHydrated } from "./library";
import "../review/review.css";

function ReviewHistory({topic}:{topic:TopicMemory}) {
  const reviews=topic.events.filter(e=>e.kind==="review-pass"||e.kind==="review-retry"||e.kind==="review-self-complete").reverse();
  if(!reviews.length) return null;
  return <details className="rv-history"><summary><History size={16} aria-hidden="true"/>历次复习 <span>{reviews.length}</span><ChevronDown size={16} aria-hidden="true"/></summary>
    <ol>{reviews.map(e=><li key={JSON.stringify([e.topicId,e.id])}><div><strong>{e.kind==="review-self-complete" ? "自行完成复习" : e.kind==="review-pass" ? (e.assisted ? "看过答案后答对" : "独立通过") : "待巩固"}</strong><time dateTime={new Date(e.at).toISOString()}>{dateText(e.at,true)}</time></div>
      {e.reviewPrompt && <MarkdownView source={e.reviewPrompt}/>} {e.evidence && <blockquote><MarkdownView source={e.evidence}/></blockquote>}{e.detail && <p><InlineMath text={e.detail}/></p>}</li>)}</ol>
  </details>;
}
export function Review({topicId,initialExam=false}:{topicId?:string;initialExam?:boolean}) {
  const ready=useHydrated();
  const memory=useLearningMemory();
  const importedIds=useImportedExamPlan();
  const router=useRouter();
  const [wantExam,setExam]=useState(initialExam);
  const [planError,setPlanError]=useState("");
  const showModes=importedIds.length>0;
  const exam=showModes && wantExam;
  const [dailySelection,setDailySelection]=useState("");
  const [examSelection,setExamSelection]=useState("");
  const initial=topicId ? getAtlasTopic(topicId,memory) : undefined;
  const initialMemory=initial && !memory.some(topic=>topic.topicId===initial.id) ? reviewTopic(initial) : undefined;
  const dailyQueue=initialMemory ? [initialMemory,...memory] : memory;
  const byId=new Map(memory.map(topic=>[topic.topicId,topic]));
  const examQueue=new Map<string,TopicMemory>();
  if (exam) for (const id of importedIds) {
    const topic=getAtlasTopic(id,memory);
    if (topic && !examQueue.has(topic.id)) examQueue.set(topic.id,reviewTopic(topic,byId.get(topic.id)));
  }
  const queue=exam ? [...examQueue.values()] : dailyQueue;
  const pendingId=exam ? examSelection : dailySelection || initial?.id;
  const target=queue.find(topic=>topic.topicId===pendingId) ?? (exam || !topicId || initial || dailySelection ? queue[0] : undefined);
  const next=exam ? queue[queue.findIndex(topic=>topic.topicId===target?.topicId)+1] : queue.find(topic=>topic.topicId!==target?.topicId);
  function choose(id:string) { if (exam) setExamSelection(id); else setDailySelection(id); }
  const unknown=!exam && !!topicId && !initial && !target;
  function cancelPlan() {
    try {
      cancelExamPlan();
      setExam(false);
      setExamSelection("");
      setPlanError("");
      if (initialExam) router.replace("/review");
    } catch { setPlanError("浏览器暂时无法移除考前复习计划，请重试。"); }
  }
  return <div className="rv-page wb-wrap"><header className="rv-title"><h1>复习</h1><p>从上次的错处或疑问开始，回答一个具体问题。</p></header>
    {!ready ? <p role="status" className="rv-loading">正在读取学习记录…</p> : <>
      {memoryIsTemporary() && <p role="status" className="rv-error">本机存储暂时不可用。请在关闭页面前保留本次复习结果。</p>}
      {unknown && <div className="rv-empty" role="status"><h2>没有找到这个知识点</h2><p>选择清单里的主题，或返回学习页重新打开。</p><Link className="rv-primary" href="/learn">返回学习 <ArrowRight size={16}/></Link></div>}
      {queue.length || showModes ? <div className="rv-columns"><aside className="rv-queue" aria-label="复习清单">
        {showModes && <div className="rv-mode rv-queue-mode" role="group" aria-label="复习清单类型">
          <button type="button" aria-pressed={!exam} onClick={()=>setExam(false)}>每日复习</button>
          <button type="button" aria-pressed={exam} onClick={()=>setExam(true)}>考前复习</button>
        </div>}
        <div className="rv-queue-title"><h2>复习清单</h2>
          {showModes && <button type="button" className="rv-text rv-cancel-plan" onClick={cancelPlan}>取消考前复习计划</button>}
        </div>
        {planError && <p className="rv-error" role="alert">{planError}</p>}
        <ul>{queue.map(item=><li key={item.topicId}><button type="button" onClick={()=>choose(item.topicId)} aria-pressed={target?.topicId===item.topicId}>
        <span className="rv-topic-name"><InlineMath text={item.title}/></span><span className="rv-state" data-status={item.status}>{statusLabel[item.status]}</span>
      </button></li>)}</ul><details className="rv-rules"><summary>复习怎么算 <ChevronDown size={14} aria-hidden="true"/></summary>
        <p>预计记忆随时间衰减，降到 {Math.round(reviewThreshold*100)}% 时建议复习。独立答对、借助提示和答错会改变各知识点的估计。</p></details></aside>
        {target && <div className="rv-main"><ReviewExercise key={target.topicId} topic={target} exam={exam} onChoose={()=>choose(target.topicId)} onNext={()=>next && choose(next.topicId)} hasNext={!!next}/><TopicMemoryPanel key={"memory:" + target.topicId} topic={target}/><ReviewHistory topic={target}/>
          <div className="rv-related"><Link href={`/learn?topic=${encodeURIComponent(getTopic(target.topicId)?.id ?? target.topicId)}`}>学习这个知识点 <ArrowRight size={15}/></Link></div></div>}
        {!target && showModes && <section className="rv-empty"><h2>{exam?"还没有考前复习计划":"还没有每日复习内容"}</h2>
          <p>{exam?"在考试页选好范围，生成计划后即可导入。":"完成一次学习后，知识点会出现在每日复习清单里。"}</p>
          <Link className="rv-primary" href={exam?"/exam":"/learn"}>{exam?"前往考试":"前往学习"} <ArrowRight size={16}/></Link></section>}
      </div> : !unknown && <section className="rv-empty"><h2>还没有待复习的知识点</h2><p>开始学习后，你读过的内容和回答过的问题会出现在这里。</p><Link href="/learn" className="rv-primary">学点什么 <ArrowRight size={16}/></Link></section>}
    </>}
  </div>;
}
