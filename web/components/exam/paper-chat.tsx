"use client";

import { StreamingText } from "@/components/why/streaming";
import { Square, ArrowUp, CornerDownRight, MessageCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { MathPreview } from "@/components/writing/math-preview";
import { MarkdownView } from "@/components/markdown";
import type { ExamPaper } from "@/lib/exam/paper";
import { examError, readMarkdown, requestExamWork } from "./request";

type Turn={role:"user"|"assistant";content:string};
type Thread={draft:string;history:Turn[]};

const emptyThread:Thread={draft:"",history:[]};
const starterQuestions=[
  "这道题的已知条件和要求分别是什么？",
  "能给我一个解题起点吗？",
  "这道题有哪些容易出错的地方？",
];

export function PaperChat({paper,questionId,variant,onQuestion}:{
  paper:ExamPaper;questionId:string;variant?:string;onQuestion:(id:string)=>void;
}) {
  const titleId=useId();
  const [threads,setThreads]=useState<Record<string,Thread>>({});
  const question=paper.questions.find(item=>item.id===questionId) ?? paper.questions[0];
  const thread=JSON.stringify([question.id,variant]);
  const current=threads[thread] ?? emptyThread;
  return <section className="ex-chat" aria-labelledby={titleId}>
    <header className="ex-chat-head">
      <h2 id={titleId}><MessageCircle size={20} aria-hidden="true"/>试题追问</h2>
      <label className="ex-chat-question">题目
        <select aria-label="选择追问题目" value={question.id} onChange={event=>onQuestion(event.target.value)}>
          {paper.questions.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
    </header>
    {variant && <p className="ex-chat-context">正在追问这道题的变式</p>}
    <QuestionThread key={thread} paper={paper} question={question} variant={variant} current={current}
      onChange={next=>setThreads(previous=>({...previous,[thread]:next}))}/>
  </section>;
}

function QuestionThread({paper,question,variant,current,onChange}:{
  paper:ExamPaper;question:ExamPaper["questions"][number];variant?:string;current:Thread;onChange:(next:Thread)=>void;
}) {
  const {draft,history}=current;
  const [error,setError]=useState("");
  const [partial,setPartial]=useState("");
  const follow=useRef(true);
  const [busy,setBusy]=useState(false);
  const input=useRef<HTMLTextAreaElement>(null);
  const last=useRef<HTMLDivElement>(null);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if(!busy)follow.current=true;
    if(follow.current && last.current)last.current.scrollTop=last.current.scrollHeight;
  },[history,busy,partial]);

  async function ask() {
    const message=draft.trim();
    if (!message || request.current) return;
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);setPartial("");follow.current=true;
    setError("");
    try {
      const feedback=variant
        ? paper.repairs[question.id]?.attempts.findLast(attempt=>attempt.variant===variant)?.grade.feedback
        : paper.submission?.grades.find(grade=>grade.questionId===question.id)?.feedback;
      const result=await requestExamWork({action:"ask",questions:[question],topics:paper.topics,variant,feedback,message,
        history:history.slice(-6)},AbortSignal.any([controller.signal,AbortSignal.timeout(78_000)]),draft=>{
          if(!controller.signal.aborted)setPartial(draft.body);
        });
      if (controller.signal.aborted) return;
      onChange({draft:"",history:[...history,{role:"user",content:message},{role:"assistant",content:readMarkdown(result.markdown)}]});
    } catch (failure) {
      if (!controller.signal.aborted) setError(examError(failure));
    } finally {
      if (request.current===controller) {request.current=null;setBusy(false);setPartial("");}
    }
  }

  return <>
    {!busy && !history.length && <div className="ex-chat-suggestions">
      <p>可以这样问</p>
      {starterQuestions.map(text=><button key={text} type="button" disabled={busy} onClick={()=>{
        onChange({...current,draft:text});
        input.current?.focus({preventScroll:true});
      }}><CornerDownRight size={14} aria-hidden="true"/>{text}</button>)}
    </div>}
    <div className="ex-chat-thread" role="log" aria-label="追问记录" ref={last} onScroll={event=>{
      const area=event.currentTarget;
      follow.current=area.scrollHeight-area.scrollTop-area.clientHeight<10;
    }}>
      {history.map((turn,index)=><div className="ex-chat-turn" data-role={turn.role} key={index}>
        <span>{turn.role==="user"?"你":"AI 助教"}</span>
        <MarkdownView source={turn.content}/>
      </div>)}
      {busy && <>
        <div className="ex-chat-turn" data-role="user"><span>你</span><MarkdownView source={draft}/></div>
        {partial ? <div className="ex-chat-turn" data-role="assistant" aria-live="off">
          <span>AI 助教</span><StreamingText source={partial}/>
        </div> : <p className="ex-chat-context" role="status">正在回答…</p>}
      </>}
    </div>
    <form className="ex-chat-form" onSubmit={event=>{event.preventDefault();void ask();}}>
      <MathPreview value={draft}/>
      {error && <p className="rv-error" role="alert">{error}</p>}
      <div className="ex-chat-compose">
        <textarea ref={input} value={draft} maxLength={2000} rows={2} aria-label="关于本题的问题"
          placeholder="哪里还没想明白？" onChange={event=>onChange({...current,draft:event.target.value})} readOnly={busy}
          onKeyDown={event=>{
            if (event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229) {
              event.preventDefault();
              void ask();
            }
          }}/>
        {busy ? <button key="stop" className="rv-primary" type="button" aria-label="停止生成" onClick={event=>{
          event.preventDefault();request.current?.abort();
        }}><Square size={13} fill="currentColor" aria-hidden/></button> :
        <button key="send" className="rv-primary" type="submit" disabled={!draft.trim()} aria-label="发送问题">
          <ArrowUp size={18} aria-hidden="true"/>
        </button>}
      </div>
    </form>
  </>;
}
