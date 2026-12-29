"use client";

import { useState } from "react";
import { useCompanion, readingModel, reflect, setDaily, type Clip } from "@/lib/companion";
import { MarkdownView } from "./markdown";
import type { Source } from "./books/store";
import "./reading-review.css";

export function NoteQuestions({note}:{note:Source}){
  const {clips,daily}=useCompanion();
  const [error,setError]=useState("");
  const items=note.sections.filter(s=>s.id.startsWith("clip:")).map(s=>clips[s.id.slice(5)]).filter(c=>c?.kind==="question");
  if(!items.length)return null;
  return <section className="reading-review bk-control" aria-label="伴读问题复习选择">
    <h3>加入每日复习</h3>
    {items.map(item=><label key={item.id}><input type="checkbox" checked={!!daily[item.id]} onChange={e=>{
      try{setDaily([item.id],e.target.checked?{id:note.topicId??note.id.slice(5),title:note.title}:undefined);setError("");}
      catch{setError("无法保存复习选择，请检查本机存储空间。");}
    }}/>{item.text}</label>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Recall({clip,onNext}:{clip:Clip;onNext:()=>void}){
  const {reflections}=useCompanion();
  const saved=reflections[clip.id];
  const [answer,setAnswer]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [show,setShow]=useState(false);
  const answers=[["我的解答",clip.answer],["AI 补充",clip.ai],["复习时的解答",saved?.answer],["AI 解释",saved?.ai]].filter(a=>a[1]);
  async function explain(){
    setBusy(true);setNotice("");
    try{
      const reply=await readingModel({mode:"explain",question:clip.text,quote:clip.quote});
      reflect(clip.id,{ai:reply.message});setShow(true);
    }catch(error){setNotice(error instanceof Error?error.message:"请检查连接后再试。");}
    finally{setBusy(false);}
  }
  function store(remove=false){
    try{
      if(remove)setDaily([clip.id]);
      else{reflect(clip.id,{answer});setNotice("已保存解答");setShow(true);}
    }catch{setNotice("无法保存，请检查本机存储空间。");}
  }
  return <>
    <MarkdownView source={clip.text}/>
    <p className="reading-citation">{clip.source} {clip.loc} {clip.link && /^https?:\/\//i.test(clip.link) && <a target="_blank" rel="noreferrer" href={clip.link}>查看原文</a>}</p>
    {clip.quote && <blockquote>{clip.quote}</blockquote>}
    <textarea aria-label="复习解答" placeholder="先回想，也可以写下自己的解答" rows={3} maxLength={12000} value={answer} onChange={e=>setAnswer(e.target.value)}/>
    <div className="reading-actions">
      <button disabled={!answer.trim()} onClick={()=>store()}>保存解答</button>
      {!!answers.length && <button aria-expanded={show} onClick={()=>setShow(!show)}>{show?"收起答案":"展开已有答案"}</button>}
      {!saved?.ai && <button disabled={busy} onClick={explain}>{busy?"正在解释…":"请 AI 解释"}</button>}
      <button onClick={onNext}>跳过</button>
      <button onClick={()=>store(true)}>从每日复习移除</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {show && answers.map(([label,text])=><div key={label}><h4>{label}</h4><MarkdownView source={text!}/></div>)}
  </>;
}

export function ReadingReview({items}:{items:Clip[]}){
  const [skipped,setSkipped]=useState<string[]>([]);
  const index=items.findIndex(item=>!skipped.includes(item.id));
  return <section className="reading-review" aria-label="伴读问题">
    <h3>伴读问题 {index>=0 && `${index+1} / ${items.length}`}</h3>
    {index<0 ? <button onClick={()=>setSkipped([])}>重新查看</button> : <>
      <Recall key={items[index].id} clip={items[index]} onNext={()=>setSkipped([...skipped,items[index].id])}/>
      {items.length>1 && <button onClick={()=>setSkipped([...skipped,items[index].id])}>下一条</button>}
    </>}
  </section>;
}
