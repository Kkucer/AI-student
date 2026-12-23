import { readGuide } from "./guide";
import type { ConceptPlan, Plan } from "./types";

/** The saved lesson is independent of notebooks, chat, files, attempts and atlas history. */
export function lessonSnapshot(plan:Plan|ConceptPlan,joins:string[]=[]) {
  const concept="steps" in plan ? plan.concept : plan;
  const guide=readGuide(plan.guide);
  return {
    question:plan.question,title:plan.title,subject:plan.subject,suggestions:plan.suggestions,links:plan.links ?? [],
    ...(guide && {guide}),
    ...("steps" in plan && {
      answer:plan.answer,
      steps:plan.steps.map(({id,title,hint,conclusion,result})=>({id,title,hint,conclusion,result})),
      joins:[...new Set(joins)].filter(id=>plan.steps.some(step=>step.id===id)),
    }),
    ...(concept && {
      sections:concept.sections.map(({id,title,body})=>({id,title,body})),
      prerequisiteNotes:(concept.prerequisiteNotes ?? []).map(({title,body})=>({title,body})),
    }),
  };
}
