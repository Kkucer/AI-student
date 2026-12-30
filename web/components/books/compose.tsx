"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Eye, LoaderCircle, PencilLine, Plus, Search, WandSparkles, X } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { post } from "@/components/why/lesson-request";
import { isBookDraft } from "@/lib/whyboard/book";
import { BookDocument } from "./reader";
import { bookMaterials, composedBook, isBook, saveBook, type Book, type Source } from "./store";
import type { useNotes } from "./use-notes";

function top(){window.scrollTo({top:0,behavior:"instant"});}

export function BookEditor({initial,sources,onBack,onSave,creating=false}:{
  initial:Book;sources:Map<string,Source>;onBack:(draft:Book)=>void;onSave:(draft:Book)=>void;creating?:boolean;
}){
  const [draft,setDraft]=useState(initial);
  const [editing,setEditing]=useState(!creating || !isBook(initial));
  const valid=isBook(draft);
  function change(index:number,fields:{title?:string;body?:string}){
    setDraft({...draft,chapters:draft.chapters.map((ch,i)=>i===index?{...ch,...fields}:ch)});
  }
  return <>
    <div className="bk-bar bk-control">
      <button type="button" className="bk-link" onClick={()=>{onBack(draft);top();}}><ArrowLeft size={16}/>{creating?"调整材料":"取消修改"}</button>
      <div className="bk-row">
        <button type="button" className="bk-link" disabled={!valid} onClick={()=>{setEditing(!editing);top();}}>
          {editing?<><Eye size={16}/>预览</>:<><PencilLine size={16}/>编辑正文</>}
        </button>
        <button type="button" className="wb-button" disabled={!valid} onClick={()=>{onSave(draft);top();}}>
          <Check size={16}/>{creating?"保存到个人教材":"保存修改"}
        </button>
      </div>
    </div>
    {editing ? <section className="bk-editor bk-write" aria-label="编辑整理稿">
      <label>教材名称<input className="bk-title" maxLength={140} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      {draft.chapters.map((ch,i)=><div key={ch.id}>
        {draft.format==="chapters" && <label>第 {i+1} 章标题<input maxLength={140} value={ch.title} onChange={e=>change(i,{title:e.target.value})}/></label>}
        <label htmlFor={`bk-body-${i}`}>{draft.format==="chapters"?`第 ${i+1} 章正文`:"正文"}</label>
        <textarea id={`bk-body-${i}`} rows={12} maxLength={24000} value={ch.body} onChange={e=>change(i,{body:e.target.value})}/>
      </div>)}
      {!valid && <p role="alert">请填写完整的标题和正文，再预览或保存。</p>}
    </section> : <BookDocument book={draft} sources={sources} preview/>}
  </>;
}

