"use client";

import { useEffect, useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import { attachmentDisplayName, fileExtension } from "@/lib/whyboard/attachments";
import { materialFileLimit } from "@/lib/material-types";

const formats=["jpg","jpeg","png","webp","pdf","docx","pptx","md","markdown","txt","tex"];
type FileText={id:string;name:string;text:string;notice?:string;problem?:string};

async function readFile(file:File,signal:AbortSignal,progress:(label:string)=>void){
  const ext=fileExtension(file.name);
  if(!formats.includes(ext))throw new Error("不支持此格式，请改用图片、PDF、DOCX、PPTX 或文本。");
  if(!file.size || file.size>materialFileLimit)throw new Error("请选择非空且不超过 16 MB 的文件。");
  if(ext==="docx"){
    const {wordParagraphs}=await import("@/lib/material-extract");
    return {text:await wordParagraphs(file,signal),notice:"仅读取 Word 正文，请核对公式和插图。"};
  }
  const {importStudyMaterial}=await import("@/lib/whyboard/import-material");
  const {text,notice}=await importStudyMaterial(file,signal,progress,{full:true});
  return {text,notice};
}

export function useNoteFiles(reset:()=>void){
  const [files,setFiles]=useState<FileText[]>([]);
  const [progress,setProgress]=useState("");
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function add(batch:File[]){
    if(active.current || !batch.length)return;
    if(files.length+batch.length>16){setError("一次最多导入 16 份文件，请分批整理。");return;}
    const controller=new AbortController();active.current=controller;
    const {signal}=controller;
    reset();setError("");
    try{
      for(const file of batch){
        const item={id:crypto.randomUUID(),name:attachmentDisplayName(file.name)};
        const report=(label:string)=>{if(!signal.aborted)setProgress(`${item.name} · ${label}`);};
        report("正在读取…");
        try{
          const data=await readFile(file,signal,report);
          if(!data.text.trim())throw new Error("没有识别出文字，请手动补充或移除。");
          if(!signal.aborted)setFiles(items=>[...items,{...item,...data}]);
        }catch(cause){
          if(!signal.aborted)setFiles(items=>[...items,{...item,text:"",problem:cause instanceof Error && cause.name!=="TypeError" ? cause.message : "导入失败，请重新选择文件。"}]);
        }
        if(signal.aborted)break;
      }
    }finally{if(active.current===controller){active.current=null;setProgress("");}}
  }
  function remove(id:string){reset();setError("");setFiles(items=>items.filter(item=>item.id!==id));}
  function change(id:string,text:string){reset();setFiles(items=>items.map(item=>item.id===id?{...item,text}:item));}
  function stop(){active.current?.abort();active.current=null;setProgress("");setError("导入已停止，已读取的文字已保留。");}
  return {files,add,change,remove,progress,error,stop};
}

export function FileInputs({input}:{input:ReturnType<typeof useNoteFiles>}){
  const picker=useRef<HTMLInputElement>(null);
  return <div className="bn-files">
    <input ref={picker} type="file" aria-label="选择图片或讲义" multiple hidden accept={formats.map(f=>"."+f).join(",")} onChange={e=>{
      void input.add(Array.from(e.target.files??[]));e.target.value="";
    }}/>
    <button type="button" className="bk-link" disabled={!!input.progress} onClick={()=>picker.current?.click()}><Paperclip size={16}/>导入图片或讲义</button>
    {input.progress && <div role="status">{input.progress} <button type="button" className="bk-link" onClick={input.stop}>停止导入</button></div>}
    {input.error && <p role="alert">{input.error}</p>}
    {input.files.map(file=><div className="bn-file" key={file.id}>
      <details>
        <summary>{file.name} · {file.text.trim().length} 字</summary>
        <textarea aria-label={`核对 ${file.name}`} rows={5} placeholder="在此补充或修正识别文字" value={file.text} onChange={e=>input.change(file.id,e.target.value)}/>
      </details>
      <button type="button" className="bk-link" aria-label={`移除 ${file.name}`} onClick={()=>input.remove(file.id)}><X size={15}/></button>
      {!file.text.trim()?<p role="alert">{file.problem || "内容为空。"} 展开文件补充文字，或移除这份材料。</p>:file.notice && <p>{file.notice}</p>}
    </div>)}
  </div>;
}
