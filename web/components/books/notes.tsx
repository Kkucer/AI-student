"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Clock3, ListTree, Search } from "lucide-react";
import { useLearningMemory } from "@/lib/learning-agent/memory";
import { useAtlasAdjustments } from "@/lib/knowledge-atlas/adjustment-store";
import { InlineMath } from "@/components/inline-math";
import { NoteReader } from "./note-editor";
import { noteHref, type Source } from "./store";
import { bySubject } from "./order";
import { useNotes } from "./use-notes";

const preference="whyboard:note-order:v1";
function ReadingLinks({label,items}:{label:string;items:Source[]}){
  if(!items.length)return null;
  return <div className="bn-related"><span>{label}</span>{items.map(row=><Link key={row.id} href={noteHref(row.id)}>
    <InlineMath text={row.title}/></Link>)}</div>;
}

function NoteIndex({rows,missing}:{rows:Source[];missing:boolean}){
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState("");
  const [grouped,setGrouped]=useState(()=>{try{return localStorage.getItem(preference)==="subject";}catch{return false;}});
  const memory=useLearningMemory();
  const {settings}=useAtlasAdjustments();
  const groups=useMemo(()=>grouped?bySubject(rows,memory,settings):[{subject:"",items:rows.map(row=>({row,depth:Infinity,parents:"",before:[],after:[]}))}],[grouped,rows,memory,settings]);
  const selected=groups.some(g=>g.subject===filter)?filter:"";
  const search=query.trim().toLowerCase();
  const matches=groups.filter(g=>!selected || g.subject===selected).map(({subject,items})=>({subject,items:items.filter(({row})=>(subject+row.subject+row.title).toLowerCase().includes(search))})).filter(g=>g.items.length);
  function sort(value:boolean){
    setGrouped(value);
    try{localStorage.setItem(preference,value?"subject":"recent");}catch{ /* Keep the selection for this view. */ }
  }
  return <section className="bk-editor bk-index" aria-label="全部笔记">
    {missing && <p role="status">找不到这份笔记，请从本机的笔记中选择。</p>}
    <div className="bk-bar">
      <div className="bn-sort" role="group" aria-label="笔记排序">
        <button className="bk-link" aria-pressed={!grouped} onClick={()=>sort(false)}><Clock3 size={15}/>最近更新</button>
        <button className="bk-link" aria-pressed={grouped} onClick={()=>sort(true)}><ListTree size={16}/>按学科学习</button>
        {grouped && groups.length>1 && <select aria-label="筛选学科" value={selected} onChange={e=>setFilter(e.target.value)}>
          <option value="">全部学科</option>{groups.map(g=><option key={g.subject} value={g.subject}>{g.subject}</option>)}
        </select>}
      </div>
      <label className="bk-search"><Search size={16}/><input type="search" aria-label="搜索笔记" placeholder={`搜索 ${rows.length} 篇笔记`} value={query} onChange={e=>setQuery(e.target.value)}/></label>
    </div>
    {!matches.length && <p role="status">{rows.length ? "没有匹配的笔记" : <>学习一个主题或导入资料后，笔记会自动出现在这里。<Link className="bk-link" href="/learn">开始学习<ArrowRight size={15}/></Link></>}</p>}
    {matches.map(({subject,items})=><div key={subject} className="bn-group">
      {grouped && <h2>{subject}<small>{items.length} 篇</small></h2>}
      {items.map(({row,parents,before,after},i)=><div key={row.id} className={grouped?"bn-reading":undefined}>
        <Link className="bk-note-row" href={noteHref(row.id)}>
        <span>{grouped?String(i+1).padStart(2,"0"):row.subject}</span>
        <strong><InlineMath text={row.title}/></strong>
        {!!row.updated && <time>{new Date(row.updated).toLocaleDateString("zh-CN")}</time>}
        <ArrowRight size={16}/>
        </Link>
        {grouped && <>
          <ReadingLinks label="先读" items={before}/>
          {!before.length && parents && <div className="bn-related"><span>需要了解</span>{parents}</div>}
          <ReadingLinks label="接着读" items={after}/>
        </>}
      </div>)}
    </div>)}
  </section>;
}

export function Notes({id}:{id?:string}){
  const {rows,byId,personal,originals}=useNotes();
  const source=id ? byId.get(id) : undefined;
  return <>
    {id && <div className="bk-bar bk-control">
      <Link className="bk-link" href="/library"><ArrowLeft size={16}/>全部笔记</Link>
    </div>}
    {source ? <NoteReader source={source} original={originals.get(source.id)} personal={personal.get(source.id)}>
      {(source.href || source.topicId || source.sections.some(section=>section.id.startsWith("clip:"))) && <div className="bk-row bk-control">
        {source.href && <Link className="bk-link" href={source.href}>继续学习<ArrowRight size={15}/></Link>}
        {!source.href && source.topicId && <Link className="bk-link" href={`/learn?topic=${encodeURIComponent(source.topicId)}`}>学习这个知识点<ArrowRight size={15}/></Link>}
        {!source.href && !source.topicId && source.sections.some(section=>section.id.startsWith("clip:")) &&
          <Link className="bk-link" href={`/learn?topic=${encodeURIComponent(source.id.slice(5))}`}>学习这个知识点<ArrowRight size={15}/></Link>}
        {source.topicId && !source.topicId.startsWith("pending-") && <Link className="bk-link" href={`/map?view=review&topic=${encodeURIComponent(source.topicId)}`}>复习这个知识点<ArrowRight size={15}/></Link>}
      </div>}
    </NoteReader> : <NoteIndex rows={rows} missing={!!id}/>}
  </>;
}
