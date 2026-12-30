import { getNotebook, isConceptPlan, type ConceptSession } from "@/components/concept/store";
import { isPlan } from "@/components/derivation/state";
import { buildAtlas } from "@/lib/knowledge-atlas/graph";
import { readAtlasPlacement } from "@/lib/knowledge-atlas/placement";
import { studyDetails } from "@/lib/knowledge-atlas/study-options";
import { topicDetailLabels } from "@/lib/knowledge-atlas/topic-details";
import { standardTopic } from "@/lib/knowledge-atlas/topics";
import { readerOnly, type TopicMemory } from "@/lib/learning-agent/state";
import { loadPaper } from "@/components/derivation/paper";
import { scripts, scriptTitle } from "@/components/teach/store";
import type { SavedSession } from "@/components/why/library";
import { lessonSections, withAdditions } from "@/lib/whyboard/lecture";
import type { BookReply, ChapterOutline, ConceptSection } from "@/lib/whyboard/types";
import { isRecord, readable } from "@/lib/whyboard/validation";

export type Source={id:string;title:string;subject:string;sections:(ConceptSection & {sourceUrl?:string})[];work:ConceptSection[];href?:string;topicId?:string;updated?:number};
export const noteId=(topic:string)=>"note:"+topic;
export const noteHref=(id:string)=>"/library?note="+encodeURIComponent(id);
type Ordering={title:string; items:string[]; outline?:ChapterOutline};
export type Chapter=Ordering & {id:string;before?:Ordering;body?:string;pasted?:boolean};
export type Book={id:string;title:string;chapters:Chapter[];includeWork:boolean;format?:"article"|"chapters"};

const key="whyboard:books:v1";
let temporary:Book[]|undefined;
export function blankChapter():Chapter{return {id:crypto.randomUUID(),title:"",items:[]};}
export function blankBook():Book{return {id:crypto.randomUUID(),title:"",includeWork:false,chapters:[blankChapter()]};}

export function isOutline(value:unknown,items:string[]):value is ChapterOutline{
  if(!isRecord(value) || !readable(value.title,140) || !readable(value.introduction,2500) || !readable(value.summary,2500) ||
      !Array.isArray(value.order) || value.order.length!==items.length)return false;
  const remaining=new Set(items);
  return value.order.every(item=>isRecord(item) && typeof item.id==="string" && remaining.delete(item.id) && readable(item.lead,650));
}
/** Keep exactly one prior ordering, with no duplicated lesson text. */
export function applyOutline(chapter:Chapter,outline:ChapterOutline):Chapter{
  if(!isOutline(outline,chapter.items))return chapter;
  const {id,title,items,outline:previous}=chapter;
  return {id,title:outline.title,items:outline.order.map(item=>item.id),outline,before:{title,items,outline:previous}};
}
export function originalOrder({id,items,before}:Chapter):Chapter|undefined{
  if(!isRecord(before) || typeof before.title!=="string" || before.title.length>140 || !Array.isArray(before.items) ||
    before.items.length!==items.length || new Set(before.items).size!==items.length || !before.items.every(key=>items.includes(key)) ||
    (before.outline!==undefined && !isOutline(before.outline,before.items)))return;
  return {id,title:before.title,items:before.items,outline:before.outline};
}
function isChapter(value:unknown):value is Chapter{
  return isRecord(value) && readable(value.id,100) && typeof value.title==="string" && value.title.length<=140 &&
    Array.isArray(value.items) && value.items.every(id=>readable(id,220)) && new Set(value.items).size===value.items.length &&
    (value.outline===undefined || isOutline(value.outline,value.items));
}
export function isBook(value:unknown):value is Book{
  if(!isRecord(value) || !readable(value.id,100) || typeof value.title!=="string" || value.title.length>140 ||
    typeof value.includeWork!=="boolean" || !Array.isArray(value.chapters) || !value.chapters.length ||
    !value.chapters.every(isChapter) || new Set(value.chapters.map(item=>item.id)).size!==value.chapters.length)return false;
  if(value.format===undefined)return true;
  if(!readable(value.title,140) || !(value.format==="article" ? value.chapters.length===1 :
    value.format==="chapters" && value.chapters.length>=2 && value.chapters.length<=8))return false;
  return value.chapters.every(ch=>(value.format==="article" || readable(ch.title,140)) && readable(ch.body,24_000) &&
    (ch.pasted===undefined || typeof ch.pasted==="boolean") && (ch.items.length>0 || ch.pasted));
}
export function loadBooks():Book[]{
  if(temporary)return temporary;
  try{
    const raw:unknown=JSON.parse(localStorage.getItem(key)??"[]");
    if(Array.isArray(raw))return raw.filter(isBook);
  }catch{ /* A disabled store should not prevent local reading or printing. */ }
  return [];
}
export function saveBook(book:Book){
  const next=[book,...loadBooks().filter(item=>item.id!==book.id)];
  try{localStorage.setItem(key,JSON.stringify(next));temporary=undefined;return true;}
  catch{temporary=next;return false;}
}

