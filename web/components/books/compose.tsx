"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Search, WandSparkles, X } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { post } from "@/components/why/lesson-request";
import { isBookDraft } from "@/lib/whyboard/book";
import { resolveStudyMaterials } from "@/lib/whyboard/resolve-materials";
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
  const incomplete=imports.files.filter(f=>!f.direct && !f.text.trim());
  const blocked=!!missing.length || !lessons.length || lessons.length>16 || (shortened.length>0 && !excerpt) || !!imports.progress || !!incomplete.length;
  function status(){
    if(busy)return "正在整理，完成后可以修改正文。";
    if(imports.progress)return "正在读取材料…";
    if(incomplete.some(f=>f.photo))return "请为每张图片选择直发或提取文字。";
    if(incomplete.length)return "请补充或移除空白材料。";
    if(!lessons.length)return "添加材料后可生成 Markdown 笔记";
    const delivery=imports.direct.length?`直发 ${imports.direct.length} 张图片`:"仅发送文字";
    return `共 ${lessons.length} 份材料 · ${delivery}`;
  }
  function toggle(id:string){
    setSelected(ids=>ids.includes(id)?ids.filter(key=>byId.has(id)?byId.get(key)!==byId.get(id):key!==id):[...ids,id]);
    reset();
  }
  function stop(){active.current?.abort();active.current=null;setBusy(false);}
  async function generate(){
    if(active.current || blocked)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setError("");
    try{
      const materials=imports.direct.length?await resolveStudyMaterials(imports.direct.map((ocrFile,i)=>({
        name:`image-${i+1}.png`,text:"",ocrFile,photoMode:"direct",
      })),controller.signal):undefined;
      controller.signal.throwIfAborted();
      const result=await post({source:"model",action:"composeBook",lessons,materials,focus:focus.trim(),divide,target:"markdown"},controller.signal,165_000);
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
      <fieldset className="bk-pool" disabled={busy}>
        <FileInputs input={imports}/>
        <textarea aria-label="课程摘要或个人记录" rows={3} placeholder="粘贴课程摘要、个人记录，或拖入文件…" value={paste} onChange={e=>{setPaste(e.target.value);reset();}}/>
        {!!rows.length && <div className="bk-bar bn-existing"><h2>已有笔记</h2>
          <label className="bk-search"><Search size={15}/><input type="search" aria-label="筛选笔记和讲稿" placeholder="搜索标题或学科" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        </div>}
        <div className="bk-list">
          {matches.map(item=>{
            const key=selected.find(id=>byId.get(id)===item);
            return <label key={item.id}><input type="checkbox" checked={!!key} disabled={!key && lessons.length>=16} onChange={()=>toggle(key??item.id)}/>
              <span><InlineMath text={item.title}/></span><small>{item.subject}</small></label>;
          })}
          {!matches.length && !!rows.length && <p>没有匹配的笔记，试试其他关键词。</p>}
        </div>
        {missing.map(id=><button type="button" className="bk-link" key={id} onClick={()=>toggle(id)}><X size={16}/>移除已失效的笔记</button>)}
        {chosen.some(item=>item.work.length>0) && <label className="bk-work"><input type="checkbox" checked={work} onChange={e=>{setWork(e.target.checked);reset();}}/>包含我的推导、复述与反馈</label>}
      </fieldset>
      <section className="bk-arrange"><div className="bn-settings">
        <fieldset disabled={busy}>
          <div className="bk-bar"><h2>整理要求</h2><small>可选</small></div>
          <textarea aria-label="整理重点" value={focus} rows={3} maxLength={500} placeholder="例如：按概念、推导、例题整理，标出容易出错的步骤。" onChange={e=>setFocus(e.target.value)}/>
          <label className="bk-work"><input type="checkbox" checked={divide} onChange={e=>setDivide(e.target.checked)}/>让 AI 划分章节</label>
          {lessons.length>16 ? <p role="alert">一次最多 16 份材料，粘贴内容算一份。请减少所选材料。</p> : shortened.length>0 &&
            <label className="bk-work"><input type="checkbox" checked={excerpt} onChange={e=>setExcerpt(e.target.checked)}/>超过 36,000 字，允许节选以下材料的开头和结尾：{shortened.join("、")}</label>}
        </fieldset>
        <div className="bk-generate">
          <span role="status">{status()}</span>
          <div className="bk-row">
            <button type="button" className="wb-button" disabled={!busy && blocked} onClick={busy?stop:generate}>
              {busy?<><LoaderCircle className="wb-spin" size={15}/>停止整理</>:<><WandSparkles size={15}/>{markdown?"重新生成":"生成笔记"}</>}
            </button>
            {markdown && <button type="button" disabled={busy || !!imports.progress} className="bk-link" onClick={()=>{setError("");setPreview(true);top();}}>查看上一稿</button>}
          </div>
          {error && <p role="alert">{error} <Link href="/settings">模型设置</Link></p>}
        </div>
      </div></section>
    </div>
  </section>;
}
