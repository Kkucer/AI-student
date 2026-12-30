"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Download, Eye, MessageSquarePlus, PencilLine, Trash2 } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import { subjectChoices } from "@/lib/knowledge-atlas/topics";
import { NoteQuestions } from "../reading-review";
import { NoteBody } from "./reader";
import { downloadNote, noteText, savePersonal, type NoteText, type PersonalNote, type Remark } from "./personal";
import type { Source } from "./store";

function Export({note,remarks,work}:{note:NoteText;remarks:Remark[];work?:Source["work"]}){
  return <button type="button" className="bk-link" onClick={()=>downloadNote(note,remarks,work)}><Download size={15}/>导出 Markdown</button>;
}

export function NoteEditor({initial,previous,id,work,creating,onBack,onSave}:{
  initial:NoteText;previous?:PersonalNote;id:string;work?:Source["work"];creating?:boolean;
  onBack:(draft:NoteText)=>void;onSave:()=>void;
}){
  const [base]=useState(previous);
  const [note,setNote]=useState(initial);
  const [editing,setEditing]=useState(!creating || !initial.title.trim() || !initial.body.trim());
  const [error,setError]=useState("");
  const valid=!!note.title.trim() && !!note.body.trim();
  function save(){
    const problem=savePersonal(base?.id??id,base,{...note,title:note.title.trim()},base?.remarks??[]);
    if(problem){setError(problem);return;}
    onSave();window.scrollTo({top:0,behavior:"instant"});
  }
  return <div className="bn-editor">
    <div className="bk-bar bk-control">
      <button type="button" className="bk-link" onClick={()=>onBack(note)}><ArrowLeft size={15}/>{creating?"调整材料":"取消修改"}</button>
      <div className="bk-row">
        <Export note={note} remarks={base?.remarks??[]} work={work}/>
        <button type="button" className="bk-link" disabled={!valid} onClick={()=>setEditing(!editing)}>
          {editing?<><Eye size={15}/>预览</>:<><PencilLine size={15}/>编辑正文</>}
        </button>
        <button type="button" className="wb-button" disabled={!valid} onClick={save}><Check size={15}/>{creating?"保存为新笔记":"保存修改"}</button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {editing?<section className="bk-editor bk-write">
      <div className="bn-title"><label>笔记标题<input className="bk-title" maxLength={180} value={note.title} onChange={e=>setNote({...note,title:e.target.value})}/></label>
        <label>学科<select value={note.subject} onChange={e=>setNote({...note,subject:e.target.value})}>
          {[...new Set([note.subject,...subjectChoices])].map(name=><option key={name}>{name}</option>)}
        </select></label>
      </div>
      <label htmlFor="bn-body">Markdown 正文</label>
      <textarea id="bn-body" rows={14} value={note.body} onChange={e=>setNote({...note,body:e.target.value})}/>
      {!creating && !id.startsWith("md:") && <p>修改保存在个人版本里，原始学习记录会保留。推导和反馈仍随原记录更新。</p>}
    </section>:<article className="bk-document bk-single"><h1><InlineMath text={note.title}/></h1><MarkdownView source={note.body}/></article>}
  </div>;
}

// Copy a selected equation once as TeX, instead of the two visual and MathML trees.
function selectedText(range:Range){
  const copy=range.cloneRange();
  for(const edge of ["start","end"] as const){
    const node=edge==="start"?range.startContainer:range.endContainer;
    const math=(node instanceof Element?node:node.parentElement)?.closest(".katex");
    if(math){if(edge==="start")copy.setStartBefore(math);else copy.setEndAfter(math);}
  }
  const fragment=copy.cloneContents();
  for(const math of fragment.querySelectorAll(".katex")){
    const tex=math.querySelector("annotation")?.textContent;
    if(tex)math.replaceWith(`$${tex}$`);
  }
  for(const el of fragment.querySelectorAll("p,li,h1,h2,h3,h4,br"))el.after("\n");
  return fragment.textContent?.trim()??"";
}

function AnnotatedBody({children,onQuote}:{children:ReactNode;onQuote:(quote:string)=>void}){
  const area=useRef<HTMLDivElement>(null);
  const [selection,setSelection]=useState<{left:number;top:number;quote:string}>();
  useEffect(()=>{
    let frame=0;
    function update(){
      const current=window.getSelection();
      const range=current?.rangeCount && !current.isCollapsed ? current.getRangeAt(0) : null;
      if(!range || !area.current?.contains(range.commonAncestorContainer)){setSelection(undefined);return;}
      const box=range.getBoundingClientRect();
      const quote=selectedText(range);
      if(!quote || box.bottom<0 || box.top>innerHeight){setSelection(undefined);return;}
      setSelection({quote,left:Math.max(8,Math.min(innerWidth-120,box.left+box.width/2-54)),top:box.top>112?box.top-46:Math.min(innerHeight-50,box.bottom+6)});
    }
    function queue(){cancelAnimationFrame(frame);frame=requestAnimationFrame(update);}
    document.addEventListener("selectionchange",queue);
    window.addEventListener("scroll",queue,true);window.addEventListener("resize",queue);
    return ()=>{cancelAnimationFrame(frame);document.removeEventListener("selectionchange",queue);
      window.removeEventListener("scroll",queue,true);window.removeEventListener("resize",queue);};
  },[]);
  return <div ref={area} className="bn-body">{children}
    {selection && createPortal(<button type="button" className="wb-button bn-quote" style={{top:selection.top,left:selection.left}}
      onMouseDown={e=>e.preventDefault()} onClick={()=>{onQuote(selection.quote);window.getSelection()?.removeAllRanges();}}>
      <MessageSquarePlus size={15}/>批注选文</button>,document.body)}
  </div>;
}

