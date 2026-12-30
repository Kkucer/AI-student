import { isRecord } from "@/lib/whyboard/validation";
import { isNoteTopic } from "@/lib/whyboard/book";
import { chapterTitle, loadBooks, type Source } from "./store";

export type Remark={id:string;quote:string;text:string};
export type NoteText={title:string;body:string;subject?:string;sourceTopics?:string[];topic?:Source["topic"]};
export type PersonalNote={id:string;updated:number;content?:NoteText;remarks:Remark[]};
const prefix="whyboard:markdown:v1:";
const changed="whyboard-markdown-changed";
export const personalChange=changed;

function valid(value:unknown):value is PersonalNote{
  if(!isRecord(value) || typeof value.id!=="string" || !value.id || typeof value.updated!=="number" || !Array.isArray(value.remarks))return false;
  const {content}=value;
  if(content!==undefined && !(isRecord(content) && typeof content.title==="string" && content.title.trim() &&
    typeof content.body==="string" && content.body.trim() && (content.subject===undefined || typeof content.subject==="string") &&
    (content.topic===undefined || isNoteTopic(content.topic)) &&
    (content.sourceTopics===undefined || (Array.isArray(content.sourceTopics) && content.sourceTopics.every(id=>typeof id==="string")))))return false;
  return value.remarks.every(item=>isRecord(item) && typeof item.id==="string" && typeof item.quote==="string" && typeof item.text==="string");
}

// Project legacy books as notes without rewriting or duplicating the saved collection.
function legacyNotes(byId:Map<string,Source>){
  const rows:Source[]=[];
  for(const book of loadBooks()){
    const id="archive:"+book.id;
    if(byId.has(id))continue;
    const parts:string[]=[],work:Source["work"]=[],topics=new Set<string>();
    for(const chapter of book.chapters){
      if(!book.format && !chapter.items.length)continue;
      if(book.format!=="article")parts.push("## "+chapterTitle(chapter,byId));
      if(book.format)parts.push(chapter.body!);
      else if(chapter.outline)parts.push(chapter.outline.introduction);
      for(const key of chapter.items){
        const row=byId.get(key);
        if(row?.topicId)topics.add(row.topicId);
        if(book.format)continue;
        if(!row){parts.push("原笔记暂不可用");continue;}
        parts.push("### "+row.title);
        const lead=chapter.outline?.order.find(item=>item.id===key)?.lead;
        if(lead)parts.push(lead);
        for(const s of row.sections){if(row.sections.length>1)parts.push("#### "+s.title);parts.push(s.body);}
        if(book.includeWork)for(const s of row.work)work.push({...s,id:String(work.length),title:row.title+" · "+s.title});
      }
      if(!book.format && chapter.outline)parts.push("### 本章小结",chapter.outline.summary);
    }
    if(!parts.length)continue;
    const source:Source={id,title:book.title.trim()||"未命名笔记",subject:"整理笔记",sourceTopics:[...topics],work,
      sections:[{id:"markdown",title:"正文",body:parts.join("\n\n")}]};
    rows.push(source);byId.set(id,source);
  }
  return rows;
}

// A comment on a live lecture must not take a snapshot of its body.
export function personalNotes(catalog:{rows:Source[];byId:Map<string,Source>}){
  const personal=new Map<string,PersonalNote>(),originals=new Map<string,Source>();
  const created:Source[]=[];
  const archived=legacyNotes(catalog.byId);
  try{
    for(const key of Object.keys(localStorage)){
      if(!key.startsWith(prefix))continue;
      let item:unknown;
      try{item=JSON.parse(localStorage.getItem(key)??"null");}catch{continue;}
      if(!valid(item) || key!==prefix+item.id)continue;
      const original=catalog.byId.get(item.id);
      if(!original && !item.content)continue;
      const id=original?.id??item.id;
      if((personal.get(id)?.updated??-1)>item.updated)continue;
      personal.set(id,item);
    }
  }catch{ /* The original notebook remains readable without browser storage. */ }
  const replacements=new Map<Source,Source>();
  for(const [id,item] of personal){
    const original=catalog.byId.get(id);
    if(!item.content && !original)continue;
    const source:Source={subject:"整理笔记",work:[],...original,id,title:item.content?.title??original!.title,
      updated:Math.max(item.updated,original?.updated??0),sourceTopics:item.content?.sourceTopics??original?.sourceTopics,topic:item.content?.topic,
      sections:item.content?[{id:"markdown",title:"正文",body:item.content.body}]:original!.sections};
    if(item.content?.subject)source.subject=item.content.subject;
    if(original){if(item.content)originals.set(id,original);replacements.set(original,source);}
    else {created.push(source);catalog.byId.set(id,source);}
  }
  for(const [key,source] of catalog.byId){
    const edit=replacements.get(source);
    if(edit)catalog.byId.set(key,edit);
  }
  const rows=[...created,...[...catalog.rows,...archived].map(s=>replacements.get(s)??s)];
  rows.sort((a,b)=>(b.updated??0)-(a.updated??0));
  return {personal,originals,byId:catalog.byId,rows};
}

export function savePersonal(id:string,previous:PersonalNote|undefined,content:NoteText|undefined,remarks:Remark[]){
  const key=prefix+id;
  try{
    const stored=localStorage.getItem(key);
    if(stored!== (previous ? JSON.stringify(previous) : null))return "笔记已在其他窗口修改，请先导出当前内容，再重新打开。";
    if(!content && !remarks.length)localStorage.removeItem(key);
    else localStorage.setItem(key,JSON.stringify({id,updated:Date.now(),content,remarks}));
    window.dispatchEvent(new Event(changed));
    return "";
  }catch{return "本机无法保存，请先导出 Markdown 留存，并检查存储空间。";}
}

export function noteText(source:Source):NoteText{
  const body=source.sections.map(section=>[
    source.sections.length>1?`## ${section.title}`:"",section.body,
    section.sourceUrl && /^https?:\/\//i.test(section.sourceUrl)?`[查看原文](<${section.sourceUrl}>)`:"",
  ].filter(Boolean).join("\n\n")).join("\n\n");
  return {title:source.title,body,subject:source.subject,sourceTopics:source.sourceTopics,topic:source.topic};
}

export function downloadNote(note:NoteText,remarks:Remark[],work:Source["work"]=[]){
  const parts=[`# ${note.title}`,note.body,...work.map(s=>`## ${s.title}\n\n${s.body}`)];
  if(remarks.length){
    parts.push("## 我的批注");
    for(const item of remarks){
      if(item.quote)parts.push(item.quote.split("\n").map(line=>"> "+line).join("\n"));
      parts.push(item.text);
    }
  }
  const url=URL.createObjectURL(new Blob([parts.join("\n\n")+"\n"],{type:"text/markdown;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=url;
  link.download=(note.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_").trim().slice(0,72)||"笔记")+".md";
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30_000);
}
