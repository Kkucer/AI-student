"use client";

import { useEffect, useRef, useState } from "react";
import { Paperclip, X, ScanText } from "lucide-react";
import { attachmentDisplayName, fileExtension, importKind, attachmentCount } from "@/lib/whyboard/attachments";
import { materialFileLimit } from "@/lib/material-types";

const formats=["jpg","jpeg","png","webp","pdf","docx","pptx","md","markdown","txt","tex"];
type FileText={id:string;name:string;text:string;notice?:string;problem?:string;photo?:File;direct?:boolean};

async function readFile(file:File,signal:AbortSignal,progress:(label:string)=>void){
  const ext=fileExtension(file.name);
  if(!formats.includes(ext))throw new Error("不支持此格式，请改用图片、PDF、DOCX、PPTX 或文本。");
  if(!file.size || file.size>materialFileLimit)throw new Error("请选择非空且不超过 16 MB 的文件。");
  if(ext==="docx"){
    const {wordParagraphs}=await import("@/lib/material-extract");
    return {text:await wordParagraphs(file,signal),notice:"仅读取 Word 正文，请核对公式和插图。"};
  }
  const {importStudyMaterial}=await import("@/lib/whyboard/import-material");
  if(importKind(ext)==="image"){
    await importStudyMaterial(file,signal,progress,{deferPhoto:true});
    return {text:"",photo:file};
  }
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
          if(!data.photo && !data.text.trim())throw new Error("没有识别出文字，请手动补充或移除。");
          if(!signal.aborted)setFiles(items=>[...items,{...item,...data}]);
        }catch(cause){
          if(!signal.aborted)setFiles(items=>[...items,{...item,text:"",problem:cause instanceof Error && cause.name!=="TypeError" ? cause.message : "导入失败，请重新选择文件。"}]);
        }
        if(signal.aborted)break;
      }
    }finally{if(active.current===controller){active.current=null;setProgress("");}}
  }
  function remove(id:string){reset();setError("");setFiles(items=>items.filter(item=>item.id!==id));}
  function change(id:string,patch:Partial<FileText>){reset();setFiles(items=>items.map(item=>item.id===id?{...item,...patch}:item));}
  async function extract(item:FileText){
    if(!item.photo || item.direct || active.current)return;
    const controller=new AbortController();active.current=controller;
    setProgress(`正在提取 ${item.name} 的文字…`);setError("");
    try{
      const {importStudyMaterial}=await import("@/lib/whyboard/import-material");
      const {text}=await importStudyMaterial(item.photo,controller.signal,()=>{},{full:true});
      if(!text.trim())throw new Error("未读到文字，可以直接发图或手动补充。");
      if(!controller.signal.aborted)change(item.id,{text,problem:undefined});
    }catch(cause){
      if(!controller.signal.aborted)change(item.id,{problem:cause instanceof Error && cause.name!=="TypeError"?cause.message:"提取失败，可以重试或直接发图。"});
    }finally{if(active.current===controller){active.current=null;setProgress("");}}
  }
  function stop(){active.current?.abort();active.current=null;setProgress("");setError("导入已停止，已读取的文字已保留。");}
  const direct=files.flatMap(item=>item.direct && item.photo?[item.photo]:[]);
  return {files,add,change,remove,progress,error,stop,extract,direct};
}

function Photo({file}:{file:File}){
  const ref=useRef<HTMLImageElement>(null);
  useEffect(()=>{
    const url=URL.createObjectURL(file);
    if(ref.current)ref.current.src=url;
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  // A temporary, local blob URL is the only source for this preview.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} alt="" width={48} height={48}/>;
}

export function FileInputs({input}:{input:ReturnType<typeof useNoteFiles>}){
  const picker=useRef<HTMLInputElement>(null);
  return <>
    <div className="bk-bar"><h2>添加材料</h2>
    <input ref={picker} type="file" aria-label="选择图片或讲义" multiple hidden accept={formats.map(f=>"."+f).join(",")} onChange={e=>{
      void input.add(Array.from(e.target.files??[]));e.target.value="";
    }}/>
    <button type="button" className="bk-link bn-pick" disabled={!!input.progress} onClick={()=>picker.current?.click()}><Paperclip size={16}/>导入图片或讲义</button></div>
    <div className="bn-files">
    {input.progress && <div role="status">{input.progress} <button type="button" className="bk-link" onClick={input.stop}>停止导入</button></div>}
    {input.error && <p role="alert">{input.error}</p>}
    {input.files.map(file=><div className="bn-file" key={file.id}>
      {file.photo && <Photo file={file.photo}/>}
      <div className="bn-source">
        {file.direct?<strong>{file.name}</strong>:<details>
          <summary>{file.name}{file.text.trim()?` · ${file.text.trim().length} 字`:""}</summary>
          <textarea aria-label={`核对 ${file.name}`} disabled={!!input.progress} rows={5} placeholder="在此补充或修正识别文字" value={file.text} onChange={e=>input.change(file.id,{text:e.target.value})}/>
        </details>}
        {file.photo && <div className="bk-row">
          <label className="bk-work"><input type="checkbox" checked={!!file.direct} disabled={!!input.progress || (!file.direct && input.direct.length>=attachmentCount)} onChange={e=>input.change(file.id,{direct:e.target.checked})}/>直接发图给模型</label>
          {!file.direct && !file.text.trim() && <button type="button" className="bk-link" onClick={()=>input.extract(file)} disabled={!!input.progress}><ScanText size={15}/>提取文字</button>}
        </div>}
      </div>
      <button type="button" className="bk-link" aria-label={`移除 ${file.name}`} onClick={()=>input.remove(file.id)}><X size={15}/></button>
      {!file.direct && (!file.text.trim()?(file.problem || !file.photo) && <p role="alert">{file.problem || "内容为空。"}</p>:file.notice && <p>{file.notice}</p>)}
    </div>)}
    {input.direct.length>=attachmentCount && <p>一次最多直发 {attachmentCount} 张图，其他图片可提取文字。</p>}
  </div></>;
}
