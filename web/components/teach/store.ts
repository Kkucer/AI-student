import type { Challenge, ListenReply } from "@/lib/whyboard/types";
import { proofLimit } from "@/lib/whyboard/free-proof";
import { isRecord, readable } from "@/lib/whyboard/validation";

export type Prompt=Challenge & {id:string;state:"open"|"later"|"resolved";summary?:string;answer?:string;review?:boolean};
export type Script={id:string;title:string;text:string;updated:number;prompts:Prompt[];topicId?:string;subject?:string};

const prefix="whyboard:teach:v1:";
const temporary=new Map<string,Script>();
export function newScript(title="",topicId?:string,subject?:string):Script{
  return {id:crypto.randomUUID(),title:title.trim().slice(0,180),text:"",updated:0,prompts:[],topicId,subject};
}
function isChallenge(value:unknown):value is Challenge & Record<string,unknown>{
  return isRecord(value) && (value.reason==="gap" || value.reason==="method" || value.reason==="bridge" || value.reason==="condition") &&
    readable(value.quote,420) && readable(value.question,480) && readable(value.hint,450);
}
function isPrompt(value:unknown):value is Prompt{
  return isRecord(value) && isChallenge(value) && readable(value.id,80) &&
    (value.state==="open" || value.state==="later" || value.state==="resolved") &&
    (value.summary===undefined || readable(value.summary,700)) && (value.answer===undefined || readable(value.answer,420));
}
export function readListening(value:unknown,text:string):ListenReply {
  if(isRecord(value)){
    if(value.kind==="quiet")return {kind:"quiet"};
    if(value.kind==="challenge" && isChallenge(value) && text.includes(value.quote))return {...value,kind:"challenge"};
    if(value.kind==="resolved" && readable(value.quote,420) && text.includes(value.quote) && readable(value.summary,700))
      return {kind:"resolved",quote:value.quote,summary:value.summary};
  }
  throw new Error("没有收到与这段讲稿对应的反馈。");
}
export function scripts(){
  const all=new Map<string,Script>();
  try{
    for(const key of Object.keys(localStorage).filter(key=>key.startsWith(prefix))){
      try {
        const doc:unknown=JSON.parse(localStorage.getItem(key)??"null");
        if(!isRecord(doc) || !readable(doc.id,80) || key!==prefix+doc.id || typeof doc.updated!=="number" || !Number.isSafeInteger(doc.updated) || doc.updated<0 || doc.updated>8.64e15 ||
          typeof doc.text!=="string" || doc.text.length>proofLimit || typeof doc.title!=="string" || doc.title.length>180 ||
          !Array.isArray(doc.prompts))continue;
        all.set(doc.id,{id:doc.id,title:doc.title,text:doc.text,updated:doc.updated,prompts:doc.prompts.filter(isPrompt),
          topicId:readable(doc.topicId,200)?doc.topicId:undefined,subject:readable(doc.subject,80)?doc.subject:undefined});
      }catch{ /* Leave an unreadable draft untouched. */ }
    }
  }catch{ /* Storage can be disabled. */ }
  for(const [id,doc] of temporary)all.set(id,doc);
  return [...all.values()].sort((a,b)=>b.updated-a.updated);
}
export function saveScript(doc:Script){
  try {
    localStorage.setItem(prefix+doc.id,JSON.stringify(doc));
    temporary.delete(doc.id);
    return true;
  }catch{
    temporary.set(doc.id,doc);
    return false;
  }
}
export const scriptTitle=(doc:Script)=>doc.title.trim() || doc.text.trim().split("\n")[0].slice(0,60) || "未命名讲稿";
