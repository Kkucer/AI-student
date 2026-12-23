import { attachmentCount, attachmentTextLimitForName, type ReadyStudyAttachment, type StudyMaterial } from "@/lib/whyboard/attachments";
import { locateFindings, type ProofReading } from "@/lib/whyboard/free-proof";
import type { ConceptPlan, Plan } from "@/lib/whyboard/types";
import { isRecord } from "@/lib/whyboard/validation";
import { deskKey, restoreDesk } from "./state";

export type Paper = ProofReading & {text:string; auto:boolean; feedback?:string};
export const paperKey=(sessionId:string)=>"whyboard:desk:v2:"+sessionId;

function storedFile(value:unknown):value is ReadyStudyAttachment {
  return isRecord(value) && value.status==="ready" && typeof value.id==="string" &&
    typeof value.name==="string" && !!value.name.trim() && value.name.length<=160 &&
    typeof value.text==="string" && !!value.text.trim() && value.text.length<=attachmentTextLimitForName(value.name) &&
    (value.notice===undefined || typeof value.notice==="string");
}

export function loadPaper(plan:Plan|ConceptPlan,sessionId:string,auto=true) {
  const empty:Paper={text:"",auto,conclusions:[],complete:false};
  try {
    const data=localStorage.getItem(paperKey(sessionId));
    const saved:unknown=data && JSON.parse(data);
    if (isRecord(saved) && saved.rootId===plan.id && typeof saved.text==="string" && Array.isArray(saved.conclusions)) {
      const files=Array.isArray(saved.files) ? saved.files.filter(storedFile).slice(0,attachmentCount) : [];
      const conclusions=locateFindings(saved.conclusions,saved.text,files).map(item=>item.quote);
      const paper:Paper={text:saved.text,auto:saved.auto!==false,conclusions,complete:saved.complete===true && conclusions.length>0,
        feedback:typeof saved.feedback==="string" ? saved.feedback : undefined};
      return {paper,files};
    }
    // Never overwrite the old step notebook, or fill the paper with reference solutions.
    if(!("steps" in plan))return {paper:empty,files:[]};
    const legacy=restoreDesk(plan,localStorage.getItem(deskKey(sessionId)));
    const lines=legacy.plan.steps.flatMap(step=>{
      const draft=legacy.drafts[step.id];
      const proof=legacy.proofs[step.id]?.text;
      return draft?.trim() ? [draft] : proof?.trim() ? [proof] : [];
    });
    const files=legacy.files.slice(0,attachmentCount).map(file=>({...file,scope:undefined}));
    for (const item of legacy.files.slice(attachmentCount)) lines.push(item.text);
    return {paper:{...empty,text:lines.join("\n")},files,legacy};
  } catch {
    return {paper:empty,files:[]};
  }
}

/** Editing an assumption can invalidate everything below it. Keep only unchanged, completed lines. */
export function editPaper(paper:Paper,text:string,materials:StudyMaterial[]):Paper {
  if (paper.text===text) return paper;
  if (paper.text.trimEnd()===text.trimEnd()) return {...paper,text};
  let i=0;
  while (i<Math.min(text.length,paper.text.length) && paper.text[i]===text[i]) i++;
  const end=i===paper.text.length && text[i]==="\n" ? i : i===0 ? 0 : text.lastIndexOf("\n",i-1)+1;
  const retained=locateFindings(paper.conclusions,paper.text,materials)
    .filter(item=>item.file!==undefined || item.end<=end);
  return {...paper,text,feedback:undefined,complete:false,
    conclusions:retained.map(item=>item.quote)};
}

export function hasLineBreak(before:string,after:string,position:number,inputType?:string) {
  if (before.trimEnd()===after.trimEnd() && before.endsWith("\n")) return false;
  if (inputType==="insertLineBreak" || inputType==="insertParagraph") return !!after.slice(0,position-1).split("\n").at(-1)?.trim();
  if (inputType==="historyUndo" || inputType==="historyRedo" || inputType?.startsWith("delete")) return false;
  // A multiline paste may replace just as many lines. Ignore unchanged line breaks on either side.
  if (!after.includes("\n") || !after.trim()) return false;
  let start=0;
  while (start<Math.min(before.length,after.length) && before[start]===after[start]) start++;
  let end=after.length;
  let oldEnd=before.length;
  while (end>start && oldEnd>start && before[oldEnd-1]===after[end-1]) {end--;oldEnd--;}
  return after.slice(start,end).includes("\n");
}