export function ComposeBook({sources,hasBooks,onBack,onSaved}:{
  sources:ReturnType<typeof useNotes>;hasBooks:boolean;onBack:()=>void;onSaved:(book:Book)=>void;
}){
  const {rows,byId}=sources;
  const [selected,setSelected]=useState<string[]>([]);
  const [query,setQuery]=useState("");
  const [paste,setPaste]=useState("");
  const [showPaste,setShowPaste]=useState(!rows.length);
  const [showFocus,setShowFocus]=useState(false);
  const [focus,setFocus]=useState("");
  const [divide,setDivide]=useState(false);
  const [work,setWork]=useState(false);
  const [excerpt,setExcerpt]=useState(false);
  const [draft,setDraft]=useState<Book>();
  const [preview,setPreview]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  const chosen=useMemo(()=>[...new Set(selected.flatMap(id=>byId.get(id)??[]))],[byId,selected]);
  const {lessons,refs,shortened}=useMemo(()=>bookMaterials(chosen,paste,work),[chosen,paste,work]);
  const matches=rows.filter(row=>chosen.includes(row) || (row.subject+row.title).toLowerCase().includes(query.trim().toLowerCase()));
  const missing=selected.some(id=>!byId.has(id));
  const blocked=missing || !lessons.length || lessons.length>16 || (shortened.length>0 && !excerpt);
  function toggle(id:string){
    setSelected(ids=>ids.includes(id)?ids.filter(key=>key!==id):[...ids,id]);
    setExcerpt(false);setError("");
  }
  function stop(){active.current?.abort();active.current=null;setBusy(false);}
  async function generate(){
    if(active.current || blocked)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setError("");
    try{
      const result=await post({source:"model",action:"composeBook",lessons,focus:focus.trim(),divide},controller.signal,165_000);
      controller.signal.throwIfAborted();
      if(!isBookDraft(result,divide,[...refs.keys()]))throw new Error("整理稿不完整，请重新生成。");
      const next=composedBook(result,refs,divide,work);
      if(!isBook(next))throw new Error("无法保存这份整理稿，请检查所选材料后重试。");
      setDraft(next);setPreview(true);top();
    }catch(cause){
      if(!controller.signal.aborted)setError(cause instanceof Error && cause.name!=="TypeError" ? cause.message : "无法连接学习服务，请检查连接后重试。");
    }finally{if(active.current===controller){active.current=null;setBusy(false);}}
  }
  if(preview && draft)return <>
    {error && <p role="alert">{error}</p>}
    <BookEditor creating initial={draft} sources={byId} onBack={next=>{setDraft(next);setPreview(false);setError("");}}
      onSave={next=>{
        if(!saveBook(next)){setError("本机存储空间不足，请先复制正文或打印留存，再尝试保存。");return;}
        onSaved(next);
      }}/>
  </>;
  return <section className="bk-editor bk-compose" aria-label="AI 整理笔记">
    <div className="bk-columns">
      <fieldset className="bk-pool" disabled={busy}>
        <div className="bk-bar"><h2>选择笔记</h2><span role="status">已选 {chosen.length} 篇</span></div>
        <label className="bk-search"><Search size={16}/><input type="search" aria-label="筛选笔记和讲稿" placeholder="按学科或标题查找" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="bk-list">
          {matches.map(item=>{
            const key=selected.find(id=>byId.get(id)===item);
            return <label key={item.id}><input type="checkbox" checked={!!key} disabled={!key && lessons.length>=16} onChange={()=>toggle(key??item.id)}/>
              <span><InlineMath text={item.title}/></span><small>{item.subject}</small></label>;
          })}
          {!matches.length && <p>{rows.length?"没有匹配的笔记，试试其他关键词。":"还没有笔记，可以直接粘贴内容。"}</p>}
        </div>
        {missing && selected.filter(id=>!byId.has(id)).map(id=><button type="button" className="bk-link" key={id} onClick={()=>toggle(id)}><X size={16}/>移除已失效的笔记</button>)}
        {chosen.some(item=>item.work.length>0) && <label className="bk-work"><input type="checkbox" checked={work} onChange={e=>{setWork(e.target.checked);setExcerpt(false);}}/>包含我的推导、复述与反馈</label>}
      </fieldset>
      <section className="bk-arrange">
        <div className="bk-bar">
          <h2>AI 整理笔记</h2>
          <button type="button" className="bk-link" disabled={busy} onClick={onBack}>
            {hasBooks?<><ArrowLeft size={15}/>返回教材</>:<><PencilLine size={15}/>手动编排</>}
          </button>
        </div>
        <p>{divide?"合并重复内容，按知识点分章并生成目录。":"合并重复内容，整理成一篇连贯的笔记。"}</p>
        <fieldset disabled={busy}>
          <label className="bk-work"><input type="checkbox" checked={divide} onChange={e=>setDivide(e.target.checked)}/>让 AI 划分章节</label>
          <div className="bk-row bk-extras">
            <button type="button" className="bk-link" aria-expanded={showPaste} onClick={()=>setShowPaste(!showPaste)}>
              <Plus size={15}/>{paste.trim()?`已粘贴 ${paste.trim().length} 字`:"粘贴笔记"}
            </button>
            <button type="button" className="bk-link" aria-expanded={showFocus} onClick={()=>setShowFocus(!showFocus)}>
              <PencilLine size={15}/>{focus.trim()?"修改整理重点":"指定整理重点"}
            </button>
          </div>
          {showPaste && <textarea aria-label="粘贴笔记" rows={3} placeholder="粘贴课堂速记或零散想法…" value={paste} onChange={e=>{setPaste(e.target.value);setExcerpt(false);}}/>}
          {showFocus && <input aria-label="整理重点" value={focus} maxLength={500} placeholder="例如：讲清 Prim 每一步选边的理由" onChange={e=>setFocus(e.target.value)}/>}
          {lessons.length>16 ? <p role="alert">一次最多 16 份材料，粘贴内容算一份。请减少所选笔记。</p> : shortened.length>0 &&
            <label className="bk-work"><input type="checkbox" checked={excerpt} onChange={e=>setExcerpt(e.target.checked)}/>超过 36,000 字，允许节选以下材料的开头和结尾：{shortened.join("、")}</label>}
        </fieldset>
        <div className="bk-row bk-generate">
          <button type="button" className="wb-button" disabled={!busy && blocked} onClick={busy?stop:generate}>
            {busy?<><LoaderCircle className="wb-spin" size={15}/>停止整理</>:<><WandSparkles size={15}/>{draft?"重新生成":"生成整理稿"}</>}
          </button>
          {draft && <button type="button" disabled={busy} className="bk-link" onClick={()=>{setError("");setPreview(true);top();}}>查看上一稿</button>}
        </div>
        <p role="status">{busy?"正在整理，完成后可以修改正文。":"只发送本次选材和要求，原笔记不变。"}</p>
        {error && <p role="alert">{error} <Link href="/settings">模型设置</Link></p>}
      </section>
    </div>
  </section>;
}
