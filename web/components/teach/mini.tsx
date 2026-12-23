"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BookmarkPlus, Check, Lightbulb, LoaderCircle, LocateFixed, MessageCircle, Plus, Speech, X } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { InlineMath } from "@/components/inline-math";
import { locate, TalkPad } from "./pad";
import { post } from "@/components/why/lesson-request";
import type { AtlasTopic } from "@/lib/knowledge-atlas/topics";
import { recordLearningBatch } from "@/lib/learning-agent/memory";
import { pausePoint } from "@/lib/whyboard/pause";
import { newScript, readListening, saveScript, scripts, scriptTitle, type Prompt, type Script } from "./store";
import "./mini.css";

type Props={initialId?:string;initialTopic:string;configured:boolean;provider:string;topic?:AtlasTopic};
const reason={gap:"补一步推理",condition:"核对条件",bridge:"顺着往下想",method:"提炼共同方法"};

export function TeachMini({initialId,initialTopic,configured,provider,topic}:Props){
  const [all,setAll]=useState(scripts);
  const [doc,setDoc]=useState<Script>(()=>all.find(item=>item.id===initialId) ?? (initialTopic.trim() ?
    all.find(item=>item.title===initialTopic.trim().slice(0,180)) : all[0]) ??
    newScript(initialTopic,topic?.id,topic?.subject));
  const [error,setError]=useState("");
  const [status,setStatus]=useState("");
  const [saved,setSaved]=useState(true);
  const [busy,setBusy]=useState(false);
  const [auto,setAuto]=useState(false);
  const [hint,setHint]=useState(false);
  const [checked,setChecked]=useState("");
  const active=useRef<AbortController|null>(null);
  const timer=useRef<number|undefined>(undefined);
  const heard=useRef(doc.text);
  const editor=useRef<HTMLTextAreaElement>(null);
  const open=doc.prompts.find(p=>p.state==="open");
  const past=doc.prompts.filter(p=>p.state!=="open");
  const canListen=!busy && configured && !!doc.text.trim() && doc.text!==checked;
  useEffect(()=>()=>{
    clearTimeout(timer.current);
    active.current?.abort();
  },[]);

  function stop(){
    clearTimeout(timer.current);
    active.current?.abort();
    active.current=null;
    setBusy(false);
    setStatus("");
    setError("");
  }
  function commit(next:Script){
    const updated={...next,updated:Date.now()};
    setDoc(updated);
    setSaved(saveScript(updated));
    setAll(prev=>[updated,...prev.filter(item=>item.id!==updated.id)]);
  }
  function load(next:Script){
    stop();setChecked("");setHint(false);setAuto(false);setSaved(true);
    heard.current=next.text;
    setDoc(next);
  }
  function edit(text:string,composing?:boolean){
    stop();
    const next={...doc,text};
    if(text!==doc.text)commit(next);
    const recent=auto && configured && !composing && text!==checked && pausePoint(heard.current,text,!!open);
    if(recent){
      timer.current=window.setTimeout(()=>void listen(next,recent),7000);
    }
  }
  function changePrompt(item:Prompt,update:Partial<Prompt>){
    stop();setHint(false);
    if(update.state==="open")setChecked("");
    commit({...doc,prompts:doc.prompts.map(p=>p.id===item.id ? {...p,...update} :
      update.state==="open" && p.state==="open" ? {...p,state:"later"} : p)});
  }
  async function listen(current:Script,recent?:string){
    if(active.current || !configured || !current.text.trim() || checked===current.text)return;
    clearTimeout(timer.current);
    const controller=new AbortController();
    active.current=controller;
    setError("");setStatus("");setBusy(true);
    const {text,prompts}=current;
    const focus=prompts.find(p=>p.state==="open");
    try{
      const result=await post({source:"model",action:"listen",topic:scriptTitle(current),text,recent,
        previous:prompts.slice(0,8).map(p=>p.question),
        ...(focus && {focus:{question:focus.question,quote:focus.quote}})},controller.signal,42_000);
      if(controller.signal.aborted || active.current!==controller)return;
      const response=readListening(result,text);
      setChecked(text);
      heard.current=text;
      if(response.kind==="challenge"){
        const next:Prompt={...response,id:crypto.randomUUID(),state:"open"};
        setHint(false);
        commit({...current,prompts:[next,...prompts.map(p=>p===focus ? {...p,state:"later" as const} : p)]});
      }else if(response.kind==="resolved" && focus){
        setHint(false);
        commit({...current,prompts:prompts.map(p=>p===focus ? {...p,state:"resolved",answer:response.quote,summary:response.summary} : p)});
        setStatus(response.summary);
      }else if(!recent)setStatus(focus ? "暂时没有新的追问。" : "暂时没有需要追问的地方。");
    }catch(cause){
      if(!controller.signal.aborted)setError(cause instanceof Error && cause.name!=="TypeError" ? cause.message : "暂时没有收到反馈，讲稿已保留。");
    }finally{
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }
  function collect(item:Prompt){
    if(!item.summary || !item.answer)return;
    const base={topicId:doc.topicId??"teach-"+doc.id,source:"model" as const,title:scriptTitle(doc),subject:doc.subject};
    recordLearningBatch([
      {...base,id:"teach-read:"+item.id,kind:"learned",assessment:"recall",assisted:true,detail:"在讲稿里补充了对追问的解释。"},
      {...base,id:"teach:"+item.id,kind:"question",detail:item.question,evidence:item.quote,
        reviewPrompt:item.question,reviewAnswer:item.answer+"\n\n"+item.summary},
    ]);
    changePrompt(item,{review:true});
  }
  const at=open ? doc.text.lastIndexOf(open.quote) : -1;
  const hasOther=all.some(item=>item.id!==doc.id);
  function manual(){
    if(busy)stop();
    else if(canListen)void listen(doc);
  }
  return <div className="wt-mini">
    <div className="wt-sheet">
      {doc.title && <div className="wt-topic"><InlineMath text={doc.title}/></div>}
      <TalkPad key={doc.id} field={editor} value={doc.text} edit={edit} listen={()=>{if(canListen)void listen(doc);}}/>
      <div className="wt-actions">
        <label title="写完一段并停笔 7 秒后自动听讲，可能产生模型费用">
          <input type="checkbox" checked={auto} disabled={!configured} onChange={event=>{
            stop();heard.current=doc.text;setAuto(event.target.checked);
          }}/>停笔时追问
        </label>
        <button type="button" className="wb-button" onMouseDown={event=>event.preventDefault()} onClick={manual}
          disabled={!busy && !canListen} title={busy?"停止":checked===doc.text && checked?"写下新的内容后可以再听":"⌘ / Ctrl + Enter"}>
          {busy ? <><LoaderCircle size={16} className="wb-spin"/>停止</> : <><Speech size={17}/>请 AI 听听</>}
        </button>
      </div>
    </div>
    <div className="wt-listener" aria-live="polite" aria-atomic="true">
      {open && <aside className="wt-question" aria-label="AI 追问" key={open.id}>
        <div className="wt-row">
          <span><MessageCircle size={16}/>{reason[open.reason]}</span>
          <button type="button" className="wt-text wt-close" aria-label="收起追问" title="收进回看追问"
            onMouseDown={event=>event.preventDefault()} onClick={()=>changePrompt(open,{state:"later"})}><X size={17}/></button>
        </div>
        <MarkdownView source={open.question} className="wt-important"/>
        {hint && <MarkdownView source={open.hint} className="wt-hint"/>}
        <div className="wt-row wt-question-tools">
          {at>=0 ? <button type="button" className="wt-text" onClick={()=>locate(editor.current,at,at+open.quote.length)}><LocateFixed size={15}/>定位原句</button>
            : <details><summary>查看原句</summary><MarkdownView source={open.quote}/></details>}
          <button className="wt-text" type="button" aria-expanded={hint} onMouseDown={event=>event.preventDefault()}
            onClick={()=>setHint(!hint)}><Lightbulb size={15}/>{hint?"收起提示":"给个提示"}</button>
        </div>
      </aside>}
      {status && <div role="status" className="wt-feedback"><MarkdownView source={status}/></div>}
      {error && <p className="wt-error" role="alert">{error}</p>}
    </div>
    {!saved && <p className="wt-error" role="alert">浏览器存储不可用，请在离开前复制讲稿。</p>}
    <div className="wt-foot">
      <div className="wt-documents">
        {hasOther && <select aria-label="切换讲稿" value={doc.id}
          onChange={e=>{const item=all.find(item=>item.id===e.target.value);if(item)load(item);}}>
          {!all.some(item=>item.id===doc.id) && <option value={doc.id}>当前讲稿</option>}
          {all.map(item=><option key={item.id} value={item.id}>{scriptTitle(item)}</option>)}
        </select>}
        {(doc.text.trim() || doc.title) && <button className="wt-text" type="button" onClick={()=>load(newScript())}><Plus size={14}/>新讲稿</button>}
      </div>
      {past.length>0 && <details className="wt-log"><summary>回看追问 · {past.length}</summary>
        {past.map(item=><section key={item.id}>
          <span>{reason[item.reason]}</span>
          <MarkdownView source={item.question}/>
          <blockquote><MarkdownView source={item.answer ?? item.quote}/></blockquote>
          {item.summary && <MarkdownView source={item.summary} className="wt-hint"/>}
          {item.state==="later" && <button type="button" className="wt-text" onClick={()=>changePrompt(item,{state:"open"})}>放回旁边</button>}
          {item.state==="resolved" && <button type="button" className="wt-text" disabled={item.review} onClick={()=>collect(item)}>
            {item.review?<><Check size={15}/>已加入复习</>:<><BookmarkPlus size={15}/>加入复习</>}
          </button>}
        </section>)}
      </details>}
    </div>
    <p className="wb-composer-note">{configured ?
      auto ? "停笔 7 秒后，会把讲稿和最近的追问发给 "+provider+"，可能产生费用。"
        : "讲稿保存在本机。点击后才发给 "+provider+"，AI 只在关键处追问。"
      : <>可以先写讲稿。<Link href="/settings">连接模型</Link> 后即可请 AI 追问。</>}</p>
  </div>;
}
