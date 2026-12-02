import { lessonPath, lessons, type LessonId } from "./lessons";
import type { Session, Step } from "./study";
import { assessmentGap, identifyPoint, type Evidence } from "./demo";
import { listeningUserMessage, messagesForStep, stepHasContent, stepQuestion } from "./notebook";
import { getHistoricalTopic } from "./tutor";

export type Subject = "大学物理" | "高等数学";
export type MapStatus = "untested" | "gap" | "verified" | "due";
export const statusLabel: Record<MapStatus, string> = {
  untested: "未验证", gap: "待补充", verified: "已讲清", due: "待复习",
};

export type Concept = {
  id: string;
  name: string;
  subject: Subject;
  lessonId?: LessonId;
  course: "work-energy" | "calculus";
  description: string;
  question: string;
  point?: Evidence;
  x: number;
  y: number;
  mobileX: number;
  mobileY: number;
};

const theorem = "kinetic-energy-theorem";
const physics: Subject = "大学物理";
const math: Subject = "高等数学";

export const concepts: Concept[] = [
  { id: "force", name: "合力分量", subject: physics, course: "work-energy", lessonId: theorem, point: "force",
    description: "在选定的运动轴上讨论合力，明确使用质量恒定的质点模型。", question: "你选了哪个方向？沿这个方向，应当使用哪个力的分量？",
    x: 86, y: 88, mobileX: 45, mobileY: 60 },
  { id: "work", name: "功", subject: physics, course: "work-energy", lessonId: "work", description: lessons[0].summary,
    question: lessons[0].prompt, x: 259, y: 134, mobileX: 123, mobileY: 127 },
  { id: "kinetic-energy", name: "动能", subject: physics, course: "work-energy", lessonId: "kinetic-energy", description: lessons[1].summary,
    question: lessons[1].prompt, x: 518, y: 85, mobileX: 231, mobileY: 81 },
  { id: theorem, name: "动能定理", subject: physics, course: "work-energy", lessonId: theorem, description: "从合力做功联系到始末动能的变化，同时检查用到的条件、换元和积分。",
    question: lessons[2].prompt, x: 474, y: 244, mobileX: 146, mobileY: 250 },
  { id: "mechanical-energy", name: "机械能守恒", subject: physics, course: "work-energy", lessonId: "mechanical-energy", description: lessons[3].summary,
    question: lessons[3].prompt, x: 753, y: 222, mobileX: 250, mobileY: 315 },
  { id: "potential", name: "势能", subject: physics, course: "work-energy", lessonId: "mechanical-energy", description: "保守力做功可以用系统势能的变化描述。",
    question: "物体下落时，系统的势能怎样变化？这与重力做功有什么关系？",
    x: 717, y: 386, mobileX: 242, mobileY: 431 },
  { id: "substitution", name: "速度换元", subject: physics, course: "work-energy", lessonId: theorem, point: "substitution",
    description: "用速度、加速度的定义或满足条件的链式法则，解释微元关系的替换。", question: "为什么这里可以把 a dx 换成 v dv？",
    x: 240, y: 307, mobileX: 55, mobileY: 310 },
  { id: "integration", name: "始末积分", subject: physics, course: "work-energy", lessonId: theorem, point: "integration",
    description: "为微元关系选定积分上下限，说明所得差值对应的初态和末态。", question: "积分上下限各对应哪个状态？所得差值有什么物理含义？",
    x: 468, y: 397, mobileX: 149, mobileY: 413 },
  { id: "chain-rule", name: "链式法则", subject: math, course: "calculus", description: "通过复合函数的导数，把速度对时间的变化联系到速度对位置的变化。",
    question: "在什么区间能把速度写成位置的可微函数？", x: 87, y: 427, mobileX: 45, mobileY: 435 },
  { id: "definite-integral", name: "定积分", subject: math, course: "calculus", description: "在给定区间上累积微小变化，用于求变力做功或始末动能差。",
    question: "如果把积分上下限调换，结果怎样改变？", x: 319, y: 484, mobileX: 120, mobileY: 522 },
];

export type ConceptLink = { from: string; to: string };
export type CrossRelation = ConceptLink & { rationale: string };
export type RelationKind = "prerequisite" | "related" | "hidden";
export type RelationEdit = { kind: RelationKind; note: string };
export type RelationEdits = Partial<Record<string, RelationEdit>>;

export const crossRelations: readonly CrossRelation[] = [
  { from: "chain-rule", to: "substitution",
    rationale: "在速度可写成位置的可微函数时，链式法则给出 dv/dt = (dv/dx)(dx/dt)，由此说明 a dx = v dv。也可以用同一小段时间内的速度和加速度定义解释换元。" },
  { from: "definite-integral", to: "integration",
    rationale: "积累各微元上的合力功，需要用定积分分别确定始末状态。上下限对应初态和末态，积分结果是末动能减初动能。" },
];

export const links: readonly ConceptLink[] = [
  { from: "force", to: "work" }, { from: "force", to: theorem }, { from: "work", to: theorem }, { from: "kinetic-energy", to: theorem },
  { from: "substitution", to: theorem }, { from: "integration", to: theorem },
  { from: theorem, to: "mechanical-energy" }, { from: "potential", to: "mechanical-energy" },
  ...crossRelations,
];