/** Manual books use live references. Composed books keep their own text and link back to the originals. */
function sourceList(rows:(SavedSession|ConceptSession)[]):Source[]{
  const lessons:Source[]=rows.toSorted((a,b)=>b.updated-a.updated).map(({plan,sessionId,flow,updated,noteUpdated})=>{
    const notes=getNotebook(sessionId);
    const {paper}=loadPaper(plan,sessionId);
    const work:ConceptSection[]=[];
    if(paper.text.trim())work.push({id:"draft",title:"我的推导",body:paper.text});
    if(paper.feedback)work.push({id:"feedback",title:"推导反馈",body:paper.feedback});
    if(notes.draft.trim())work.push({id:"recall",title:"我的复述",body:notes.draft});
    if(notes.assessment)work.push({id:"review",title:"复述反馈",body:[notes.assessment.summary,...notes.assessment.missing].join("\n\n")});
    const extra=flow?.supplement;
    const companion="steps" in plan && isConceptPlan(plan.concept) ? plan.concept :
      (isConceptPlan(extra) || isPlan(extra)) && extra.question===plan.question ? extra : undefined;
    const sections=[...lessonSections(plan),...(companion ? lessonSections(companion) : [])];
    // Reading progress and review activity do not make an old note recent again.
    const edited=notes.revisions.reduce((time,r)=>Math.max(time,r.changes.at(-1)??0),noteUpdated??updated);
    return {id:sessionId,title:plan.title,subject:plan.subject,updated:edited,sections:withAdditions(sections,notes.revisions),work,
      href:"/learn?"+("steps" in plan?"session":"concept")+"="+encodeURIComponent(sessionId)};
  });
  const personal:Source[]=scripts().filter(doc=>doc.text.trim()).map(doc=>({
    id:"teach-"+doc.id,title:scriptTitle(doc),subject:"我的讲稿",sections:[{id:"talk",title:"我的讲稿",body:doc.text}],
    work:doc.prompts.filter(prompt=>prompt.summary).map(prompt=>({id:prompt.id,title:"讲稿追问",body:prompt.question+"\n\n"+prompt.summary})),
  }));
  return [...lessons,...personal];
}

/** Resolve topic aliases on each read. Saved books keep references, including pre-notebook session IDs. */
export function noteCatalog(sessions:(SavedSession|ConceptSession)[],memory:readonly TopicMemory[]){
  const originals=sourceList(sessions);
  const byId=new Map(originals.map(item=>[item.id,item]));
  const bySession=new Map(sessions.map(row=>[row.sessionId,row.plan]));
  const aliases=new Map<string,string>();
  const records=new Map<string,TopicMemory>();
  for(const record of memory){
    const id=standardTopic(record)?.id ?? record.topicId;
    records.set(id,record);
    for(const key of [record.topicId,...record.aliasIds??[]]) aliases.set(key,id);
  }
  // A reader classification alone must not manufacture a note (or prerequisite notes).
  const published=memory.filter(row=>!readerOnly(row));
  const nodes=new Map(buildAtlas(published).nodes.map(node=>[node.id,node]));
  const grouped=new Map<string,Source[]>();
  const personal:Source[]=[];
  for(const source of originals){
    const plan=bySession.get(source.id);
    if(!plan){personal.push(source);continue;}
    const placement=readAtlasPlacement(plan.atlas);
    const raw=placement?.studyFocus?.originalTopicId ?? (placement?.topicId.startsWith("pending-") ? placement.mergedIds[0] ?? placement.topicId : placement?.topicId)
      ?? (plan.source==="model" ? plan.title : plan.id);
    const id=aliases.get(raw) ?? standardTopic({topicId:raw,title:source.title})?.id ?? raw;
    const group=grouped.get(id) ?? [];
    group.push(source);
    grouped.set(id,group);
  }
  const rows:Source[]=[];
  for(const topicId of new Set([...grouped.keys(),...nodes.keys()])){
    const lessons=grouped.get(topicId) ?? [];
    const topic=nodes.get(topicId);
    const record=records.get(topicId);
    const title=topic?.title ?? lessons[0].title;
    const sections:ConceptSection[]=[];
    const seen=new Set<string>();
    function add(title:string,body?:string){
      if(typeof body!=="string" || !body.trim() || seen.has(body.trim()))return;
      seen.add(body.trim());
      sections.push({id:`section-${sections.length}`,title,body});
    }
    for(const lesson of lessons){
      const plan=bySession.get(lesson.id)!;
      add("概念速览",plan.overview);
      for(const part of lesson.sections)add(lessons.length>1 && lesson.title!==title ? `${lesson.title} · ${part.title}` : part.title,part.body);
    }
    if(!lessons.length && topic?.summary!==title && topic?.summary!==topic?.question)add("概念速览",topic?.summary);
    for(const part of studyDetails(record))add(part.originalTopicId ? part.label : topicDetailLabels[part.kind],part.body);
    for(const event of record?.events ?? [])if(event.kind==="imported" && !event.topicDetails?.length)add(event.materialName ?? "资料摘录",event.evidence);
    if(!sections.length){
      for(const event of record?.events ?? [])add(event.reviewPrompt ?? "学习记录",event.reviewAnswer);
      if(!sections.length)add("思考问题",topic?.question ?? `什么是${title}？`);
    }
    const id=noteId(topicId);
    const edited=lessons.reduce((at,lesson)=>Math.max(at,lesson.updated??0),0);
    const updated=record?.events.reduce((at,e)=>e.kind==="imported" ? Math.max(at,e.at) : at,edited) ?? edited;
    const note={id,title,topicId,subject:topic?.subject ?? lessons[0].subject,sections,updated,href:lessons[0]?.href,
      work:lessons.flatMap(lesson=>lesson.work.map(part=>({...part,id:lesson.id+":"+part.id})))};
    rows.push(note);
    byId.set(id,note);
    for(const lesson of lessons){
      byId.set(noteId(lesson.id),note);
      // Links saved while the graph was still being prepared must survive placement.
      byId.set(noteId("pending-"+bySession.get(lesson.id)!.id),note);
    }
  }
  for(const [key,id] of aliases){
    const source=byId.get(noteId(id));
    if(source)byId.set(noteId(key),source);
  }
  return {rows:[...rows,...personal],byId};
}

