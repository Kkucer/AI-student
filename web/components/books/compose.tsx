"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, PencilLine, Search, WandSparkles, X } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { post } from "@/components/why/lesson-request";
import { isBookDraft } from "@/lib/whyboard/book";
import { standardSubject } from "@/lib/knowledge-atlas/topics";
import { bookMaterials, noteHref } from "./store";
import { useNotes } from "./use-notes";
import { NoteEditor } from "./note-editor";
import type { NoteText } from "./personal";
import { FileInputs, useNoteFiles } from "./note-import";

function top(){window.scrollTo({top:0,behavior:"instant"});}

export function OrganizeNotes(){
  const {rows,byId}=useNotes();
  const router=useRouter();
  const [selected,setSelected]=useState<string[]>([]);
  const [query,setQuery]=useState("");
  const [paste,setPaste]=useState("");
  const [showFocus,setShowFocus]=useState(false);
  const [focus,setFocus]=useState("");
  const [divide,setDivide]=useState(false);
  const [work,setWork]=useState(false);
  const [excerpt,setExcerpt]=useState(false);
  const [markdown,setMarkdown]=useState<{id:string;text:NoteText}>();
  const [preview,setPreview]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);
  function reset(){setExcerpt(false);setError("");}
  const imports=useNoteFiles(reset);
  useEffect(()=>()=>active.current?.abort(),[]);
  const chosen=useMemo(()=>[...new Set(selected.flatMap(id=>byId.get(id)??[]))],[byId,selected]);
  const {lessons,refs,shortened}=useMemo(()=>bookMaterials(chosen,paste,work,imports.files),[chosen,paste,work,imports.files]);
  const matches=rows.filter(row=>chosen.includes(row) || (row.subject+row.title).toLowerCase().includes(query.trim().toLowerCase()));
  const missing=selected.filter(id=>!byId.has(id));
  const blocked=!!missing.length || !lessons.length || lessons.length>16 || (shortened.length>0 && !excerpt) || !!imports.progress || imports.files.some(f=>!f.text.trim());
  function toggle(id:string){
    setSelected(ids=>ids.includes(id)?ids.filter(key=>byId.has(id)?byId.get(key)!==byId.get(id):key!==id):[...ids,id]);
    reset();
  }
  function stop(){active.current?.abort();active.current=null;setBusy(false);}
  async function generate(){
    if(active.current || blocked)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setError("");
    try{
      const result=await post({source:"model",action:"composeBook",lessons,focus:focus.trim(),divide,target:"markdown"},controller.signal,165_000);
      controller.signal.throwIfAborted();
      if(!isBookDraft(result,divide,[...refs.keys()]))throw new Error("整理稿不完整，请重新生成。");
      const body=result.parts.map(p=>divide?`## ${p.title}\n\n${p.body}`:p.body).join("\n\n");
      const sourceTopics=[...new Set(chosen.flatMap(s=>s.topicId??s.sourceTopics??[]))];
      const subject=standardSubject(result.subject??chosen[0]?.subject);
      setMarkdown({id:`md:${crypto.randomUUID()}`,text:{title:result.title,body,subject,sourceTopics,topic:result.topic}});
      setPreview(true);top();
    }catch(cause){
      if(!controller.signal.aborted)setError(cause instanceof Error && cause.name!=="TypeError" ? cause.message : "无法连接学习服务，请检查连接后重试。");
    }finally{if(active.current===controller){active.current=null;setBusy(false);}}
  }
  if(preview && markdown)return <NoteEditor creating initial={markdown.text} id={markdown.id}
    onBack={text=>{setMarkdown({...markdown,text});setPreview(false);setError("");top();}} onSave={()=>router.replace(noteHref(markdown.id))}/>;
  return <section className="bk-editor bk-compose bn-compose" aria-label="整理笔记"
    onDragOver={e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault();}}
    onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();if(!busy)void imports.add(Array.from(e.dataTransfer.files));}}}
    onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();if(!busy)void imports.add(Array.from(e.clipboardData.files));}}}>
    <div className="bk-columns">
      <section className="bk-arrange">
        <div className="bk-bar"><h2>课程材料</h2></div>
        <fieldset disabled={busy}>
          <textarea aria-label="课程摘要或个人记录" rows={4} placeholder="粘贴课程摘要、课堂速记，或写下自己的想法…" value={paste} onChange={e=>{setPaste(e.target.value);reset();}}/>
          <FileInputs input={imports}/>
          <div className="bk-row bn-options">
            <label className="bk-work"><input type="checkbox" checked={divide} onChange={e=>setDivide(e.target.checked)}/>让 AI 划分章节</label>
            <button type="button" className="bk-link" aria-expanded={showFocus} onClick={()=>setShowFocus(!showFocus)}>
              <PencilLine size={15}/>{focus.trim()?"修改整理重点":"指定整理重点"}
            </button>
          </div>
          {showFocus && <input aria-label="整理重点" value={focus} maxLength={500} placeholder="例如：讲清 Prim 每一步选边的理由" onChange={e=>setFocus(e.target.value)}/>}
          {lessons.length>16 ? <p role="alert">一次最多 16 份材料，粘贴内容算一份。请减少所选材料。</p> : shortened.length>0 &&
            <label className="bk-work"><input type="checkbox" checked={excerpt} onChange={e=>setExcerpt(e.target.checked)}/>超过 36,000 字，允许节选以下材料的开头和结尾：{shortened.join("、")}</label>}
        </fieldset>
      </section>
      <fieldset className="bk-pool" disabled={busy}>
        <div className="bk-bar"><h2>我的记录</h2><span role="status">已选 {chosen.length} 篇</span></div>
        <label className="bk-search"><Search size={16}/><input type="search" aria-label="筛选笔记和讲稿" placeholder="按学科或标题查找" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="bk-list">
          {matches.map(item=>{
            const key=selected.find(id=>byId.get(id)===item);
            return <label key={item.id}><input type="checkbox" checked={!!key} disabled={!key && lessons.length>=16} onChange={()=>toggle(key??item.id)}/>
              <span><InlineMath text={item.title}/></span><small>{item.subject}</small></label>;
          })}
          {!matches.length && <p>{rows.length?"没有匹配的笔记，试试其他关键词。":"还没有记录，可以直接导入或粘贴材料。"}</p>}
        </div>
        {missing.map(id=><button type="button" className="bk-link" key={id} onClick={()=>toggle(id)}><X size={16}/>移除已失效的笔记</button>)}
        {chosen.some(item=>item.work.length>0) && <label className="bk-work"><input type="checkbox" checked={work} onChange={e=>{setWork(e.target.checked);reset();}}/>包含我的推导、复述与反馈</label>}
      </fieldset>
    </div>
    <div className="bk-row bk-generate">
      <button type="button" className="wb-button" disabled={!busy && blocked} onClick={busy?stop:generate}>
        {busy?<><LoaderCircle className="wb-spin" size={15}/>停止整理</>:<><WandSparkles size={15}/>{markdown?"重新生成":"生成笔记"}</>}
      </button>
      {markdown && <button type="button" disabled={busy || !!imports.progress} className="bk-link" onClick={()=>{setError("");setPreview(true);top();}}>查看上一稿</button>}
      <span role="status">{busy?"正在整理，完成后可以修改正文。":"仅发送所选文字与要求，可导出 Markdown。"}</span>
    </div>
    {error && <p role="alert">{error} <Link href="/settings">模型设置</Link></p>}
  </section>;
}
