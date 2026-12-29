"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ArrowRight, BookOpenText, Search } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { NoteBody } from "./reader";
import { noteHref } from "./store";
import { useNotes } from "./use-notes";
import { NoteQuestions } from "../reading-review";

export function Notes({id}:{id?:string}){
  const {rows,byId}=useNotes();
  const [query,setQuery]=useState("");
  const source=id ? byId.get(id) : undefined;
  const matches=rows.filter(row=>(row.subject+row.title).toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {id && <div className="bk-bar bk-control">
      <Link className="bk-link" href="/library"><ArrowLeft size={16}/>全部笔记</Link>
      <Link className="bk-link" href="/library?view=books"><BookOpenText size={16}/>个人教材</Link>
    </div>}
    {source ? <article className="bk-document bk-single">
      <h1><InlineMath text={source.title}/></h1>
      <NoteBody source={source} includeWork/>
      <NoteQuestions note={source}/>
      <div className="bk-row bk-control">
        {source.href && <Link className="bk-link" href={source.href}>继续学习<ArrowRight size={15}/></Link>}
        {!source.href && source.topicId && <Link className="bk-link" href={`/learn?topic=${encodeURIComponent(source.topicId)}`}>学习这个知识点<ArrowRight size={15}/></Link>}
        {!source.href && !source.topicId && source.sections.some(section=>section.id.startsWith("clip:")) &&
          <Link className="bk-link" href={`/learn?topic=${encodeURIComponent(source.id.slice(5))}`}>学习这个知识点<ArrowRight size={15}/></Link>}
        {source.topicId && !source.topicId.startsWith("pending-") && <Link className="bk-link" href={`/map?view=review&topic=${encodeURIComponent(source.topicId)}`}>复习这个知识点<ArrowRight size={15}/></Link>}
      </div>
    </article> : <section className="bk-editor bk-index" aria-label="主题笔记">
      {id && <p role="status">找不到这份笔记，请从本机的笔记中选择。</p>}
      <div className="bk-bar">
        <h2>全部笔记 <small>{rows.length}</small></h2>
        <label className="bk-search"><Search size={16}/><input type="search" aria-label="搜索笔记" placeholder="按学科或主题查找" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      </div>
      {!matches.length && <p role="status">{rows.length ? "没有匹配的笔记" : <>学习一个主题或导入资料后，笔记会自动出现在这里。<Link className="bk-link" href="/learn">开始学习<ArrowRight size={15}/></Link></>}</p>}
      {matches.map(item=><Link className="bk-note-row" key={item.id} href={noteHref(item.id)}>
        <span>{item.subject}</span><strong><InlineMath text={item.title}/></strong><ArrowRight size={16}/>
      </Link>)}
    </section>}
  </>;
}
