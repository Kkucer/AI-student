"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookPlus, Check, LoaderCircle, Undo2 } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { useLessonRequest } from "@/components/why/lesson-request";
import { included, isAddition, withAdditions, type Revision } from "@/lib/whyboard/lecture";
import type { ConceptPlan } from "@/lib/whyboard/types";
import { updateNotebook, type Notebook } from "./store";

type Plan=Pick<ConceptPlan,"id"|"source"|"sections">;

export function useRevisions(sessionId:string,plan:Plan,notes:Notebook,view:"concept"|"derivation"){
  const request=useLessonRequest();
  const active=useRef<AbortController|null>(null);
  const [pending,setPending]=useState("");
  const [notice,setNotice]=useState<{id:string;text:string}>();
  const [original,setOriginal]=useState(false);
  useEffect(()=>()=>active.current?.abort(),[]);
  const display=useMemo(()=>({...plan,sections:original ? plan.sections : withAdditions(plan.sections,notes.revisions)}),
    [plan,notes.revisions,original]);

  function toggle(revision:Revision){
    updateNotebook(sessionId,state=>({...state,revisions:state.revisions.map(item=>item.messageId===revision.messageId ?
      {...item,changes:[...item.changes,Date.now()]} : item)}),true);
    setOriginal(false);
  }
  async function integrate(index:number){
    const reply=notes.messages[index];
    const user=notes.messages[index-1];
    if(active.current || !reply || reply.role!=="assistant" || user?.role!=="user")return;
    const id=reply.id;
    const controller=new AbortController();
    active.current=controller;
    setPending(id);
    setNotice(undefined);
    try{
      const data=await request({action:"integrate",source:"model",view,planId:plan.id,
        question:user.content,answer:reply.content,quote:user.passage?.quote},controller.signal);
      controller.signal.throwIfAborted();
      if(data.kind!=="integrated")throw new Error("未收到对应的讲义补充。");
      if(data.addition===null){
        setNotice({id,text:"没有需要补充的内容，已保留原文。"});
        return;
      }
      const addition=data.addition;
      if(!isAddition(addition))throw new Error("补充内容不完整，讲义未改动。");
      const next:Revision={...addition,messageId:id,changes:[Date.now()]};
      updateNotebook(sessionId,state=>state.revisions.some(item=>item.messageId===id) ? state :
        {...state,revisions:[...state.revisions,next]},true);
      setOriginal(false);
    }catch(cause){
      if(!controller.signal.aborted)setNotice({id,text:cause instanceof Error && cause.name!=="TypeError" ? cause.message : "未能整理，原回答已保留。"});
    }finally{
      if(active.current===controller){active.current=null;setPending("");}
    }
  }
  function answerAction(index:number){
    if(plan.source!=="model" || notes.messages[index-1]?.role!=="user")return null;
    const {id}=notes.messages[index];
    const revision=notes.revisions.find(r=>r.messageId===id);
    return <div className="cx-integrate">
      {revision ? <button type="button" className="cx-quiet" onClick={()=>toggle(revision)}>
        {included(revision) ? <><Check size={13}/>已融入讲义 · 撤销</> : <><Undo2 size={13}/>恢复到讲义</>}
      </button> : <button type="button" className="cx-quiet" disabled={!!pending} onClick={()=>void integrate(index)}
        title="请 AI 将这次问答补到讲义对应位置，可撤销">
        {pending===id ? <><LoaderCircle className="cx-spin" size={13}/>正在整理…</> : <><BookPlus size={13}/>融入讲义</>}
      </button>}
      {notice?.id===id && <span role="status">{notice.text}</span>}
    </div>;
  }
  const revisions=notes.revisions.filter(item=>plan.sections.some(section=>section.id===item.sectionId));
  const history=revisions.length>0 && <details className="cx-revisions">
    <summary>修改记录 · {revisions.length}</summary>
    <button type="button" className="cx-quiet" aria-pressed={original} onClick={()=>setOriginal(!original)}>
      {original?"回到当前讲义":"查看原文"}
    </button>
    {revisions.toReversed().map(item=>{
      const question=notes.messages[notes.messages.findIndex(message=>message.id===item.messageId)-1];
      return <div key={item.messageId} className="cx-revision">
        <div>{plan.sections.find(section=>section.id===item.sectionId)?.title} · 第 {item.paragraph} 段后</div>
        {question && <MarkdownView className="cx-revision-question" source={question.content}/>}
        <MarkdownView source={item.body}/>
        <details><summary>原段摘录与操作记录</summary>
          <p>{item.excerpt}</p>
          {item.changes.map((time,i)=><div key={i}>{new Date(time).toLocaleString("zh-CN")} · {i===0?"融入":i%2===1?"撤销":"恢复"}</div>)}
        </details>
        <button className="cx-quiet" type="button" onClick={()=>toggle(item)}>{included(item)?"撤销这次补充":"恢复这次补充"}</button>
      </div>;
    })}
  </details>;
  return {display,history,answerAction};
}
