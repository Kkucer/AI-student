import { attachmentTextLimitForName, type ReadyStudyAttachment } from "@/lib/whyboard/attachments";
import type { Plan, Step } from "@/lib/whyboard/types";

// Only user-authored work and conversations are needed when reading a v1 step notebook.
type Attachment = { stepId:string; title:string; text:string };
type DeskMessage = { role:"user"|"assistant"; content:string; attachment?:Attachment };
export type LegacyConversation = { messages:DeskMessage[]; question:string };
type Proof = { text:string };

export const deskKey = (sessionId: string) => `whyboard:desk:v1:${sessionId}`;
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const safeId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && !Object.hasOwn(Object.prototype, value);
const isStep = (step: unknown): step is Step => object(step) && safeId(step.id) && typeof step.title === "string" && typeof step.result === "string" && typeof step.hint === "string";
export const isPlan = (plan: unknown): plan is Plan => object(plan) && safeId(plan.id) && (plan.source === "model" || plan.source === "local") && typeof plan.title === "string" && typeof plan.subject === "string" && typeof plan.question === "string" && typeof plan.answer === "string" && Array.isArray(plan.suggestions) && plan.suggestions.every(value => typeof value === "string") && Array.isArray(plan.steps) && (!!plan.answer.trim() || plan.steps.length > 0) && plan.steps.every(isStep) && new Set(plan.steps.map(step => step.id)).size === plan.steps.length;
const isAttachment = (value: unknown): value is Attachment => object(value) && safeId(value.stepId) && typeof value.title === "string" && typeof value.text === "string";
const isStoredFile = (value: unknown): value is ReadyStudyAttachment =>
  object(value) && value.status === "ready" && safeId(value.id) && safeId(value.scope) &&
  typeof value.name === "string" && value.name.length > 0 && value.name.length <= 160 &&
  typeof value.text === "string" && Boolean(value.text.trim()) && value.text.length <= attachmentTextLimitForName(value.name) &&
  (value.notice === undefined || typeof value.notice === "string");
const isMessage = (value: unknown): value is DeskMessage => object(value) && (value.role === "user" || value.role === "assistant") && typeof value.content === "string" && (value.attachment === undefined || isAttachment(value.attachment));
const isProof = (value: unknown):value is Proof => object(value) &&
  typeof value.kind==="string" && ["next","skip","branch","rejoin"].includes(value.kind) && typeof value.text==="string";

export function restoreDesk(plan: Plan, raw: string | null) {
  const fresh = {plan,drafts:{} as Record<string,string>,proofs:{} as Record<string,Proof>,
    files:[] as ReadyStudyAttachment[],messages:[] as DeskMessage[],question:""};
  if (!raw) return fresh;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return fresh; }
  if (!object(value) || value.version !== 1 || value.rootId !== plan.id || !isPlan(value.plan) || value.plan.source !== plan.source || value.plan.question !== plan.question) return fresh;
  const savedPlan = value.plan;
  const drafts: Record<string, string> = {};
  const proofs: Record<string, Proof> = {};
  for (const step of savedPlan.steps) {
    const draft = object(value.drafts) ? value.drafts[step.id] : undefined;
    const proof = object(value.proofs) ? value.proofs[step.id] : undefined;
    if (typeof draft === "string") drafts[step.id] = draft;
    if (isProof(proof)) proofs[step.id] = proof;
  }
  return {
    plan: savedPlan, drafts, proofs,
    files: Array.isArray(value.files) ? value.files.filter(isStoredFile) : [],
    messages: Array.isArray(value.messages) ? value.messages.filter(isMessage) : [],
    question: typeof value.question === "string" ? value.question : "",
  };
}

export function answerText(payload: unknown) {
  if (!object(payload) || payload.kind !== "answer" || typeof payload.message !== "string" || !payload.message.trim()) throw new Error("没有收到回复。可以保留问题再试一次。");
  return payload.message;
}
