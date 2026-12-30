"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BookOpen, Check, FileDown, LoaderCircle, PencilLine, Plus, Search, Undo2, WandSparkles, X } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import { useNotes } from "./use-notes";
import { post } from "@/components/why/lesson-request";
import type { ChapterOutline } from "@/lib/whyboard/types";
import { applyOutline, originalOrder, blankBook, blankChapter, chapterInput, chapterTitle, isOutline, loadBooks, move, saveBook, type Book, type Chapter } from "./store";
import { BookDocument } from "./reader";
import { BookEditor, ComposeBook } from "./compose";

function Arrows({title,index,total,onMove}:{title:string;index:number;total:number;onMove:(dir:number)=>void}){
  return <div className="bk-arrows">
    <button type="button" aria-label={"上移"+title} disabled={!index} onClick={()=>onMove(-1)}><ArrowUp size={16}/></button>
    <button type="button" aria-label={"下移"+title} disabled={index===total-1} onClick={()=>onMove(1)}><ArrowDown size={16}/></button>
  </div>;
}

export function Books(){
  const [books,setBooks]=useState(loadBooks);
  const [book,setBook]=useState<Book>(()=>books[0]??blankBook());
  const [composing,setComposing]=useState(!books.length);
  const [selected,setSelected]=useState(0);
  const [search,setSearch]=useState("");
  const [reading,setReading]=useState(false);
  const [editing,setEditing]=useState(false);
  const [saved,setSaved]=useState(true);
  const [pending,setPending]=useState(false);
  const [proposal,setPreview]=useState<{outline:ChapterOutline;source:string}>();
  const [error,setError]=useState("");
  const request=useRef<AbortController|null>(null);
  const chapter=book.chapters[selected];
  const sources=useNotes();
  const available=sources.rows.filter(row=>(row.subject+row.title).toLowerCase().includes(search.trim().toLowerCase()));
  const populated=book.chapters.some(item=>item.items.length);
  const linked=chapter.items.flatMap(id=>{const source=sources.byId.get(id);return source ? [{...source,id}] : [];});
  const missing=linked.length!==chapter.items.length;
  const undo=originalOrder(chapter);
  const preview=proposal && !missing && proposal.source===JSON.stringify(chapterInput(linked,book.includeWork)) ? proposal.outline : undefined;

  useEffect(()=>()=>request.current?.abort(),[]);
  function cancel(){
    request.current?.abort();request.current=null;
    setError("");setPreview(undefined);setPending(false);
  }
  function open(next:Book){
    cancel();setBook(next);setSelected(0);setSearch("");setReading(false);setEditing(false);setSaved(true);
  }
  function save(next:Book){
    cancel();
    setSaved(saveBook(next));setBook(next);
    setBooks(list=>[next,...list.filter(row=>row.id!==next.id)]);
  }
  function replace(next:Chapter){
    save({...book,chapters:book.chapters.map((ch,i)=>i===selected?next:ch)});
  }
  function changeItems(items:string[]){
    replace({...chapter,items,outline:undefined,before:undefined});
  }
  function toggle(id:string){
    changeItems(chapter.items.includes(id) ? chapter.items.filter(item=>item!==id) : [...chapter.items,id]);
  }
  function switchReading(value:boolean){
    cancel();setReading(value);
    window.scrollTo({top:0,behavior:"instant"});
  }
  async function organize(){
    if(request.current || !linked.length || missing)return;
    const active=new AbortController();
    request.current=active;
    setPending(true);setError("");setPreview(undefined);
    try{
      const lessons=chapterInput(linked,book.includeWork);
      // Only send short, opaque IDs. Topic keys can contain formulas and non-ASCII text.
      const inputs=lessons.map((lesson,i)=>({...lesson,id:`item-${i}`}));
      const reply=await post({action:"chapter",source:"model",book:book.title.trim()||"个人教材",
        title:chapterName.slice(0,140),lessons:inputs},active.signal,65_000);
      active.signal.throwIfAborted();
      if(reply.kind!=="chapter" || !isOutline(reply.outline,inputs.map(item=>item.id)))throw new Error("章节目录不完整，已保留原来的顺序。");
      const order=reply.outline.order.map(item=>({...item,id:lessons[inputs.findIndex(input=>input.id===item.id)].id}));
      setPreview({outline:{...reply.outline,order},source:JSON.stringify(lessons)});
    }catch(cause){
      if(!active.signal.aborted)setError(cause instanceof Error && cause.name!=="TypeError" ? cause.message : "整理未完成，原来的目录已保留。");
    }finally{
      if(request.current===active){request.current=null;setPending(false);}
    }
  }
  async function printBook(){
    await document.fonts.ready;
    const title=document.title;
    try{document.title=book.title.trim()||"个人教材";window.print();}
    finally{document.title=title;}
  }
  const chapterName=chapterTitle(chapter,sources.byId) || ("第 "+(selected+1)+" 章");
  const chooser=<div className="bk-row bk-chooser">
    {books.some(item=>item.id!==book.id) && <select value={book.id} aria-label="切换教材" onChange={e=>{
      const item=books.find(b=>b.id===e.target.value);
      if(item)open(item);
    }}>
      {!books.some(item=>item.id===book.id) && <option value={book.id}>新教材</option>}
      {books.map(item=><option key={item.id} value={item.id}>{item.title||"未命名教材"}</option>)}
    </select>}
    <button type="button" className="bk-link bk-compose-action" onClick={()=>{cancel();setComposing(true);}}><WandSparkles size={15}/>AI 整理笔记</button>
    <button type="button" className="bk-link" onClick={()=>open(blankBook())}><Plus size={16}/>手动新建</button>
  </div>;
  if(composing)return <ComposeBook sources={sources} hasBooks={!!books.length} onBack={()=>setComposing(false)}
    onSaved={next=>{setBooks(loadBooks());open(next);setComposing(false);}}/>;
  if(book.format && editing)return <BookEditor initial={book} sources={sources.byId} onBack={()=>setEditing(false)} onSave={next=>{save(next);setEditing(false);}}/>;
  return <>
    {(reading || book.format) && <div className="bk-bar bk-control">
        {book.format && chooser}
        <button type="button" className="bk-link" onClick={()=>book.format ? setEditing(true) : switchReading(false)}><PencilLine size={16}/>{book.format?"编辑正文":"编辑目录"}</button>
        <button className="wb-button" type="button" onClick={printBook}><FileDown size={16}/>打印 / 存为 PDF</button>
    </div>}
    {!saved && <p role="alert" className="bk-control">无法保存到浏览器，请先导出一份 PDF。</p>}
    {reading || book.format ? <BookDocument book={book} sources={sources.byId}/> : <section className="bk-editor" aria-label="个人教材">
      <header>
        <div className="bk-bar">
          {chooser}
          <button type="button" className="wb-button" disabled={!populated} onClick={()=>switchReading(true)}>
            <BookOpen size={17}/>阅读教材
          </button>
        </div>
        <input className="bk-title" value={book.title} maxLength={140} placeholder="教材名称，例如「理论力学」" aria-label="教材名称"
          onChange={e=>save({...book,title:e.target.value})}/>
        <div className="bk-chapters" role="group" aria-label="章节">
          {book.chapters.map((ch,i)=><button type="button" key={ch.id} aria-pressed={selected===i} onClick={()=>{cancel();setSelected(i);}}>
            第 {i+1} 章 <InlineMath text={chapterTitle(ch,sources.byId)}/>
          </button>)}
          <button type="button" className="bk-link" onClick={()=>{save({...book,chapters:[...book.chapters,blankChapter()]});setSelected(book.chapters.length);}}>
            <Plus size={15}/>新建章节
          </button>
        </div>
      </header>
      <div className="bk-columns">
        <section className="bk-pool">
          <h2>选择主题笔记</h2>
          <label className="bk-search"><Search size={16}/>
            <input type="search" aria-label="筛选笔记和讲稿" placeholder="按科目或标题查找" value={search} onChange={e=>setSearch(e.target.value)}/>
          </label>
          {!available.length && <p>{sources.rows.length ? "没有匹配的内容" : "写下讲稿或生成讲义后，就能在这里选用。"}</p>}
          <div className="bk-list">
            {available.map(item=><label key={item.id}>
              <input type="checkbox" checked={chapter.items.some(id=>sources.byId.get(id)===item)} onChange={()=>toggle(chapter.items.find(id=>sources.byId.get(id)===item) ?? item.id)}/>
              <span><small>{item.subject}</small><InlineMath text={item.title}/></span>
            </label>)}
          </div>
        </section>
        <section className="bk-arrange">
          <div className="bk-bar">
            <h2>第 {selected+1} 章</h2>
            {book.chapters.length>1 && <Arrows title={chapterName} index={selected} total={book.chapters.length} onMove={dir=>{
              save({...book,chapters:move(book.chapters,selected,dir)});setSelected(selected+dir);
            }}/>}
          </div>
          <input className="bk-chapter-title" aria-label="章节标题" placeholder={chapter.items.length ? chapterName : "选入笔记后自动命名，可自行修改"} value={chapter.title} maxLength={140}
            onChange={e=>replace({...chapter,title:e.target.value,before:undefined})}/>
          {chapter.items.length ? <ol>
            {chapter.items.map((id,i)=>{
              const name=sources.byId.get(id)?.title ?? "本地讲义已不存在";
              return <li key={id}>
                <span>{selected+1}.{i+1}</span><span><InlineMath text={name}/></span>
                <Arrows title={name} index={i} total={chapter.items.length} onMove={dir=>changeItems(move(chapter.items,i,dir))}/>
                <button type="button" aria-label={"从本章移除"+name} onClick={()=>toggle(id)}><X size={16}/></button>
              </li>;
            })}
          </ol> : <>
            <p>按阅读顺序勾选笔记或讲稿。笔记更新后，教材会同步显示最新内容。</p>
            {book.chapters.length>1 && <button className="bk-link" type="button" onClick={()=>{
              save({...book,chapters:book.chapters.filter(ch=>ch!==chapter)});setSelected(Math.max(0,selected-1));
            }}>移除空章</button>}
          </>}
          <label className="bk-work"><input type="checkbox" checked={book.includeWork} onChange={e=>save({...book,includeWork:e.target.checked})}/>
            全书附上我的推导、复述与反馈</label>
          {chapter.items.length>0 && <div className="bk-ai">
            <button type="button" className="bk-link" disabled={missing||chapter.items.length>16}
              onClick={pending ? cancel : ()=>void organize()}>
              {pending?<><LoaderCircle className="wb-spin" size={16}/>停止整理</>:<><WandSparkles size={16}/>{chapter.outline?"重新整理本章":"AI 整理本章"}</>}
            </button>
            {undo && !pending && !preview && <button className="bk-link" type="button" onClick={()=>replace(undo)}>
              <Undo2 size={15}/>撤销上次整理
            </button>}
            {proposal && !preview && <p role="status">选入的内容已更新，请重新整理本章。</p>}
            <p>{missing ? "请先移除找不到的讲义。" : chapter.items.length>16 ? "一次可整理 16 节，请拆成两章或直接阅读。" :
              "仅点击整理时，才会将本章所选内容发给模型。较长的材料会节选，原文完整保留。"}</p>
            {error && <p role="alert">{error} <Link href="/settings">模型设置</Link></p>}
            {preview && <div className="bk-preview">
              <h3><InlineMath text={preview.title}/></h3>
              <MarkdownView source={preview.introduction}/>
              {preview.order.map(({id,lead},i)=><div key={id}>
                <strong>{i+1}. <InlineMath text={sources.byId.get(id)?.title??""}/></strong>
                <MarkdownView source={lead}/>
              </div>)}
              <h4>本章小结</h4>
              <MarkdownView source={preview.summary}/>
              <div className="bk-row">
                <button className="wb-button" type="button" onClick={()=>replace(applyOutline(chapter,preview))}>
                  <Check size={16}/>采用整理
                </button>
                <button className="bk-link" type="button" onClick={cancel}>保留原样</button>
              </div>
            </div>}
          </div>}
        </section>
      </div>
    </section>}
  </>;
}
