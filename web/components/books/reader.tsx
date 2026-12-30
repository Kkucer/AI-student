"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ArrowUp, ArrowUpRight } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import { chapterTitle, noteHref, noteId, type Book, type Source } from "./store";

export function NoteBody({source,includeWork}:{source:Source;includeWork:boolean}){
  return <>{source.sections.map(section=><div key={section.id}>
    {source.sections.length>1 && <h4><InlineMath text={section.title}/></h4>}
    <MarkdownView source={section.body}/>
    {section.sourceUrl && /^https?:\/\//i.test(section.sourceUrl) && <a className="bk-link bk-control" href={section.sourceUrl} target="_blank" rel="noreferrer">查看原文<ArrowUpRight size={15}/></a>}
  </div>)}
  {includeWork && !!source.work.length && <aside className="bk-notes">
    {source.work.map(section=><div key={section.id}>
      <h4>{section.title}</h4>
      <MarkdownView source={section.body}/>
    </div>)}
  </aside>}</>;
}

export function BookDocument({book,sources,preview=false}:{book:Book;sources:Map<string,Source>;preview?:boolean}){
  const populated=book.chapters.filter(chapter=>book.format || chapter.items.length);
  const divided=book.format!=="article";
  const documentRef=useRef<HTMLElement>(null);
  useEffect(()=>{
    const root=documentRef.current;
    if(!root)return;
    function fit(){
      // Reserve the right margin for the equation number on A4. Keep fractions
      // as selectable KaTeX text, including equations wider than the screen.
      for(const block of root!.querySelectorAll<HTMLElement>(".katex-display")){
        block.style.removeProperty("--bk-fit");
        const row=block.querySelector<HTMLElement>(".katex-html");
        if(!row)continue;
        const natural=[...row.children].reduce((sum,el)=>sum+el.getBoundingClientRect().width,0);
        const ratio=(11*96/72)/(parseFloat(getComputedStyle(block).fontSize)||16);
        if(natural*ratio>590)block.style.setProperty("--bk-fit",String(590/(natural*ratio)));
      }
    }
    void document.fonts.ready.then(fit);
    window.addEventListener("beforeprint",fit);
    return ()=>window.removeEventListener("beforeprint",fit);
  },[book,sources]);
  return <article className="bk-document" ref={documentRef}>
    <header id="bk-top">
      <span className="bk-kicker">{preview?"整理稿预览 · 尚未保存":"Whyboard · 个人教材"}</span>
      <h1><InlineMath text={book.title.trim()||"我的教材"}/></h1>
      {divided && <nav aria-label="教材目录" className="bk-toc">
        <h2>目录</h2>
        {populated.map((chapter,i)=><div key={chapter.id}>
          <a href={"#bk-"+i}>第 {i+1} 章　<InlineMath text={chapterTitle(chapter,sources)}/></a>
          {!book.format && chapter.items.map((id,j)=><a href={"#bk-"+i+"-"+j} key={id}>
            {i+1}.{j+1}　<InlineMath text={sources.get(id)?.title??"原讲义暂不可用"}/>
          </a>)}
        </div>)}
      </nav>}
    </header>
    {populated.map((chapter,i)=>book.format ? <section key={chapter.id} id={"bk-"+i} className={divided?"bk-chapter":"bk-article"}>
      {divided && <><span className="bk-kicker">第 {i+1} 章</span><h2><InlineMath text={chapter.title}/></h2></>}
      <MarkdownView source={chapter.body!}/>
      <div className="bk-sources bk-control">
        <span>来源</span>
        {chapter.items.map(id=>{
          const source=sources.get(id);
          if(!source)return <span key={id}>原笔记已移除</span>;
          if(preview)return <details key={id}><summary><InlineMath text={source.title}/></summary>
            <NoteBody source={source} includeWork={book.includeWork}/></details>;
          return <Link key={id} href={noteHref(id)}><InlineMath text={source.title}/><ArrowUpRight size={14}/></Link>;
        })}
        {chapter.pasted && <span>粘贴的笔记</span>}
      </div>
      {divided && <a href="#bk-top" className="bk-link bk-control"><ArrowUp size={15}/>回到目录</a>}
    </section> : <section key={chapter.id} id={"bk-"+i} className="bk-chapter">
      <span className="bk-kicker">第 {i+1} 章</span>
      <h2><InlineMath text={chapterTitle(chapter,sources)}/></h2>
      {chapter.outline && <MarkdownView className="bk-intro" source={chapter.outline.introduction}/>}
      {chapter.items.map((id,j)=>{
        const source=sources.get(id);
        const lead=chapter.outline?.order.find(row=>row.id===id)?.lead;
        return <section key={id} id={"bk-"+i+"-"+j} className="bk-lesson">
          <h3>{i+1}.{j+1}　<InlineMath text={source?.title??"原讲义暂不可用"}/></h3>
          {lead && <MarkdownView className="bk-lead" source={lead}/>}
          {source && <><NoteBody source={source} includeWork={book.includeWork}/>
            <Link href={noteHref(source.href && !source.topicId ? noteId(source.id) : source.id)} className="bk-link bk-control">单独阅读笔记<ArrowUpRight size={15}/></Link></>}
        </section>;
      })}
      {chapter.outline && <div className="bk-summary"><h3>本章小结</h3><MarkdownView source={chapter.outline.summary}/></div>}
      <a href="#bk-top" className="bk-link bk-control"><ArrowUp size={15}/>回到目录</a>
    </section>)}
  </article>;
}
