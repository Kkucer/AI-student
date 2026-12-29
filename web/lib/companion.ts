import { useSyncExternalStore } from "react";
import { atlasContext, recordLearning } from "./learning-agent/memory";
import { standardSubject } from "./knowledge-atlas/topics";
import { hasOnly, isRecord, readable } from "./whyboard/validation";
import { readingLink } from "./reading-link";

export type Clip = {
  id:string; kind:"question"|"note"|"chat"; text:string; source:string; loc:string; link:string; quote:string;
  answer:string; ai:string; resolved:boolean;
};
type Topic = {id:string;title:string};
type Notebook = Topic & {subject:string;concepts:string;ids:string[]};
type Collection = {
  clips:Record<string,Clip>;
  notes:Notebook[];
  daily:Record<string,Topic>;
  reflections:Record<string,{answer?:string;ai?:string}>;
};
const key="whyboard:companion:v1";
const empty:Collection={clips:{},notes:[],daily:{},reflections:{}};
let previous:string|null=null, cached=empty;
function invalid():never { throw new Error("伴读记录格式无效或文字过长，请缩短后重试。"); }
const validId=(id:unknown):id is string=>typeof id==="string" && /^[a-f0-9-]{36}$/i.test(id);
const optional=(s:unknown,n:number)=>s===""||readable(s,n);
function isClip(value:unknown):value is Clip {
  return isRecord(value) && hasOnly(value,["id","kind","text","source","loc","link","quote","answer","ai","resolved"]) &&
    validId(value.id) && ["question","note","chat"].includes(String(value.kind)) && readable(value.text,12_000) &&
    readable(value.source,500) && optional(value.loc,160) && optional(value.quote,12_000) &&
    (value.link==="" || (readable(value.link,4096) && /^https?:\/\//i.test(value.link))) &&
    optional(value.answer,12_000) && optional(value.ai,40_000) && typeof value.resolved==="boolean";
}
function read():Collection {
  const raw=localStorage.getItem(key);
  if(raw===previous)return cached;
  const data=raw===null ? empty : JSON.parse(raw);
  if(!isRecord(data)||!isRecord(data.clips)||!Object.values(data.clips).every(isClip)||!isRecord(data.daily)||
    !Array.isArray(data.notes)||!isRecord(data.reflections))return invalid();
  // Older clips used the document's first URL even on later pages.
  for(const clip of Object.values(data.clips) as Clip[])clip.link=readingLink(clip.link,clip.loc);
  previous=raw;
  return cached=data as Collection;
}
function snapshot(){try{return read();}catch{return empty;}}
function subscribe(listener:()=>void){
  window.addEventListener("storage",listener);
  window.addEventListener(key,listener);
  return ()=>{window.removeEventListener("storage",listener);window.removeEventListener(key,listener);};
}
export function useCompanion(){return useSyncExternalStore(subscribe,snapshot,()=>empty);}
function save(data:Collection){
  try{localStorage.setItem(key,JSON.stringify(data));}
  catch{throw new Error("Whyboard 存储空间不足，请释放空间后重试。原始记录仍在 Mac 上。");}
  window.dispatchEvent(new Event(key));
}
export function reflect(id:string,patch:{answer?:string;ai?:string}){
  const data=read();
  if(!data.clips[id])return;
  save({...data,reflections:{...data.reflections,[id]:{...data.reflections[id],...patch}}});
}
export function setDaily(ids:string[],topic?:Topic){
  const data=read(),daily={...data.daily};
  for(const id of ids){
    if(!validId(id))return invalid();
    if(!topic)delete daily[id];
    else if(data.clips[id]?.kind==="question")daily[id]=topic;
  }
  save({...data,daily});
}
function topics(data:Collection){
  const names=new Map<string,Topic>();
  for(const {id,title} of [...Object.values(data.daily),...data.notes,...atlasContext()])names.set(title,{id,title});
  return names;
}
export function clipText(clip:Clip){
  return [clip.quote && `原文摘录：${clip.quote}`, (clip.kind==="note"?"我的理解：":"我的问题：")+clip.text,
    clip.answer && `我的解答：${clip.answer}`,clip.ai && `AI 补充：${clip.ai}`,
    `来源：${[clip.source,clip.loc].filter(Boolean).join(" · ")}`].filter(Boolean).join("\n\n");
}
export async function readingModel(input:unknown,signal?:AbortSignal){
  if(!isRecord(input))return invalid();
  const response=await fetch("/api/whyboard",{method:"POST",headers:{"Content-Type":"application/json"},signal,
    body:JSON.stringify({...input,source:"model",action:"reading"})});
  const value=await response.json();
  if(!response.ok)throw new Error(value.message || "模型暂时不可用，请在设置中检查连接。");
  return value;
}

// The socket has no generic HTTP or storage access. Only these explicit operations are accepted.
export async function companionAction(input:unknown,signal:AbortSignal){
  if(!isRecord(input))return invalid();
  if(input.op==="model")return readingModel(input.request,signal);
  if(input.op==="lesson"){
    const {question,quote,cropPng,previousTurn}=input;
    if(!hasOnly(input,["op","question","quote","cropPng","previousTurn"]) || !readable(question,2000) ||
      !(quote==="" || readable(quote,12000)) || (!quote && !cropPng) ||
      (previousTurn!==undefined && !readable(previousTurn,15000)) ||
      (cropPng!==undefined && (!readable(cropPng,760000) || !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(cropPng))))return invalid();
    const {generateReaderLesson}=await import("@/components/why/reader-lesson");
    return generateReaderLesson({question,quote,cropPng,previousTurn},signal);
  }
  const data=read();
  const choices=topics(data);
  if(input.op==="catalog")return {titles:[...choices.keys()],daily:data.daily};
  if(input.op==="remove" && validId(input.id)){
    setDaily([input.id]);
    return {daily:read().daily};
  }
  const {title,records,op}=input;
  if((op!=="save" && op!=="join")||!readable(title,140)||!Array.isArray(records)||!records.length||records.length>32||!records.every(isClip))return invalid();
  const existing=choices.get(title.trim());
  const topic=existing ?? {id:"atlas-"+crypto.randomUUID(),title:title.trim()};
  const clips={...data.clips},ids=records.map(record=>record.id);
  for(const record of records)clips[record.id]=record;
  if(op==="join"){
    if(records.some(r=>r.kind!=="question"))return invalid();
    const daily={...data.daily};
    for(const id of ids)daily[id]=topic;
    save({...data,clips,daily});
  }else{
    const {subject,concepts,graph}=input;
    if(!readable(subject,80)||typeof concepts!=="string"||!optional(concepts,500)||typeof graph!=="boolean")return invalid();
    const prior=data.notes.find(n=>n.id===topic.id);
    const note={...topic,subject,concepts,ids:[...new Set([...(prior?.ids??[]),...ids])]};
    save({...data,clips,notes:[note,...data.notes.filter(n=>n.id!==topic.id)]});
    if(graph && !atlasContext().some(n=>n.id===topic.id)){
      const relatedIds=concepts.split(/[,，、]/).flatMap(name=>{
        const related=choices.get(name.trim());
        return related && related.id!==topic.id ? [related.id] : [];
      });
      // Only metadata belongs in atlas memory. Never feed unselected questions to drills or exams.
      recordLearning({kind:"imported",id:"reading:"+topic.id,topicId:topic.id,title:topic.title,source:"model",mode:"concept",
        subject:standardSubject(subject),summary:topic.title,question:`讲解${topic.title}`,materialName:"伴读主题笔记",
        atlas:{topicId:topic.id,title:topic.title,relatedIds:[...new Set(relatedIds)],parentIds:[],dependentIds:[],mergedIds:[]}});
    }
  }
  return {daily:read().daily,topic};
}
