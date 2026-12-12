import { randomUUID } from "node:crypto";
import { normalizeMarkdownMath } from "../markdown-math";
import type { AtlasCandidate } from "../knowledge-atlas/placement";
import { standardSubject, subjectChoices } from "../knowledge-atlas/topics";
import { prerequisiteMistakeSchema, readPrerequisiteMistakes } from "./prerequisite-mistakes";
import type { ConceptAnnotation, GradeReply, StartReply, Step, StudyMode } from "./types";
import { BoardError, hasOnly, isRecord, readable } from "./validation";

const string = {type:"string"};
export const object = (properties:Record<string,object>) => ({type:"object",properties,required:Object.keys(properties),additionalProperties:false});
const array = (items:object) => ({type:"array",items});
const select = (...values:string[]) => ({type:"string",enum:values});
const pair = object({title:string,body:string});
const draftSchema = object({title:string,hint:string,result:string,conclusion:string});
export const startSchema = object({kind:select("derivation","concept"),message:string,title:string,subject:select(...subjectChoices),steps:array(draftSchema),answer:string,prerequisites:array(pair),sections:array(pair),suggestions:array(string),links:array(string)});
export const checkSchema = object({decision:select("retry","match","branch"),message:string,targetStepId:string,branchSteps:array(draftSchema),prerequisiteMistakes:prerequisiteMistakeSchema});
export const askSchema = object({message:string});
// The provider selects a verbatim excerpt by occurrence. JavaScript calculates reliable UTF-16 offsets.
const correction = object({quote:string,occurrence:{type:"integer"},comment:string});
export const gradeSchema = object({passed:{type:"boolean"},summary:string,annotations:array(correction),missing:array(string),prerequisiteMistakes:prerequisiteMistakeSchema});

