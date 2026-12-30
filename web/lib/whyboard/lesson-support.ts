import type { ConceptPlan, LessonSupport, Plan } from "./types";
import { isRecord, readable } from "./validation";

export function isLessonSupport(value:unknown):value is LessonSupport {
  const list=(items:unknown,count:number,size:number)=>Array.isArray(items) && items.length>0 &&
    items.length<=count && items.every(item=>readable(item,size));
  return isRecord(value) && list(value.suggestions,4,180) && list(value.links,6,60) &&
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
