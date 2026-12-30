"use client";

import { InlineMath } from "@/components/inline-math";
import Link from "next/link";
import { ArrowRight, ChevronDown, History } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MarkdownView } from "@/components/markdown";
import { ReviewExercise } from "@/components/review/exercise";
import { ReadingReview } from "@/components/reading-review";
import { useCompanion } from "@/lib/companion";
import { ConceptReview } from "@/components/review/concepts";
import { AtlasHeader, AtlasLoading } from "@/components/atlas/header";
import { FocusMap, MapLegend } from "@/components/atlas/focus-map";
import { useAtlasExplorer } from "@/components/atlas/use-explorer";
import { getAtlasTopic, getTopic } from "@/lib/knowledge-atlas/topics";
import { memoryIsTemporary, statusLabel, type TopicMemory } from "@/lib/learning-agent/memory";
import { reviewThreshold } from "@/lib/learning-agent/forgetting";
import { readerOnly } from "@/lib/learning-agent/state";
import { reviewTopic } from "@/lib/exam/plan";
import { cancelExamPlan, useImportedExamPlan } from "@/lib/exam/plan-store";
import { TopicMemoryPanel } from "./topic-memory";
import { dateText } from "./library";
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
  const {ready,memory,atlas,byId:nodes}=useAtlasExplorer({initialTopic:topicId});
  const [activity,setActivity]=useState<"问答练习"|"抽概念"|"看概念">("问答练习");
  const [collapsed,setCollapsed]=useState("");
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
  const dailyQueue=memory.filter(row=>!readerOnly(row) || row.topicId===initial?.id || row.topicId===dailySelection);
  if(initialMemory)dailyQueue.unshift(initialMemory);
  const readerParents=new Set(memory.filter(readerOnly).flatMap(row=>row.parentIds));
  for(const row of dailyQueue)for(const id of row.parentIds)readerParents.delete(id);
  const {daily,clips}=useCompanion();
  const byId=new Map(memory.map(topic=>[topic.topicId,topic]));
  for(const node of atlas.nodes){
    if(!byId.has(node.id) && node.id!==initialMemory?.topicId && (!readerParents.has(node.id) || node.id===dailySelection))dailyQueue.push(reviewTopic(node));
  }
  const readingOnly=new Set<string>();
  const readingByTopic=new Map<string,string[]>();
  for(const [key,topic] of Object.entries(daily)){
    if(clips[key]?.kind!=="question")continue;
    const id=memory.find(t=>t.aliasIds?.includes(topic.id))?.topicId??topic.id;
    if(!dailyQueue.some(t=>t.topicId===id)){
      readingOnly.add(id);
      dailyQueue.push(reviewTopic({id,title:topic.title,summary:"",question:"",subject:"其他",source:"model",mode:"concept",parentIds:[],relatedIds:[]}));
    }
    readingByTopic.set(id,[...readingByTopic.get(id)??[],key]);
  }
  const examQueue=new Map<string,TopicMemory>();
  if (exam) for (const id of importedIds) {
    const topic=getAtlasTopic(id,memory);
    if (topic && nodes.has(topic.id) && !examQueue.has(topic.id)) examQueue.set(topic.id,reviewTopic(topic,byId.get(topic.id)));
  }
  const queue=exam ? [...examQueue.values()] : dailyQueue;
  const pendingId=exam ? examSelection : dailySelection || initial?.id || (topicId && readingByTopic.has(topicId)?topicId:undefined);
  const target=queue.find(topic=>topic.topicId===pendingId) ?? (exam || !topicId || initial || dailySelection ? queue[0] : undefined);
  const next=exam ? queue[queue.findIndex(topic=>topic.topicId===target?.topicId)+1] : queue.find(topic=>topic.topicId!==target?.topicId);
  const node=target && nodes.get(target.topicId);
  const questions=target && !exam ? (readingByTopic.get(target.topicId)??[]).map(id=>clips[id]):[];
  const list=useRef<HTMLUListElement>(null);
  const selectedIndex=target ? queue.indexOf(target) : -1;
  useEffect(()=>{
    const container=list.current;
    const selected=container?.children[selectedIndex];
    if(!container || !selected)return;
    // A graph click or a random draw can select a topic outside the visible queue.
    const observer=new ResizeObserver(()=>{
      const frame=container.getBoundingClientRect(), item=selected.getBoundingClientRect();
      if(item.left<frame.left || item.right>frame.right)container.scrollLeft+=(item.left+item.right-frame.left-frame.right)/2;
      if(item.top<frame.top || item.bottom>frame.bottom)container.scrollTop+=(item.top+item.bottom-frame.top-frame.bottom)/2;
    });
    observer.observe(container);
    return ()=>observer.disconnect();
  },[ready,selectedIndex,target?.topicId]);
  function choose(id:string) {
    if(exam && examQueue.has(id))setExamSelection(id);
    else {setExam(false);setDailySelection(id);}
    setCollapsed("");
  }
  function shuffle(random:number){
    const others=queue.filter(item=>item.topicId!==target?.topicId);
    if(others.length)choose(others[Math.floor(random*others.length)].topicId);
  }
  const unknown=!exam && !!topicId && !initial && !target;
  function cancelPlan() {
    try {
      cancelExamPlan();
      setExam(false);
      setExamSelection("");
      setPlanError("");
      if (initialExam) router.replace("/map?view=review");
    } catch { setPlanError("浏览器暂时无法移除考前复习计划，请重试。"); }
  }
  return <div className="rv-page rv-atlas ka-page ka-library wb-wrap">
    <AtlasHeader view="review" topic={target?.topicId}>
      <div className="ka-tools rv-summary">{ready && `${exam ? "考前复习" : "每日复习"} · ${queue.length} 个知识点`}</div>
    </AtlasHeader>
    {!ready ? <AtlasLoading/> : <>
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
        <ul ref={list}>{queue.map(item=><li key={item.topicId}><button type="button" onClick={()=>choose(item.topicId)} aria-pressed={target?.topicId===item.topicId}>
        <span className="rv-topic-name"><InlineMath text={item.title}/>{!exam && readingByTopic.has(item.topicId) && <small> · 伴读 {readingByTopic.get(item.topicId)?.length}</small>}</span><span className="rv-state" data-status={item.status}>{statusLabel[item.status]}</span>
      </button></li>)}</ul><details className="rv-rules"><summary>复习怎么算 <ChevronDown size={14} aria-hidden="true"/></summary>
        <p>预计记忆随时间衰减，降到 {Math.round(reviewThreshold*100)}% 时建议复习。独立答对、借助提示和答错会改变各知识点的估计。</p></details></aside>
        {target && <div className="rv-main" key={`${exam}:${target.topicId}`}>
          <h2 id="rv-topic-title"><InlineMath text={target.title}/></h2>
          {!!questions.length && <ReadingReview items={questions}/>}
          {!readingOnly.has(target.topicId) && <>
          {node && <section className="rv-map" aria-label="知识点关系">
            <FocusMap topic={node} byId={nodes} retention={target.retention} showRelated={collapsed!==node.id}
              next={atlas.nodes.filter(item=>item.parentIds.includes(node.id)).map(item=>item.id)}
              onSelect={choose} onHub={()=>setCollapsed(collapsed===node.id ? "" : node.id)}/>
            <footer className="ka-map-footer"><MapLegend overview={false} related={collapsed!==node.id && !!node.relatedIds.length}/>
              <Link href={`/map?topic=${encodeURIComponent(node.id)}`}>在图谱中查看</Link></footer>
          </section>}
          <div id="ka-topic-details" className="rv-mode rv-activities" role="group" aria-label="复习方式">
            {(["问答练习","抽概念","看概念"] as const).map(name=><button type="button" key={name} aria-pressed={activity===name} onClick={()=>{choose(target.topicId);setActivity(name);}}>{name}</button>)}
          </div>
          <div hidden={activity!=="问答练习"}><ReviewExercise topic={target} exam={exam} onChoose={()=>choose(target.topicId)} onNext={()=>next && choose(next.topicId)} hasNext={!!next}/></div>
          {activity!=="问答练习" && <ConceptReview key={activity} topic={target} draw={activity==="抽概念"} shuffle={queue.length>1 ? shuffle : undefined}/>}
          <TopicMemoryPanel key={"memory:" + target.topicId} topic={target}/><ReviewHistory topic={target}/>
          <div className="rv-related"><Link href={`/learn?topic=${encodeURIComponent(getTopic(target.topicId)?.id ?? target.topicId)}`}>学习这个知识点 <ArrowRight size={15}/></Link></div></>}</div>}
        {!target && showModes && <section className="rv-empty"><h2>{exam?"还没有考前复习计划":"还没有每日复习内容"}</h2>
          <p>{exam?"在图谱的考试工具里选好范围，生成计划后即可导入。":"完成一次学习后，知识点会出现在每日复习清单里。"}</p>
          <Link className="rv-primary" href={exam?"/map?view=exam":"/learn"}>{exam?"前往考试":"前往学习"} <ArrowRight size={16}/></Link></section>}
      </div> : !unknown && <section className="ka-stage ka-empty"><History size={42} strokeWidth={1.3} aria-hidden="true"/><h2>还没有待复习的知识点</h2><p>开始学习后，你读过的内容和回答过的问题会出现在这里。</p><Link href="/learn" className="wb-quiet-button">学点什么 <ArrowRight size={16}/></Link></section>}
    </>}
  </div>;
}
