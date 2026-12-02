import { asksForAnswer } from "./demo";
import { materialNoteMarkdown, snapshotMaterialNote, type MaterialNoteGap, type MaterialNoteSnapshot } from "./material-notes";
import { materialExcerpt, type MaterialPoint, type PublishedMaterial } from "./material-types";
import type { MapStatus } from "./knowledge";
import type { Session } from "./study";
import { roleQuestion, type Assessment, type TutorReply, type StudentRole } from "./tutor";
import type { ModelProvider } from "./tutor-provider";
import type { MaterialDiagnosticCheck } from "./material-diagnosis";
import type { ReviewRecord } from "./review-store";

export type MaterialPracticeContext = {
  title: string; source: string; criterion: string; blocks: string[];
};
export type MaterialPracticeTurn = MaterialPracticeContext & {
  requestId: string; stepId: string; revision: number; explanation: string; formula: string;
  previous: string; role: StudentRole; provider?: ModelProvider;
  diagnostic?: Pick<MaterialDiagnosticCheck, "question" | "sourceQuote">;
};
type Point = PublishedMaterial["points"][number];
export { materialPracticeHref } from "./material-graph";

export type MaterialPracticeRecord = { session: Session; note?: MaterialNoteSnapshot };
export type MaterialPracticeRecords = Record<string, MaterialPracticeRecord>;

export function materialPointKey(material: PublishedMaterial, point: Point) {
  const prefix = "material:" + material.id + ":" + point.id + ":";
  if (point.edition != null) return prefix + point.edition;
  const publicEvidence = material.blocks.filter(block => point.blockIds.includes(block.id)).map(block => [block.id, materialExcerpt(block)]);
  let legacy = 2166136261;
  for (const char of JSON.stringify([point.title, point.formulas, publicEvidence])) {
    legacy = Math.imul(legacy ^ char.charCodeAt(0), 16777619);
  }
  return prefix + (legacy >>> 0).toString(16);
}

export function practiceContext(material: PublishedMaterial, point: Point, criterion?: string): MaterialPracticeContext {
  const blocks = material.blocks.filter(block => point.blockIds.includes(block.id)).slice(0, 3);
  return {
    title: point.title.slice(0, 150), source: blocks.map(materialExcerpt).join("\n\n"),
    criterion: criterion?.trim().slice(0, 2500) || "说明概念的核心定义、适用条件，以及原文有公式时各符号的含义。",
    blocks: blocks.map(block => block.id),
  };
}

export function materialPracticeStatus(record: MaterialPracticeRecord | undefined, dueAt?: string, now = 0, diagnosticGap = false): MapStatus {
  const session = record?.session;
  const step = session?.steps[0];
  if (diagnosticGap || step?.outcome === "needs-explanation") return "gap";
  if (step?.outcome !== "explained") return "untested";
  return dueAt && now > 0 && Date.parse(dueAt) <= now ? "due" : "verified";
}

export function initialMaterialReview(record: MaterialPracticeRecord | undefined) {
  const finished = record?.session.finishedAt;
  return typeof finished === "number" && Number.isFinite(finished) && finished >= 0 && finished < 8e15
    ? new Date(finished + 24 * 60 * 60 * 1000).toISOString() : undefined;
}

export function materialReviewSchedule(practice?: MaterialPracticeRecord, record?: ReviewRecord) {
  const last = record?.history.at(-1);
  const dueAt = last?.dueAt ?? record?.addedAt ?? initialMaterialReview(practice);
  return dueAt ? { dueAt, reviewed: !!last, lastAttempt: last?.id ?? null, firstAutomatic: !record } : undefined;
}

export function practiceLocalReply(explanation: string, role: StudentRole): TutorReply {
  const missing = asksForAnswer(explanation);
  const assessment: Assessment = { outcome: "unverified", evidence: [], hint: missing ? "answer-request" : "justification" };
  const question = missing ? "你能先用自己的话描述这个概念，再说明它什么时候成立吗？"
    : "回看原文，哪一句能支撑你的解释？如果去掉一个条件，结论还成立吗？";
  return { ...assessment, ...roleQuestion(assessment, role, question), mode: "local" };
}

export function practiceMarkdown(material: PublishedMaterial, point: Point, session: Session, origin: string, gaps: MaterialNoteGap[] = []) {
  return materialNoteMarkdown({ key: materialPointKey(material, point), materialId: material.id, pointId: point.id,
    snapshot: snapshotMaterialNote(material, point), session }, origin, gaps);
}

export function getPublishedCriterion(point: Point, saved?: { publishedCriteria?: Record<string, { edition: string; text: string }>; status: string; points: MaterialPoint[] }) {
  const privateCopy = saved?.publishedCriteria?.[point.id];
  if (point.edition) return privateCopy?.edition === point.edition ? privateCopy.text : undefined;
  if (saved?.status === "published") return saved.points.find(candidate => candidate.id === point.id && candidate.title === point.title)?.criterion;
}
