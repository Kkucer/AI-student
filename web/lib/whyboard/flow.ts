import type { ConceptPlan, Plan, StudyMode } from "./types";
import type { NodeLesson, NodeProgress } from "./nodes";
import { isRecord, readable } from "./validation";

export const pageNames = {
  derivation: "公式推导",
  concept: "概念理解",
  recall: "自己复述",
  quiz: "小题练习",
  nodes: "关键节点",
};
export type PageKind = keyof typeof pageNames;
export const pageKinds = Object.keys(pageNames) as PageKind[];
export const pageDescriptions: Record<PageKind, string> = {
  derivation: "在一张演算纸上自由推导。每次换行，AI 会摘出你写出的关键结论。",
  concept: "从定义和例子读起，选中不懂的地方追问。",
  recall: "合上讲解，用自己的话复述，再看逐句批注。",
  quiz: "直接做题，选答案或写算式，答错后换个例子再试。",
  nodes: "在推理的关键处做选择，看看每条思路为什么成立或出错。",
};
// An omitted links field follows the page order. [] is an intentional end point.
export const labelLimit=16;
export type FlowPage = { kind: PageKind; links?: PageKind[]; labels?: Partial<Record<PageKind,string>> };
export type StudyFlow = { name: string; pages: FlowPage[] };
export type FlowTemplate = StudyFlow & { id: string };
export type FlowSession = StudyFlow & {
  current: PageKind;
  automatic?: true;
  read?: boolean;
  nodes?: NodeLesson;
  nodeProgress?: NodeProgress;
  // An in-progress lesson can acquire the other teaching format after a route edit.
  supplement?: Plan | ConceptPlan;
};
export type ModePreferences = { selected: string; templates: FlowTemplate[] };
export type FlowChange = Partial<FlowSession>;

export function isPageKind(value: unknown): value is PageKind {
  return typeof value === "string" && Object.hasOwn(pageNames,value);
}
export function validPageOrder(value:unknown):value is PageKind[] {
  return Array.isArray(value) && value.length>0 && value.length<=pageKinds.length && value.every(isPageKind) && new Set(value).size===value.length;
}
export function presetFlow(kind: PageKind): StudyFlow {
  const other = kind === "concept" ? "recall" : kind === "recall" ? "concept" : null;
  return {name:pageNames[kind],pages:other ? [{kind},{kind:other,links:[kind]}] : [{kind}]};
}
export function selectedFlow({selected,templates}:ModePreferences):StudyFlow | undefined {
  if (isPageKind(selected)) return presetFlow(selected);
  return templates.find(template=>template.id===selected);
}
export function lessonOptions(flow?:StudyFlow): {mode:StudyMode; withConcept?:true} {
  const pages = flow?.pages.map(page=>page.kind) ?? [];
  const concept = pages.includes("concept") || pages.includes("recall");
  if (pages.includes("derivation")) return {mode:"derivation",...(concept && {withConcept:true})};
  return {mode:concept ? "concept" : "auto"};
}
export function destinations(pages: FlowPage[], from: PageKind): PageKind[] {
  const index = pages.findIndex(page=>page.kind===from);
  if (index<0) return [];
  const links = pages[index].links;
  if (links===undefined) return pages[index+1] ? [pages[index+1].kind] : [];
  return pages.map(page=>page.kind).filter(kind=>kind!==from && links.includes(kind));
}
export function removePage(pages:FlowPage[], kind:PageKind) {
  return pages.filter(page=>page.kind!==kind).map(page=>page.links ?
    linkedPage(page,page.links.filter(target=>target!==kind)) : page);
}
export function linkedPage(page:FlowPage,links:PageKind[]):FlowPage {
  const labels:FlowPage["labels"]={};
  for (const kind of links) {
    const label=page.labels?.[kind];
    if (readable(label,labelLimit) && !/\p{Cc}/u.test(label)) labels[kind]=label.trim();
  }
  return {kind:page.kind,links,...(Object.keys(labels).length && {labels})};
}
export function unreachablePages(pages: FlowPage[]) {
  const reached=new Set<PageKind>();
  if (pages.length) reached.add(pages[0].kind);
  // Set iteration includes newly added destinations, and tolerates cycles.
  for (const kind of reached) for (const next of destinations(pages,kind)) reached.add(next);
  return pages.map(page=>page.kind).filter(kind=>!reached.has(kind));
}
export function readFlow(value:unknown):StudyFlow | undefined {
  if (!isRecord(value) || !readable(value.name,32) || !Array.isArray(value.pages) ||
      !value.pages.length || value.pages.length>pageKinds.length) return;
  const pages:FlowPage[]=[];
  for (const item of value.pages) {
    if (!isRecord(item) || !isPageKind(item.kind) || pages.some(page=>page.kind===item.kind)) return;
    if (item.links!==undefined && (!Array.isArray(item.links) || !item.links.every(isPageKind))) return;
    pages.push({kind:item.kind, ...(item.links && {links:item.links}),...(isRecord(item.labels) && item.links && {labels:item.labels})});
  }
  if (unreachablePages(pages).length) return;
  return {name:value.name.trim(),pages:pages.map(page=>page.links ?
    linkedPage(page,destinations(pages,page.kind)) : page)};
}
export function readPreferences(value:unknown):ModePreferences {
  const templates:FlowTemplate[]=[];
  if (isRecord(value) && Array.isArray(value.templates)) for (const item of value.templates) {
    const flow=readFlow(item);
    if (flow && typeof item.id==="string" && /^custom-[a-z0-9-]{1,50}$/.test(item.id) &&
        !templates.some(t=>t.id===item.id)) templates.push({...flow,id:item.id});
  }
  const selected=isRecord(value) ? value.selected : null;
  return {templates,selected:typeof selected==="string" && (selected==="guided" || isPageKind(selected) || templates.some(t=>t.id===selected)) ? selected : "auto"};
}
export function startFlow(flow:StudyFlow):FlowSession {
  return {name:flow.name,pages:structuredClone(flow.pages),current:flow.pages[0].kind};
}
export function readFlowSession(value:unknown):FlowSession | undefined {
  const flow=readFlow(value);
  if (!flow || !isRecord(value)) return;
  const current=isPageKind(value.current) && flow.pages.some(page=>page.kind===value.current) ? value.current : flow.pages[0].kind;
  // The workspace validates each saved activity against its parent lesson before rendering.
  return {...flow,current,...(value.automatic===true && {automatic:true}),read:value.read===true,nodes:value.nodes as NodeLesson | undefined,
    nodeProgress:value.nodeProgress as NodeProgress | undefined,supplement:value.supplement as FlowSession["supplement"]};
}
