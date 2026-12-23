import { mathRanges } from "../markdown-math";
import { markdownBlocks } from "../markdown-blocks";
import type { Addition, ConceptPlan, ConceptSection, Plan } from "./types";
import { isRecord, readable } from "./validation";

export type Revision=Addition & {messageId:string;changes:number[]};
export const included=(revision:Revision)=>revision.changes.length%2===1;
export function isAddition(value:unknown):value is Addition{
  return isRecord(value) && readable(value.sectionId,100) && typeof value.paragraph==="number" &&
    Number.isSafeInteger(value.paragraph) && value.paragraph>=1 && readable(value.excerpt,360) && readable(value.body,2600);
}
export function isRevision(value:unknown):value is Revision{
  return isRecord(value) && readable(value.messageId,160) && Array.isArray(value.changes) && value.changes.length>0 &&
    value.changes.every(time=>Number.isSafeInteger(time) && time>0 && time<=8.64e15) && isAddition(value);
}
export function lessonSections(plan:Plan|ConceptPlan):ConceptSection[]{
  return "steps" in plan ? [{id:"answer",title:"完整推导",body:plan.answer || plan.steps.map(step=>step.result).join("\n\n")}] : plan.sections;
}
type Quote = {sectionId:string;quote:string;at?:number};
export type FormulaReference = {
  label:string;
  targets:{sectionId:string;start:number}[];
  context:string;
};

/** Use exact source positions, so two identical formulas can have different references. */
export function formulaReference(sections:ConceptSection[],passage:Quote):FormulaReference|undefined {
  const from=sections.findIndex(s=>s.id===passage.sectionId);
  if(from<0 || !passage.quote)return;
  const body=sections.slice(from).map(s=>s.body).join("\n\n");
  const offset=passage.at;
  const start=typeof offset==="number" && Number.isSafeInteger(offset) && offset>=0 && body.startsWith(passage.quote,offset)
    ? offset : body.indexOf(passage.quote);
  if(start<0 || start>=sections[from].body.length)return;
  const end=start+passage.quote.length;
  let count=0;
  let base=0;
  const targets:FormulaReference["targets"]=[];
  const numbers:number[]=[];
  for(const [index,section] of sections.entries()){
    if(base>=end)break;
    for(const math of mathRanges(section.body)){
      if(math.display)count++;
      if(index<from || base+math.start<start || base+math.end>end)continue;
      targets.push({sectionId:section.id,start:math.start});
      if(math.display)numbers.push(count);
    }
    if(index>=from)base+=section.body.length+2;
  }
  if(!targets.length)return;
  const label=numbers.length>1 ? "公式 ("+numbers[0]+") 至 ("+numbers.at(-1)+")" :
    numbers.length ? "公式 ("+numbers[0]+")" : "行内公式";
  // The model already receives the quote. A little surrounding prose disambiguates repeats.
  const before=body.slice(Math.max(0,start-150),start).trim();
  const after=body.slice(end,end+150).trim();
  return {label,targets,context:[sections[from].title,label,before && "上文摘录\n"+before,after && "下文摘录\n"+after].filter(Boolean).join("\n")};
}

export function paragraphs(body:string){
  return markdownBlocks(body).map(block=>({...block,text:body.slice(block.start,block.end).trim()})).filter(block=>block.text);
}
export const excerptOf=(text:string)=>text.slice(-360).trim();

/** All offsets refer to the immutable original. Undoing one insertion never repositions the others. */
export function withAdditions(sections:ConceptSection[],revisions:Revision[]){
  if(!revisions.some(included))return sections;
  return sections.map(section=>{
    const active=revisions.filter(item=>item.sectionId===section.id && included(item));
    if(!active.length)return section;
    const blocks=paragraphs(section.body);
    const additions=new Map<number,string[]>();
    for(const item of active){
      const block=blocks[item.paragraph-1];
      if(!block || excerptOf(block.text)!==item.excerpt)continue;
      const end=block.end;
      additions.set(end,[...additions.get(end)??[],item.body]);
    }
    let body=section.body;
    for(const [offset,items] of [...additions].sort(([a],[b])=>b-a)){
      const left=body.slice(0,offset),right=body.slice(offset);
      body=left+(left.endsWith("\n\n")?"":"\n\n")+items.join("\n\n")+(right?"\n\n":"")+right;
    }
    return {...section,body};
  });
}
