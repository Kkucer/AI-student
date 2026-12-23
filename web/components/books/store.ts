import { getNotebook, type ConceptSession } from "@/components/concept/store";
import { loadPaper } from "@/components/derivation/paper";
import { scripts, scriptTitle } from "@/components/teach/store";
import type { SavedSession } from "@/components/why/library";
import { lessonSections, withAdditions } from "@/lib/whyboard/lecture";
import type { ChapterOutline, ConceptSection } from "@/lib/whyboard/types";
import { isRecord, readable } from "@/lib/whyboard/validation";

export type Source={id:string;title:string;subject:string;sections:ConceptSection[];work:ConceptSection[];href?:string};
type Ordering={title:string; items:string[]; outline?:ChapterOutline};
export type Chapter=Ordering & {id:string;before?:Ordering};
export type Book={id:string;title:string;chapters:Chapter[];includeWork:boolean};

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
    Array.isArray(value.items) && value.items.every(id=>readable(id,100)) && new Set(value.items).size===value.items.length &&
    (value.outline===undefined || isOutline(value.outline,value.items));
}
function isBook(value:unknown):value is Book{
  return isRecord(value) && readable(value.id,100) && typeof value.title==="string" && value.title.length<=140 &&
    typeof value.includeWork==="boolean" && Array.isArray(value.chapters) && value.chapters.length>0 &&
    value.chapters.every(isChapter) && new Set(value.chapters.map(item=>item.id)).size===value.chapters.length;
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

/** Books store links to original work, never a second, stale copy of a long solution. */
export function sourceList(rows:(SavedSession|ConceptSession)[]):Source[]{
  const lessons:Source[]=rows.toSorted((a,b)=>b.updated-a.updated).map(({plan,sessionId})=>{
    const notes=getNotebook(sessionId);
    const {paper}=loadPaper(plan,sessionId);
    const work:ConceptSection[]=[];
    if(paper.text.trim())work.push({id:"draft",title:"我的推导",body:paper.text});
    if(paper.feedback)work.push({id:"feedback",title:"推导反馈",body:paper.feedback});
    if(notes.draft.trim())work.push({id:"recall",title:"我的复述",body:notes.draft});
    if(notes.assessment)work.push({id:"review",title:"复述反馈",body:[notes.assessment.summary,...notes.assessment.missing].join("\n\n")});
    return {id:sessionId,title:plan.title,subject:plan.subject,sections:withAdditions(lessonSections(plan),notes.revisions),work,
      href:"/learn?"+("steps" in plan?"session":"concept")+"="+encodeURIComponent(sessionId)};
  });
  const personal:Source[]=scripts().filter(doc=>doc.text.trim()).map(doc=>({
    id:"teach-"+doc.id,title:scriptTitle(doc),subject:"我的讲稿",sections:[{id:"talk",title:"我的讲稿",body:doc.text}],
    work:doc.prompts.filter(prompt=>prompt.summary).map(prompt=>({id:prompt.id,title:"讲稿追问",body:prompt.question+"\n\n"+prompt.summary})),
  }));
  return [...lessons,...personal];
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
export function move<T>(array:T[],index:number,direction:number){
  const next=array.slice();
  const destination=index+direction;
  if(index<0 || index>=array.length || destination<0 || destination>=array.length)return array;
  next.splice(destination,0,...next.splice(index,1));
  return next;
}