export const getConcept = (id: string) => concepts.find((node) => node.id === id);
export const isCrossSubject = (from: Concept, to: Concept) => from.subject !== to.subject;
export const conceptLinkId = ({ from, to }: ConceptLink) => from + ":" + to;

export function relationEdit(edits: RelationEdits | undefined, link: ConceptLink) {
  if (!crossRelations.some(relation => relation.from === link.from && relation.to === link.to)) return undefined;
  const value = edits?.[conceptLinkId(link)];
  if (value && ["prerequisite", "related", "hidden"].includes(value.kind) && typeof value.note === "string") return value;
  return undefined;
}

export function withRelationEdit(edits: RelationEdits | undefined, link: CrossRelation, value?: RelationEdit): RelationEdits {
  const next = { ...edits };
  const id = conceptLinkId(link);
  if (value) next[id] = value;
  else delete next[id];
  return next;
}

export function activeConceptLinks(edits: RelationEdits | undefined, prerequisitesOnly = false) {
  return links.filter(link => {
    const kind = relationEdit(edits, link)?.kind;
    return kind !== "hidden" && (!prerequisitesOnly || kind !== "related");
  });
}

export function neighbors(id: string, edges: readonly ConceptLink[] = links) {
  return edges.flatMap(({ from, to }) => {
    if (id === to) return [{ node: getConcept(from)!, upstream: true }];
    if (id === from) return [{ node: getConcept(to)!, upstream: false }];
    return [];
  });
}

export const courseNames = { "work-energy": "功与能", calculus: "微积分基础" };
type Sessions = Partial<Record<LessonId, Session>>;
const requiredPoints: Evidence[] = ["force", "substitution", "integration"];

function matchesPoint(step: Step, point: Evidence, fallback?: string) {
  return step.evidence?.includes(point) || (step.gap ?? identifyPoint(step.formula, step.text, fallback ?? "")) === point;
}

export function evidenceFor(node: Concept, sessions: Sessions) {
  const session = node.lessonId && sessions[node.lessonId];
  if (!session) return [];
  const steps = session.steps.filter(stepHasContent);
  if (node.point) {
    const point = node.point;
    return steps.filter(step => matchesPoint(step, point, session.messages.findLast(message =>
      message.role === "user" && message.step.id === step.id && message.step.revision === step.revision)?.text));
  }
  return node.id === node.lessonId ? steps : [];
}

export function stepNeedsExplanation(node: Concept, step: Step) {
  return step.outcome === "needs-explanation" && (!node.point || !step.evidence?.includes(node.point));
}

export function currentEvidenceTurn(node: Concept, session: Session, step: Step) {
  if (stepNeedsExplanation(node, step)) return stepQuestion(session, step);
  return messagesForStep(session, step).findLast(message => {
    const assessment = message.assessment;
    if (message.role !== "student" || !assessment) return false;
    if (node.point) return assessment.evidence.includes(node.point);
    return assessment.outcome === "explained" || (node.id === theorem && assessment.evidence.length > 0);
  });
}

export function historicalReviewTurn(node: Concept, session: Session) {
  if (!node.point && node.id !== node.lessonId) return undefined;
  const revisions = new Map(session.steps.map(step => [step.id, step.revision]));
  return session.messages.findLast((message, index) => {
    const { assessment, step } = message;
    if (message.role !== "student" || !assessment || assessment.outcome === "unverified" ||
        revisions.get(step.id) === step.revision || !stepHasContent(step)) return false;
    const submitted = listeningUserMessage(session, message, index)?.text;
    if (!submitted?.trim()) return false;
    if (!node.point) return true;
    return matchesPoint({ ...step, evidence: assessment.evidence, gap: assessmentGap(step.formula, step.text, submitted, assessment) },
      node.point, submitted);
  });
}

export type KnowledgeSignals = { gaps: ReadonlySet<string>; due: ReadonlySet<string> };

export function conceptIncludes(node: Concept, id: string) {
  return node.id === id || (node.id === theorem && requiredPoints.some(point => point === id));
}

export function mapStatus(node: Concept, sessions: Sessions, signals?: KnowledgeSignals): MapStatus {
  const steps = evidenceFor(node, sessions);
  const point = node.point;
  if (signals?.gaps.has(node.id) || (node.id === theorem && requiredPoints.some(point => signals?.gaps.has(point)))) return "gap";
  if (steps.some(step => stepNeedsExplanation(node, step))) return "gap";
  const verified = point ? steps.some(step => step.evidence?.includes(point)) :
    node.id === theorem ? requiredPoints.every(point => steps.some(step => step.evidence?.includes(point))) :
    steps.some(step => step.outcome === "explained");
  if (verified) return signals?.due.has(node.id) ? "due" : "verified";
  return "untested";
}

export function conceptLessonHref(node: Concept, step?: Step, turn?: string) {
  if (!node.lessonId) return null;
  const query = new URLSearchParams({ node: node.id });
  if (turn) query.set("turn", turn);
  return lessonPath(node.lessonId) + "?" + query + (step ? "#step-" + encodeURIComponent(step.id) : "");
}

export function mapHref(node: Concept) {
  return "/map?node=" + encodeURIComponent(node.id);
}

export function historyHref(node: Concept) {
  if (!getHistoricalTopic(node.id)) return null;
  return lessonPath(node.lessonId ?? "kinetic-energy-theorem") + "?node=" + encodeURIComponent(node.id) + "&history=" + encodeURIComponent(node.id);
}
