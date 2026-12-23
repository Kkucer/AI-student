import { mainConcepts, type ConceptLesson } from "./concept-lessons";
import { foundationLessons } from "./concept-foundations";
import { asksAboutHistory, localReminder, recallMistake, withReminder } from "./memory";
import { BoardError } from "./validation";
import { reversedCrossProduct, type PrerequisiteMistake } from "./prerequisite-mistakes";
import type { AskReply, ConceptAnnotation, ConceptAskRequest, ConceptPlan, ConceptSection, GradeReply, GradeRequest, StartReply } from "./types";

const catalog: Record<string,ConceptLesson> = { ...mainConcepts, ...foundationLessons };
const entries = Object.entries(catalog);
const names = entries.flatMap(([id,lesson]) => [id,...lesson.aliases].map(name => ({id,name:name.toLowerCase()}))).sort((a,b) => b.name.length-a.name.length);
export function identifyConcept(question: string): string | undefined {
  const query = question.toLowerCase().trim().replace(/^concept:/, "");
  // Match the topic after the question words first. A comparison or incidental mention may also name its parent topic.
  const target = query.match(/(?:什么是|介绍(?:一下)?|解释(?:一下)?|理解(?:一下)?|学习(?:一下)?|什么叫)\s*([^，。！？?；;]+)/)?.[1];
  return (target && names.find(item => target.includes(item.name))?.id) || names.find(item => query.includes(item.name))?.id;
}
function localConceptById(planId: string) {
  const id = planId.startsWith("concept:") ? planId.slice(8) : "";
  if (!Object.hasOwn(catalog,id)) throw new BoardError(404,"找不到这份本地概念讲解，请重新打开题目。");
  return {id,lesson:catalog[id]};
}
function makePlan(id: string, lesson: ConceptLesson, question: string): ConceptPlan {
  return {id:`concept:${id}`,question,title:lesson.title,subject:lesson.subject,source:"local",prerequisites:[...lesson.prerequisites],
    prerequisiteNotes:lesson.prerequisites.map(title => {
      const note = entries.find(([,item])=>item.title === title)?.[1];
      return {title, body:note ? `${note.sections[0].body}\n\n${note.sections.at(-1)!.body}` : title};
    }),sections:lesson.sections.map((section,i)=>({id:`s${i+1}`,title:section.title,body:section.body})),suggestions:[...lesson.suggestions],links:[...lesson.links]};
}
export function startLocalConcept(question: string, id: string, memory?: string): StartReply {
  const lesson = catalog[id];
  const plan = makePlan(id,lesson,question);
  const reminder = localReminder(id,memory);
  if (reminder) {
    // Reconstructible, authored note: preserve stable section text for future excerpt validation.
    plan.suggestions = ["我上次在哪里需要多检查一步？",...plan.suggestions].slice(0,4);
  }
  return {kind:"concept",message:withReminder(lesson.sections[0].body,id,memory),plan};
}
const normalized = (s: string) => s.normalize("NFC").replace(/\s+/g," ").trim();
/** Select only from the server's lesson. Raw Markdown excerpts and a browser's whitespace folding are supported. */
export function resolveSelection(plan: ConceptPlan, request: ConceptAskRequest): ConceptSection | undefined {
  const section = request.sectionId ? plan.sections.find(s=>s.id===request.sectionId) : undefined;
  if (request.sectionId && !section) throw new BoardError(409,"所选段落与当前讲解不一致，请重新选择。");
  if (!request.quote) return section;
  const excerpt = normalized(request.quote);
  const candidates = section ? [section] : plan.sections;
  const match = candidates.find(s => [s.body,s.title].some(content=>normalized(content).includes(excerpt)));
  if(!match && section){
    const joined=normalized(plan.sections.slice(plan.sections.indexOf(section)).map(s=>s.body).join("\n\n"));
    const start=joined.indexOf(excerpt);
    if(start>=0 && start<normalized(section.body).length)return section;
  }
  if (!match) throw new BoardError(409,"引用未出现在所选讲解段落中，请重新选择文字或使用整段原文。");
  return match;
}
export function askLocalConcept(request: ConceptAskRequest): AskReply {
  const {id,lesson} = localConceptById(request.planId);
  const plan = makePlan(id,lesson,lesson.title);
  const selected = resolveSelection(plan,request);
  const note = plan.prerequisiteNotes?.find(n=>request.question.includes(n.title));
  const weak = localReminder(id,request.memory);
  let message: string;
  if (asksAboutHistory(request.question)) return {kind:"answer",message:recallMistake(id,request.memory)};
  else if (selected) {
    const paragraph = lesson.sections[plan.sections.indexOf(selected)];
    const targeted = lesson.sections.find(s=>s !== paragraph && s.cue.test(request.question));
    message = `在「${selected.title}」中，${paragraph.explanation}`;
    if (targeted && request.quote && !/[这该](?:一)?[句段]|举例/.test(request.question)) message += `\n\n${targeted.explanation}`;
  } else if (note && /前置|简要解释|什么是/.test(request.question)) message = note.body;
  else {
    const target = lesson.sections.find(s=>s.cue.test(request.question));
    const suggested = lesson.suggestions.findIndex(s=>s===request.question);
    const context = request.history?.filter(turn=>turn.role === "user").at(-1)?.content;
    const related = context && /这一点|继续|举例|具体/.test(request.question) ? lesson.sections.find(s=>s.cue.test(context)) : undefined;
    message = (related || target || (suggested >= 0 ? lesson.sections[Math.min(suggested,lesson.sections.length-1)] : undefined))?.explanation || `本地讲解可以结合「${lesson.title}」的段落和例子作答。选中要讨论的句子，或试着问「${lesson.suggestions[0]}」。开放式追问可从学习入口选择联网模型。`;
  }
  return {kind:"answer",message:weak && message !== weak ? `${message}\n\n${weak}` : message};
}
function negatedOrQuoted(source: string, start: number, end: number) {
  const before = source.slice(Math.max(0,start-28),start);
  const after = source.slice(end,end+16);
  return /(?:不是说|并非|不能说|错误(?:说法|的说法|地认为)|误以为|有人误以为|否定|纠正)[「“"\s：:]*$/.test(before) || /^[？?]/.test(after) || /^[」”"\s]*(?:这种说法|的说法)?(?:是)?(?:错|不对|不成立|不正确)/.test(after);
}
export function gradeLocal(request: GradeRequest): GradeReply {
  const {id,lesson} = localConceptById(request.planId);
  const annotations: ConceptAnnotation[] = [];
  const prerequisiteMistakes: PrerequisiteMistake[] = [];
  for (const rule of lesson.mistakes) {
    const matches = request.text.matchAll(new RegExp(rule.pattern.source,rule.pattern.flags.replace(/g/g,"")+"g"));
    for (const match of matches) {
      const start=match.index!, end=start+match[0].length;
      if (!negatedOrQuoted(request.text,start,end) && !annotations.some(a=>a.start<end && start<a.end)) {
        annotations.push({start,end,quote:match[0],comment:rule.comment});
        if (rule.reversedCrossProduct && !prerequisiteMistakes.length) prerequisiteMistakes.push(reversedCrossProduct(match[0],rule.comment));
      }
    }
  }
  annotations.sort((a,b)=>a.start-b.start);
  const evidence = annotations.reduceRight((s,a)=>s.slice(0,a.start)+" ".repeat(a.end-a.start)+s.slice(a.end),request.text);
  const missing = lesson.criteria.filter(c=>!c.evidence.every(pattern=>pattern.test(evidence))).map(c=>c.label);
  const passed = !annotations.length && !missing.length;
  const summary = passed ? `本地核对已找到「${lesson.title}」的主要要点。` : annotations.length ? `有 ${annotations.length} 处具体表述需要修订。对照批注后，可以修改并再次提交。` : "本地规则还没有核对到全部要点。请把下面的关系写得更明确，再提交一次。";
  return {kind:"grade",passed,summary:withReminder(summary,id,request.memory),annotations,missing,...(prerequisiteMistakes.length && {prerequisiteMistakes})};
}
