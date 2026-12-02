import { analyzeNotesLocal, maxNotesLength } from "./derivation-notes";
import { concepts, conceptLinkId, crossRelations, getConcept, relationEdit, withRelationEdit, type RelationEdits, type RelationKind } from "./knowledge";
import type { LessonId } from "./lessons";
import { localDateKey, maxPlanItems, type DailyPlan, type PlanItem } from "./review-plan";
import type { StudentRole } from "./tutor";

/** Agent 可以调用的工具。模型只能返回这几种动作，客户端逐条校验后执行。 */
export const agentTools = {
  append_note: "在笔记末尾追加一段 Markdown",
  organize_notes: "把全部笔记整理成新的 Markdown，保留所有公式和原意",
  add_review: "把一个知识点加入复习",
  plan_item: "把一个知识点放进今天的复习计划，需要理由和分钟数",
  edit_relation: "修改跨学科关系：设为先修、相关或隐藏",
} as const;
export type AgentTool = keyof typeof agentTools;

export type AgentAction = {
  tool: AgentTool;
  text: string;
  conceptId: string;
  from: string;
  to: string;
  kind: string;
  note: string;
  minutes: number;
};

export type AgentContext = {
  lessonId: LessonId;
  notes: string;
  role: StudentRole;
  now: number;
  /** 当前每个知识点的状态，用于让 Agent 判断先复习什么。 */
  concepts: { id: string; title: string; status: string }[];
  relations: { from: string; to: string; kind: string }[];
};

export type AgentResult = { reply: string; actions: AgentAction[] };

const kinds = ["prerequisite", "related", "hidden"];
export const maxActions = 12;

export function conceptCatalog(statusOf: (id: string) => string) {
  return concepts.map(node => ({ id: node.id, title: node.name, status: statusOf(node.id) }));
}

export function relationCatalog(edits: RelationEdits | undefined) {
  return crossRelations.map(link => ({ from: link.from, to: link.to, kind: relationEdit(edits, link)?.kind ?? "prerequisite" }));
}

/** 丢弃无法执行的动作：未知工具、未知知识点、不存在的关系、超长文本。 */
export function normalizeActions(value: unknown): AgentAction[] {
  if (!Array.isArray(value)) return [];
  const actions: AgentAction[] = [];
  for (const raw of value) {
    const tool = raw?.tool as AgentTool;
    if (!Object.hasOwn(agentTools, tool)) continue;
    const text = typeof raw.text === "string" ? raw.text.slice(0, maxNotesLength) : "";
    const action: AgentAction = {
      tool, text, conceptId: String(raw.conceptId ?? ""), from: String(raw.from ?? ""), to: String(raw.to ?? ""),
      kind: String(raw.kind ?? ""), note: String(raw.note ?? "").slice(0, 240),
      minutes: Math.max(1, Math.min(90, Math.round(Number(raw.minutes) || 5))),
    };
    if ((tool === "append_note" || tool === "organize_notes") && !text.trim()) continue;
    if ((tool === "add_review" || tool === "plan_item") && !getConcept(action.conceptId)) continue;
    if (tool === "edit_relation" && (!kinds.includes(action.kind) ||
      !crossRelations.some(link => link.from === action.from && link.to === action.to))) continue;
    actions.push(action);
    if (actions.length >= maxActions) break;
  }
  return actions;
}

const blank = (tool: AgentTool): AgentAction => ({ tool, text: "", conceptId: "", from: "", to: "", kind: "", note: "", minutes: 5 });

/** 无需联网的整理：公式、理解、待澄清分组，去掉重复行。 */
export function organizeNotesLocal(text: string, lessonId: LessonId, role: StudentRole) {
  const lines = [...new Set(text.split(/\r?\n/).map(line => line.trimEnd()).filter(line => line.trim()))];
  const questions = new Set(analyzeNotesLocal(lessonId, text, role).map(mark => mark.quote));
  const formulas = lines.filter(line => /^\s*\$\$.*\$\$\s*$/.test(line) || /^\s*\$[^$]+\$\s*$/.test(line));
  const open = lines.filter(line => questions.has(line.replace(/^\s{0,3}(?:[-*+]\s+|\d+[.)、]\s+)/, "").trim()) && !formulas.includes(line));
  const prose = lines.filter(line => !formulas.includes(line) && !open.includes(line) && !/^\s{0,3}#{1,6}\s/.test(line));
  const section = (title: string, items: string[]) => items.length ? "## " + title + "\n" + items.map(item => /^\s*(?:[-*+]|\d+[.)、])\s/.test(item) ? item : "- " + item).join("\n") : "";
  return [section("我的理解", prose), section("关键公式", formulas), section("待澄清", open)].filter(Boolean).join("\n\n");
}