export function invalidOutput(detail="模型回复没有通过内容核对"): never {
  throw new BoardError(502,detail+"。当前内容已保留，可以重新提交。");
}
export function outputText(value:unknown,max:number,label?:string):string {
  if (!readable(value,max) || /!\[|<\s*\/?\s*(?:img|iframe|script|object|svg|video|audio)\b/i.test(value)) {
    return invalidOutput(label && `模型返回的${label}为空、过长或格式无效`);
  }
  return value.trim();
}
export function outputMarkdown(value:unknown,max:number,label?:string):string {
  return normalizeMarkdownMath(outputText(value,max,label),true);
}
function list(value:unknown,min:number,max:number,limit:number) {
  if (!Array.isArray(value) || value.length<min || value.length>max) return invalidOutput();
  const result=value.map(item=>outputText(item,limit));
  if (new Set(result).size!==result.length) return invalidOutput();
  return result;
}
function fields(value:unknown,min:number,max:number,bodyLimit:number) {
  if (!Array.isArray(value) || value.length<min || value.length>max) return invalidOutput();
  const result=value.map(entry=>{
    if (!isRecord(entry) || !hasOnly(entry,["title","body"])) return invalidOutput();
    return {title:outputText(entry.title,80),body:outputMarkdown(entry.body,bodyLimit)};
  });
  if (new Set(result.map(item=>item.title)).size!==result.length) return invalidOutput();
  return result;
}
const formulaToken = /\$\$([^$]+)\$\$|\$([^$\r\n]+)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;
const formulaJoin = /^(?:[,，、;；]|且|并且|并|与|和|或|以及)?$/;

function stepConclusion(value:unknown,label:string) {
  const text=outputText(value,320,label);
  const invalid=()=>invalidOutput(`模型返回的${label}没有写成简短公式`);
  if (/首先|然后|代入|令其|两边同|化简得到|由此可知/.test(text)) return invalid();
  const parts:string[]=[];
  let end=0;
  for (const match of text.matchAll(formulaToken)) {
    const gap=text.slice(end,match.index).trim();
    const body=(match[1] ?? match[2] ?? match[3] ?? match[4]).trim();
    if (!body || body.includes("$") || (parts.length ? !formulaJoin.test(gap) : !!gap)) return invalid();
    if (parts.length) parts.push(/\p{Script=Han}/u.test(gap) ? `\\quad\\text{${gap}}\\quad ` : "\\qquad ");
    parts.push(body.replace(/\s*\r?\n\s*/g," "));
    end=match.index+match[0].length;
  }
  if (!parts.length || !/^[。．.]?$/.test(text.slice(end).trim())) return invalid();
  return "$"+parts.join("")+"$";
}

export function parseDrafts(value:unknown,min:number,max:number):Omit<Step,"id">[] {
  if (!Array.isArray(value) || value.length<min || value.length>max) return invalidOutput(`模型返回的推导步骤数量应为 ${min}–${max} 步`);
  const result=value.map((step,index)=>{
    const label=`第 ${index+1} 步的`;
    if (!isRecord(step) || !hasOnly(step,["title","hint","result","conclusion"])) return invalidOutput(`模型返回的第 ${index+1} 步内容不完整`);
    const hint=outputMarkdown(step.hint,600,label+"提示");
    if (/[？?]/.test(hint)) return invalidOutput(`模型把第 ${index+1} 步的提示写成了疑问句`);
    return {title:outputText(step.title,80,label+"标题"),hint,result:outputMarkdown(step.result,1200,label+"讲解"),
      conclusion:stepConclusion(step.conclusion,label+"结论")};
  });
  if (new Set(result.map(step=>step.result)).size!==result.length) return invalidOutput("模型重复给出了同一个推导步骤");
  return result;
}
export function parseStart(raw:unknown,question:string,mode:StudyMode):StartReply {
  if (!isRecord(raw) || !hasOnly(raw,Object.keys(startSchema.properties)) || !Array.isArray(raw.steps) || !Array.isArray(raw.sections) || !Array.isArray(raw.prerequisites)) return invalidOutput();
  if (mode!=="auto" && raw.kind!==mode) return invalidOutput("模型返回的学习类型与所选模式不一致");
  const common={question,title:outputText(raw.title,80),subject:standardSubject(outputText(raw.subject,60)),source:"model" as const,suggestions:list(raw.suggestions,1,4,180),links:list(raw.links,1,6,60)};
  if (raw.kind==="concept" && !raw.steps.length && raw.answer==="") {
    const prerequisiteNotes=fields(raw.prerequisites,0,6,600);
    return {kind:"concept",message:outputMarkdown(raw.message,2000),plan:{...common,id:`concept-model-${randomUUID()}`,prerequisites:prerequisiteNotes.map(note=>note.title),prerequisiteNotes,sections:fields(raw.sections,2,7,2200).map((section,i)=>({...section,id:`s${i+1}`}))}};
  }
  // Some providers populate fields for the other learning mode as extra context.
  // Derivation only exposes its validated steps and final answer.
  if (raw.kind!=="derivation" || typeof raw.message!=="string") return invalidOutput("模型没有返回完整的推导计划");
  return {kind:"derivation",plan:{...common,id:`model-${randomUUID()}`,steps:parseDrafts(raw.steps,2,8).map((step,i)=>({...step,id:`s${i+1}`})),answer:outputMarkdown(raw.answer,5000,"完整推导")}};
}
function locateOccurrence(source:string,quote:string,occurrence:number) {
  let cursor=0;
  for (let i=0;i<=occurrence;i++) {
    const found=source.indexOf(quote,cursor);
    if (found<0) return invalidOutput();
    if (i===occurrence) return found;
    cursor=found+quote.length;
  }
  return invalidOutput();
}
export function parseGrade(raw:unknown,source:string,prerequisites:AtlasCandidate[]=[]):GradeReply {
  if (!isRecord(raw) || !hasOnly(raw,Object.keys(gradeSchema.properties)) || typeof raw.passed!=="boolean" || !Array.isArray(raw.annotations) || raw.annotations.length>8) return invalidOutput();
  const missing=list(raw.missing,0,8,320).map(text=>normalizeMarkdownMath(text,true));
  const annotations:ConceptAnnotation[]=[];
  for (const mark of raw.annotations) {
    if (!isRecord(mark) || !hasOnly(mark,["quote","occurrence","comment"]) || !readable(mark.quote,600) || typeof mark.occurrence!=="number" || !Number.isSafeInteger(mark.occurrence) || mark.occurrence<0 || mark.occurrence>=source.length) return invalidOutput();
    const quote=mark.quote, start=locateOccurrence(source,quote,mark.occurrence), end=start+quote.length;
    const splitsSurrogate=(at:number)=>/[\uD800-\uDBFF]/.test(source.charAt(at-1)) && /[\uDC00-\uDFFF]/.test(source.charAt(at));
    if (splitsSurrogate(start) || splitsSurrogate(end)) return invalidOutput();
    const comment=outputMarkdown(mark.comment,600);
    // Some providers return an explicitly missing fact anchored to a correct sentence.
    // Retain the feedback in the unanchored list in that case.
    if (/^(?:[这此](?:里|段|句)(?:复述)?[，,：:]?)?(?:尚未|没有|未能|未|遗漏了?|漏掉了?|漏写了?|缺少了?|还需(?:要)?补充|请补充)(?:[写提]到|说明|解释|交代|给出|涵盖|提及|明确)?/.test(comment)) {
      if (!missing.includes(comment)) missing.push(comment);
    } else {
      annotations.push({start,end,quote,comment});
    }
  }
  annotations.sort((a,b)=>a.start-b.start);
  if (annotations.some((mark,i)=>i>0 && mark.start<annotations[i-1].end)) return invalidOutput();
  if (raw.passed!==(!annotations.length && !missing.length)) return invalidOutput();
  const prerequisiteMistakes = raw.passed ? [] : readPrerequisiteMistakes(raw.prerequisiteMistakes,source,prerequisites)
    .filter(issue=>annotations.some(mark=>mark.quote.includes(issue.quote)));
  return {kind:"grade",passed:raw.passed,summary:outputMarkdown(raw.summary,800),annotations,missing,
    ...(prerequisiteMistakes.length && {prerequisiteMistakes})};
}
