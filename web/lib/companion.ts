import { useSyncExternalStore } from "react";
import { atlasContext, recordLearning } from "./learning-agent/memory";
import { getTopic, standardSubject } from "./knowledge-atlas/topics";
import { atlasAdjustments } from "./knowledge-atlas/adjustment-store";
import { removedMatcher } from "./knowledge-atlas/adjustments";
import type { ReadingAnnotation, ReadingNote } from "./whyboard/types";
import { hasOnly, isRecord, readable } from "./whyboard/validation";
import { readingLink } from "./reading-link";

export type Clip = {
  id:string; kind:"question"|"note"|"chat"; text:string; source:string; loc:string; link:string; quote:string;
  answer:string; ai:string; resolved:boolean;
};
type Topic = {id:string;title:string};
type Notebook = Topic & {subject:string;concepts:string;ids:string[];updated?:number;topicId?:string;
  parts?:{id:string;heading:string;body:string}[]};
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

const nameKey=(name:string)=>name.normalize("NFKC").replace(/\s+/g,"").toLowerCase();
function findTopic(title:string,subject?:string){
  const builtin=getTopic(title);
  return atlasContext().find(row=>row.id===builtin?.id || (nameKey(row.title)===nameKey(title) && (!subject || row.subject===subject)));
}

async function annotate(request:Record<string,unknown>,signal:AbortSignal){
  // Only add subject and title to the existing reading context.
  const choices=atlasContext();
  const context=[request.question,...Array.isArray(request.history)?request.history.map(turn=>turn?.content):[]].join("\n");
  choices.sort((a,b)=>Number(context.includes(b.title))-Number(context.includes(a.title)));
  const names:string[]=[];
  let remaining=9000;
  for(const choice of choices.slice(0,150)){
    const label=(choice.subject+" · "+choice.title).slice(0,220);
    if(!readable(label,220) || label.length>remaining)break;
    names.push(label);remaining-=label.length;
  }
  const {knowledge,...answer}:ReadingAnnotation=await readingModel({...request,topics:names},signal);
  signal.throwIfAborted();
  if(answer.kind!=="annotation" || !knowledge)return answer;
  if(knowledge.match)return {...answer,topic:choices[knowledge.match-1]?.title??""};
  if(!readable(knowledge.title,60))return answer;
  const builtin=getTopic(knowledge.title);
  const subject=builtin?.subject??standardSubject(knowledge.subject);
  const title=builtin?.title??knowledge.title.trim();
  const known=findTopic(title,subject);
  if(known)return {...answer,topic:known.title};
  const id=builtin?.id??"atlas-"+crypto.randomUUID();
  const isRemoved=removedMatcher(atlasAdjustments());
  if(!isRemoved({id,title,subject})){
    recordLearning({kind:"reading",source:"model",id:"reading:"+id,topicId:id,title,subject});
  }
  return {...answer,topic:title};
}

type NoteTurn={id:string;question:string;answer:string;topic:string};
async function writeNote({id,question,answer,topic}:NoteTurn,signal:AbortSignal){
  const {recentNotes}=await import("@/components/books/use-notes");
  signal.throwIfAborted();
  const data=read();
  const saved=data.notes.find(n=>n.parts?.some(part=>part.id===id));
  if(saved)return {saved:true,title:saved.title,duplicate:true};
  const {candidates}=recentNotes(data);
  const recent=candidates.map(({title,subject,sections})=>{
    // Exclude personal work, verbatim clips, review answers and source links.
    const text=sections.filter(s=>s.id.startsWith("section-")||s.id.startsWith("reader:")).map(s=>s.body).join("\n");
    const excerpt=text.length<=700?text:text.slice(0,200)+"…"+text.slice(-499);
    return {title:title.slice(0,180),subject:subject.slice(0,80),excerpt};
  });
  const result:ReadingNote=await readingModel({mode:"note",question,answer,topic,recent},signal);
  signal.throwIfAborted();
  const {match,subject,heading,body}=result;
  if(result.kind!=="readingNote" || !Number.isInteger(match) || match<0 || match>candidates.length ||
    !readable(result.title,180) || !readable(subject,80) || !(match && body==="" || readable(heading,48) && readable(body,2000)))return invalid();
  const known=findTopic(topic||result.title,subject);
  const target=match ? candidates[match-1] : candidates.find(row=>(known && row.topicId===known.id) ||
    (row.subject===subject && nameKey(row.title)===nameKey(result.title)));
  const title=target?.title??result.title;
  const current=read();
  const {candidates:latest,hasTopic}=recentNotes(current);
  if(candidates.length!==latest.length || candidates.some((row,i)=>row.id!==latest[i].id || row.updated!==latest[i].updated)){
    throw new Error("最近的笔记已变化，请再点一次记入笔记。");
  }
  if(!body || target?.sections.some(section=>section.body.trim()===body.trim()))return {saved:true,title,duplicate:true};
  // The first edition can share the atlas link with future lectures. An old edition
  // keeps its own ID and is never a fallback destination for a new note.
  const key=target?.id.slice(5)??(known && !hasTopic(known.id) ? known.id : "reader-"+crypto.randomUUID());
  const prior=current.notes.find(n=>n.id===key);
  const topicId=target?.topicId??known?.id;
  const note:Notebook={...prior,id:key,title,subject:target?.subject??subject,topicId,concepts:prior?.concepts??"",ids:prior?.ids??[],
    updated:Date.now(),parts:[...prior?.parts??[],{id,heading,body}]};
  save({...current,notes:[note,...current.notes.filter(n=>n.id!==key)]});
  return {saved:true,title,created:!target};
}

// Serialize decisions so two quick saves both see the result of the preceding turn.
let noteQueue=Promise.resolve();
function saveTurn(turn:NoteTurn,connection:AbortSignal){
  const signal=AbortSignal.any([connection,AbortSignal.timeout(63_000)]);
  const task=noteQueue.then(async()=>navigator.locks ? await navigator.locks.request(key+":note",{signal},()=>writeNote(turn,signal)) : writeNote(turn,signal));
  noteQueue=task.then(()=>{},()=>{});
  return task;
}

// The socket has no generic HTTP or storage access. Only these explicit operations are accepted.
export async function companionAction(input:unknown,signal:AbortSignal){
  if(!isRecord(input))return invalid();
  if(input.op==="model"){
    if(isRecord(input.request) && input.request.mode==="annotate")return annotate(input.request,signal);
    if(isRecord(input.request) && input.request.mode==="note")return invalid();
    return readingModel(input.request,signal);
  }
  if(input.op==="note"){
    const {id,question,answer,topic}=input;
    if(!hasOnly(input,["op","id","question","answer","topic"]) || !validId(id) || !readable(question,2000) ||
      !readable(answer,2000) || !(topic==="" || readable(topic,180)))return invalid();
    return saveTurn({id,question,answer,topic},signal);
  }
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
    const note={...prior,...topic,subject,concepts,updated:Date.now(),ids:[...new Set([...(prior?.ids??[]),...ids])]};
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