function RemarkForm({initial,onCancel,onSave}:{initial:Remark;onCancel:()=>void;onSave:(remark:Remark)=>void}){
  const [text,setText]=useState(initial.text);
  const field=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{field.current?.focus({preventScroll:true});field.current?.scrollIntoView({block:"center"});},[]);
  return <form className="bn-form" onSubmit={e=>{e.preventDefault();if(text.trim())onSave({...initial,text:text.trim()});}}>
    {initial.quote && <blockquote><InlineMath text={initial.quote}/></blockquote>}
    <textarea ref={field} rows={3} aria-label="批注内容" placeholder="写下疑问、补充或自己的理解…" value={text} onChange={e=>setText(e.target.value)}/>
    <div className="bk-row"><button type="submit" className="wb-button" disabled={!text.trim()}>保存批注</button>
      <button type="button" className="bk-link" onClick={onCancel}>取消</button></div>
  </form>;
}

export function NoteReader({source,original,personal,children}:{source:Source;original?:Source;personal?:PersonalNote;children:ReactNode}){
  const [editing,setEditing]=useState(false);
  const [showOriginal,setShowOriginal]=useState(false);
  const [pending,setPending]=useState<{remark:Remark;base?:PersonalNote}>();
  const [remove,setRemove]=useState("");
  const [error,setError]=useState("");
  const shown=showOriginal && original ? original : source;
  const remarks=personal?.remarks??[];
  function start(quote:string){setPending({remark:{id:crypto.randomUUID(),quote,text:""},base:personal});setRemove("");setError("");}
  function save(base:PersonalNote|undefined,items:Remark[]){
    const message=savePersonal(base?.id??source.id,base,base?.content,items);
    setError(message);
    if(!message){setPending(undefined);setRemove("");}
  }
  if(editing)return <NoteEditor initial={noteText(source)} previous={personal} id={source.id} work={source.work}
    onBack={()=>setEditing(false)} onSave={()=>setEditing(false)}/>;
  return <article className="bk-document bk-single">
    <h1><InlineMath text={shown.title}/></h1>
    <div className="bn-tools bk-control">
      {!showOriginal && <button className="bk-link" disabled={!!pending} onClick={()=>setEditing(true)}><PencilLine size={15}/>编辑笔记</button>}
      <button className="bk-link" disabled={!!pending} onClick={()=>start("")}><MessageSquarePlus size={15}/>添加批注</button>
      <Export note={noteText(shown)} remarks={remarks} work={shown.work}/>
      {original && <button className="bk-link" onClick={()=>setShowOriginal(!showOriginal)}>{showOriginal?"返回个人版本":"查看原文"}</button>}
    </div>
    {pending ? <NoteBody source={shown} includeWork/> : <AnnotatedBody onQuote={start}><NoteBody source={shown} includeWork/></AnnotatedBody>}
    {(!!remarks.length || pending) && <section className="bn-remarks" aria-label="我的批注">
      <h3>我的批注</h3>
      {pending && <RemarkForm initial={pending.remark} onCancel={()=>{setPending(undefined);setError("");}} onSave={next=>{
        const items=pending.base?.remarks??[];
        save(pending.base,items.some(r=>r.id===next.id)?items.map(r=>r.id===next.id?next:r):[...items,next]);
      }}/>}
      {error && <p role="alert">{error}</p>}
      {remarks.map(item=>item.id!==pending?.remark.id && <div className="bn-remark" key={item.id}>
        {item.quote && <blockquote><InlineMath text={item.quote}/></blockquote>}
        <MarkdownView source={item.text}/>
        {!pending && <div className="bn-tools bk-control">
          {remove===item.id?<><button className="bk-link" onClick={()=>save(personal,remarks.filter(r=>r.id!==item.id))}>确认删除批注</button>
            <button className="bk-link" onClick={()=>setRemove("")}>取消</button></>:<>
            <button className="bk-link" onClick={()=>{setPending({remark:item,base:personal});setRemove("");}}><PencilLine size={14}/>编辑批注</button>
            <button className="bk-link" onClick={()=>setRemove(item.id)}><Trash2 size={14}/>删除批注</button></>}
        </div>}
      </div>)}
    </section>}
    <NoteQuestions note={original??source}/>
    {children}
  </article>;
}