function conceptByName(text: string) {
  return concepts.find(node => text.includes(node.name) || text.toLowerCase().includes(node.id));
}

/** 没有联网模型时的本地 Agent：识别少量固定说法。 */
export function localAgent(instruction: string, context: AgentContext): AgentResult {
  const text = instruction.trim();
  const actions: AgentAction[] = [];
  if (/复习计划|今日计划|今天.*复习|安排.*复习/.test(text)) {
    const ranked = context.concepts.filter(item => item.status === "gap" || item.status === "due").slice(0, maxPlanItems);
    const fallback = ranked.length ? ranked : context.concepts.filter(item => item.status === "untested").slice(0, 3);
    for (const item of fallback) {
      actions.push({ ...blank("plan_item"), conceptId: item.id, minutes: item.status === "gap" ? 10 : 6,
        note: item.status === "gap" ? "还有待补充的地方" : item.status === "due" ? "已到复习时间" : "还没有讲过，先试讲一遍" });
    }
    return { reply: actions.length ? "按薄弱程度排了今天的复习，已写入「今日复习」。" : "目前没有需要复习的知识点。", actions };
  }
  if (/整理.*笔记|笔记.*整理/.test(text)) {
    const organized = organizeNotesLocal(context.notes, context.lessonId, context.role);
    if (!organized) return { reply: "笔记还是空的，先在推导区写一些再整理。", actions };
    return { reply: "已把笔记分成「我的理解」「关键公式」「待澄清」三部分，原文都保留。可以撤销。", actions: [{ ...blank("organize_notes"), text: organized }] };
  }
  const added = /(?:加入|添加|记到|写进|记下).{0,6}笔记/.exec(text);
  if (added) {
    const body = text.replace(/^(?:请|帮我|把)?/, "").replace(/(?:加入|添加|记到|写进|记下).{0,6}笔记[：:，, ]*/, "").trim() || text;
    return { reply: "已追加到笔记末尾。", actions: [{ ...blank("append_note"), text: body }] };
  }
  const node = conceptByName(text);
  if (node && /复习/.test(text)) {
    return { reply: "已把「" + node.name + "」加入复习。", actions: [{ ...blank("add_review"), conceptId: node.id }] };
  }
  return {
    reply: "本地规则只支持：整理笔记、制定今日复习计划、把某段话加入笔记、把某个知识点加入复习。在设置里启用联网模型后，可以用更自然的说法下达指令。",
    actions,
  };
}

export type AgentSnapshot = { notes?: string; plan?: DailyPlan; edits?: RelationEdits };

export function describeAction(action: AgentAction) {
  switch (action.tool) {
    case "append_note": return "追加笔记：" + action.text.slice(0, 40);
    case "organize_notes": return "整理了笔记";
    case "add_review": return "加入复习：" + (getConcept(action.conceptId)?.name ?? action.conceptId);
    case "plan_item": return "计划 " + action.minutes + " 分钟：" + (getConcept(action.conceptId)?.name ?? action.conceptId);
    case "edit_relation": return "关系 " + (getConcept(action.from)?.name ?? action.from) + " → " + (getConcept(action.to)?.name ?? action.to) +
      " 改为" + ({ prerequisite: "先修", related: "相关", hidden: "隐藏" }[action.kind as RelationKind] ?? action.kind);
  }
}

export function applyEditRelation(edits: RelationEdits | undefined, action: AgentAction) {
  const link = crossRelations.find(item => item.from === action.from && item.to === action.to);
  if (!link) return edits ?? {};
  return withRelationEdit(edits, link, { kind: action.kind as RelationKind, note: action.note });
}

export function planFromActions(actions: AgentAction[], now: number, note?: string): DailyPlan | undefined {
  const items: PlanItem[] = actions.filter(action => action.tool === "plan_item")
    .map(action => ({ conceptId: action.conceptId, reason: action.note || "Agent 安排", minutes: action.minutes }));
  if (!items.length) return undefined;
  return { date: localDateKey(now), items: items.slice(0, maxPlanItems), source: "agent", note };
}

export { conceptLinkId };