export function chapterTitle(chapter:Chapter,sources:Map<string,Source>){
  const explicit=chapter.title.trim();
  if(explicit && explicit!=="未命名章节")return explicit;
  const names=[...new Set(chapter.items.map(id=>sources.get(id)?.title).filter(Boolean))];
  if(!names.length)return chapter.items.length ? "待恢复的笔记" : "";
  return names.length===1 ? names[0]! : names.length===2 ? names.join("与") : `${names[0]}等 ${names.length} 个主题`;
}
export function chapterInput(sources:Source[],includeWork:boolean){
  const budget=Math.floor(36_000/Math.max(sources.length,1));
  return sources.map(source=>{
    const full=[...source.sections,...(includeWork?source.work:[])].map(s=>s.title+"\n"+s.body).join("\n\n");
    const cutoff=Math.floor(budget*.7);
    const text=full.length>budget ? full.slice(0,cutoff)+"\n…节选…\n"+full.slice(-(budget-cutoff-8)) : full;
    return {id:source.id,title:source.title,text};
  });
}

export function bookMaterials(sources:Source[],paste:string,includeWork:boolean){
  const rows=sources.map(source=>({ref:source.id,title:source.title.slice(0,180),text:
    [...source.sections,...(includeWork?source.work:[])].map(s=>s.title+"\n"+s.body).join("\n\n")}));
  if(paste.trim())rows.push({ref:"",title:"粘贴的笔记",text:paste.trim()});
  // Spend short notes' unused allowance on the longer ones before offering excerpts.
  let remaining=36_000;
  const caps=new Map<string,number>();
  rows.toSorted((a,b)=>a.text.length-b.text.length).forEach((row,i)=>{
    const cap=Math.min(row.text.length,Math.floor(remaining/(rows.length-i)));
    caps.set(row.ref,cap);remaining-=cap;
  });
  const refs=new Map<string,string>();
  const shortened:string[]=[];
  const lessons=rows.map(({ref,title,text},i)=>{
    const id=`item-${i}`,cap=caps.get(ref)!;
    refs.set(id,ref);
    if(text.length>cap){
      shortened.push(title);
      const mark="\n…节选…\n",head=Math.floor(cap*.65);
      text=text.slice(0,head)+mark+text.slice(head+mark.length-cap);
    }
    return {id,title,text};
  });
  return {lessons,refs,shortened};
}

export function composedBook(draft:BookReply,refs:Map<string,string>,divide:boolean,includeWork:boolean):Book{
  return {id:crypto.randomUUID(),title:draft.title,format:divide?"chapters":"article",includeWork,
    chapters:draft.parts.map(part=>{
      const sources=part.ids.map(id=>refs.get(id)!);
      return {id:crypto.randomUUID(),title:divide?part.title:"",body:part.body,items:sources.filter(Boolean),pasted:sources.includes("")};
    })};
}
export function move<T>(array:T[],index:number,direction:number){
  const next=array.slice();
  const destination=index+direction;
  if(index<0 || index>=array.length || destination<0 || destination>=array.length)return array;
  next.splice(destination,0,...next.splice(index,1));
  return next;
}
