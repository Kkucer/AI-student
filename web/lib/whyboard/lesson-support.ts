import type { AtlasCandidate } from "../knowledge-atlas/placement";
import type { ConceptPlan, LessonSupport, Plan, SupportField } from "./types";
import { isRecord, readable } from "./validation";

// Keep every title and subject, but bound the combined cost of optional summaries.
export function compactAtlasTopics(topics:AtlasCandidate[],titlesOnly=false) {
  const limit=titlesOnly ? 0 : Math.floor(6000/Math.max(1,topics.length));
  return topics.map(topic=>({...topic,summary:limit<16 || topic.summary===topic.title ? "" :
    topic.summary.slice(0,limit).replace(/[\uD800-\uDBFF]$/,"").trim()}));
}

export function isLessonSupport(value:unknown,missing:SupportField[]=[]):value is LessonSupport {
  const list=(items:unknown,count:number,size:number,key:SupportField)=>Array.isArray(items) && (items.length>0 || missing.includes(key)) &&
    items.length<=count && items.every(item=>readable(item,size));
  return isRecord(value) && list(value.suggestions,4,180,"suggestions") && list(value.links,6,60,"links") &&
    Array.isArray(value.prerequisiteNotes) && value.prerequisiteNotes.length<=6 &&
    value.prerequisiteNotes.every(note=>isRecord(note) && readable(note.title,80) && readable(note.body,800));
}

// Merge only generated fields into the latest plan, preserving quiz and proof state.
export function supportPatch(plan:Plan|ConceptPlan,subject:string,{suggestions,links,prerequisiteNotes}:LessonSupport){
  const common={subject,suggestions,links,prerequisiteNotes};
  const concept={...common,prerequisites:prerequisiteNotes.map(note=>note.title)};
  if (!("steps" in plan)) return concept;
  return plan.concept ? {...common,concept:{...plan.concept,...concept}} : common;
}
