import "server-only";
import { randomUUID } from "node:crypto";
import { standardSubject } from "../knowledge-atlas/topics";
import { readGuide } from "./guide";
import type { ConceptPlan, Plan } from "./types";
import { BoardError, hasOnly, isRecord, readable } from "./validation";

type Restored = {kind:"concept";plan:ConceptPlan} | {kind:"derivation";plan:Plan;joins:string[]};
function invalid():never {
  throw new BoardError(400,"这份本地讲解缺少必要内容，无法恢复。原记录已保留，请重新提交问题。");
}
function text(value:unknown,limit:number) {
  if (!readable(value,limit) || /!\[|<\s*\/?\s*(?:img|iframe|script|object|svg|video|audio)\b/i.test(value)) return invalid();
  return value;
}
function array(value:unknown,min:number,max:number):unknown[] {
  if (!Array.isArray(value) || value.length<min || value.length>max) return invalid();
  return value;
}

/** Only accept lesson content. A saved ID cannot be used to find, replace or claim a server session. */
export function restoreLesson(input:Record<string,unknown>):Restored {
  if (!hasOnly(input,["question","title","subject","suggestions","links","answer","steps","joins","sections","prerequisiteNotes","guide"]) ||
      !readable(input.question,2000)) return invalid();
  const guide=readGuide(input.guide);
  if (input.guide!==undefined && !guide) return invalid();
  const common={
    id:(input.steps===undefined ? "concept-model-" : "model-")+randomUUID(),
    source:"model" as const,question:input.question,title:text(input.title,80),subject:standardSubject(text(input.subject,80)),
    // A verified lecture is resumable even if background enrichment failed.
    suggestions:array(input.suggestions,0,4).map(value=>text(value,180)),
    links:array(input.links,0,6).map(value=>text(value,60)),
  };
  let concept:ConceptPlan|undefined;
  if (input.sections!==undefined) {
    const sections=array(input.sections,2,7).map((item,index)=>{
      if (!isRecord(item) || !hasOnly(item,["id","title","body"]) || item.id!=="s"+(index+1)) return invalid();
      return {id:item.id,title:text(item.title,80),body:text(item.body,2600)};
    });
    const prerequisiteNotes=array(input.prerequisiteNotes,0,6).map(item=>{
      if (!isRecord(item) || !hasOnly(item,["title","body"])) return invalid();
      return {title:text(item.title,80),body:text(item.body,800)};
    });
    concept={...common,sections,prerequisiteNotes,prerequisites:prerequisiteNotes.map(note=>note.title)};
  } else if (input.prerequisiteNotes!==undefined) return invalid();
  if (input.steps===undefined) {
    if (!concept || input.answer!==undefined || input.joins!==undefined) return invalid();
    return {kind:"concept",plan:{...concept,guide}};
  }
  // A valid alternative proof may be longer than the original and contain server-generated branch IDs.
  const ids=new Set<string>();
  const steps=array(input.steps,0,16).map(item=>{
    if (!isRecord(item) || !hasOnly(item,["id","title","hint","result","conclusion"]) ||
        typeof item.id!=="string" || !/^(?:s[1-8]|b-[0-9a-f-]{36})$/.test(item.id) || ids.has(item.id)) return invalid();
    ids.add(item.id);
    return {id:item.id,title:text(item.title,80),hint:text(item.hint,800),result:text(item.result,1600),
      ...(item.conclusion!==undefined && {conclusion:text(item.conclusion,600)})};
  });
  const joins=array(input.joins,0,steps.length).map(id=>typeof id==="string" && ids.has(id) ? id : invalid());
  if (steps.length===1 || new Set(joins).size!==joins.length) return invalid();
  return {kind:"derivation",plan:{...common,steps,answer:text(input.answer,26_000),concept,guide},joins};
}
