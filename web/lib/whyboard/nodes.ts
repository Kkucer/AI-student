import { mathRanges, normalizeMarkdownMath } from "../markdown-math";
import { choiceLetter, letters } from "./guide";
import { hasOnly, isRecord, readable } from "./validation";

export type LessonNode = {
  title: string;
  lead: string;
  prompt: string;
  choices: { label:string; reason:string }[];
  correct: typeof letters[number];
};
export type NodeLesson = { nodes: LessonNode[] };
export type NodeProgress = { index:number; answers:number[][] };

function prose(value:unknown,limit:number) {
  if (!readable(value,limit) || /!\[|<\s*\/?\s*(?:img|iframe|script|object|svg|video|audio)\b/i.test(value)) return;
  return normalizeMarkdownMath(value.trim(),true);
}
export function readNodes(raw:unknown):NodeLesson | undefined {
  if (!isRecord(raw) || !hasOnly(raw,["nodes"]) || !Array.isArray(raw.nodes) || raw.nodes.length<2 || raw.nodes.length>5) return;
  const nodes:LessonNode[]=[];
  for (const item of raw.nodes) {
    if (!isRecord(item) || !hasOnly(item,["title","lead","prompt","choices","correct"]) ||
        !readable(item.title,80) || !Array.isArray(item.choices) || item.choices.length!==letters.length) return;
    const correct=choiceLetter(item.correct);
    if (!correct) return;
    const lead=prose(item.lead,1100), prompt=prose(item.prompt,500);
    if (!lead || !prompt || nodes.some(node=>node.title===item.title || node.prompt===prompt)) return;
    const choices:LessonNode["choices"]=[];
    for (const option of item.choices) {
      if (!isRecord(option) || !hasOnly(option,["label","reason"])) return;
      const label=prose(option.label,260),reason=prose(option.reason,720);
      if (!label || !reason || /\]\s*(?:\(|\[)|https?:\/\/|www\.|<[^>]+@[^>]+>/i.test(label) ||
          choices.some(choice=>choice.label.replace(/\s/g,"")===label.replace(/\s/g,""))) return;
      choices.push({label,reason});
    }
    nodes.push({title:item.title.trim(),lead,prompt,choices,correct});
  }
  return {nodes};
}

export function nodeProgress({nodes}:NodeLesson,raw?:NodeProgress):NodeProgress {
  const index=raw && Number.isInteger(raw.index) && nodes[raw.index] ? raw.index : 0;
  const answers=nodes.map((node,i)=>{
    const prior=raw?.answers?.[i];
    const valid:number[]=[];
    if (Array.isArray(prior)) for (const choice of prior) {
      if (!Number.isInteger(choice) || !letters[choice] || valid.includes(choice)) break;
      valid.push(choice);
      if (letters[choice]===node.correct) break;
    }
    return valid;
  });
  return {index,answers};
}

// Older sessions allowed jumping between nodes. Reveal only the completed
// prefix and the first unanswered step, keeping any later attempts intact.
export function nodeReading(lesson:NodeLesson,raw?:NodeProgress) {
  const {nodes}=lesson;
  const {answers}=nodeProgress(lesson,raw);
  const index=nodes.findIndex((node,i)=>!answers[i].some(choice=>letters[choice]===node.correct));
  const complete=index<0;
  const sections=nodes.slice(0,complete ? nodes.length : index+1).map((node,i)=>{
    const parts=[node.lead,node.prompt];
    if(i!==index){
      const choice=node.choices[letters.indexOf(node.correct)];
      const [formula]=mathRanges(choice.label);
      const answer=formula?.start===0 && formula.end===choice.label.length ? `$$\n${formula.tex}\n$$` : choice.label;
      parts.push(answer,choice.reason);
    }
    return {id:`node-${i}`,title:node.title,body:parts.join("\n\n")};
  });
  return {index,answers,complete,sections};
}
