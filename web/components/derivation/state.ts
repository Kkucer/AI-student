import { attachmentTextLimitForName, type ReadyStudyAttachment } from "@/lib/whyboard/attachments";
import type { CheckReply, Plan, Step } from "@/lib/whyboard/types";

export type DeskMode = "think" | "hint";
export type Proof = { kind: "next" | "skip" | "branch" | "rejoin" | "covered"; text: string; message: string };
export type Branch = { firstId: string; rejoinId: string | null; original: Step[] };
export type Attachment = { stepId: string; title: string; text: string };
export type DeskMessage = { role: "user" | "assistant"; content: string; attachment?: Attachment };
export type DeskState = {
  version: 1;
  rootId: string;
  plan: Plan;
  mode: DeskMode;
  drafts: Record<string, string>;
  files: ReadyStudyAttachment[];
  proofs: Record<string, Proof>;
  branches: Branch[];
  messages: DeskMessage[];
  question: string;
  attachment: Attachment | null;
};

export const deskKey = (sessionId: string) => `whyboard:desk:v1:${sessionId}`;
export const stepNumber = (n: number) => String(n).padStart(2, "0");
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const modeKinds = new Set(["next", "skip", "branch", "rejoin", "covered"]);
const safeId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && !Object.hasOwn(Object.prototype, value);
const isStep = (step: unknown): step is Step => object(step) && safeId(step.id) && typeof step.title === "string" && typeof step.result === "string" && typeof step.hint === "string";
export const isPlan = (plan: unknown): plan is Plan => object(plan) && safeId(plan.id) && (plan.source === "model" || plan.source === "local") && typeof plan.title === "string" && typeof plan.subject === "string" && typeof plan.question === "string" && typeof plan.answer === "string" && Array.isArray(plan.suggestions) && plan.suggestions.every(value => typeof value === "string") && Array.isArray(plan.steps) && plan.steps.every(isStep) && new Set(plan.steps.map(step => step.id)).size === plan.steps.length;
const isAttachment = (value: unknown): value is Attachment => object(value) && safeId(value.stepId) && typeof value.title === "string" && typeof value.text === "string";
const isStoredFile = (value: unknown): value is ReadyStudyAttachment =>
  object(value) && value.status === "ready" && safeId(value.id) && safeId(value.scope) &&
  typeof value.name === "string" && value.name.length > 0 && value.name.length <= 160 &&
  typeof value.text === "string" && Boolean(value.text.trim()) && value.text.length <= attachmentTextLimitForName(value.name) &&
  (value.notice === undefined || typeof value.notice === "string");
const isMessage = (value: unknown): value is DeskMessage => object(value) && (value.role === "user" || value.role === "assistant") && typeof value.content === "string" && (value.attachment === undefined || isAttachment(value.attachment));
const isProof = (value: unknown): value is Proof => object(value) && typeof value.kind === "string" && modeKinds.has(value.kind) && typeof value.text === "string" && typeof value.message === "string";
const isBranch = (value: unknown): value is Branch => object(value) && safeId(value.firstId) && (value.rejoinId === null || safeId(value.rejoinId)) && Array.isArray(value.original) && value.original.every(isStep);

export function emptyDesk(plan: Plan): DeskState {
  return { version: 1, rootId: plan.id, plan, mode: "think", drafts: {}, files: [], proofs: {}, branches: [], messages: [], question: "", attachment: null };
}

export function restoreDesk(plan: Plan, raw: string | null): DeskState {
  const fresh = emptyDesk(plan);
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
    ...fresh, plan: savedPlan, mode: value.mode === "hint" ? "hint" : "think", drafts, proofs,
    files: Array.isArray(value.files) ? value.files.filter(isStoredFile) : [],
    branches: Array.isArray(value.branches) ? value.branches.filter(isBranch) : [],
    messages: Array.isArray(value.messages) ? value.messages.filter(isMessage) : [],
    question: typeof value.question === "string" ? value.question : "",
    attachment: isAttachment(value.attachment) ? value.attachment : null,
  };
}

export function acceptedCheck(state: DeskState, stepId: string, text: string, reply: CheckReply): DeskState {
  if (reply.verdict === "retry") return state;
  const plan = reply.plan ?? state.plan;
  if (plan.source !== state.plan.source || plan.question !== state.plan.question) {
    throw new Error("返回的路径与这道题不一致，原稿已保留。请重新检查。");
  }
  const reached = new Set(reply.completedStepIds);
  const matched = plan.steps.filter(step => reached.has(step.id));
  const goal = matched.at(-1);
  if (!goal) throw new Error("未能确定这一步对应的结论，原稿已保留。请重新检查。");
  const proofs = { ...state.proofs };
  for (const step of matched) {
    if (step.id !== goal.id && proofs[step.id]) continue;
    proofs[step.id] = step.id === goal.id
      ? { kind: reply.verdict, text, message: reply.message }
      : { kind: "covered", text: "", message: "你的推导已包含这一步。" };
  }
  const next = plan.steps.find(step => !proofs[step.id]);
  if ((next?.id ?? null) !== reply.nextStepId) throw new Error("步骤顺序未能对齐，原稿已保留。请重新检查。");
  let branches = state.branches;
  if (reply.verdict === "branch") {
    const from = state.plan.steps.findIndex(step => step.id === stepId);
    const to = state.plan.steps.findIndex(step => step.id === reply.rejoinStepId);
    const original = state.plan.steps.slice(Math.max(0, from), to > from ? to : undefined);
    branches = [...branches, { firstId: matched[0].id, rejoinId: reply.rejoinStepId ?? null, original }];
  }
  return { ...state, plan, proofs, branches };
}

export function isCheckReply(value: unknown): value is CheckReply {
  return object(value) && value.kind === "check" && typeof value.verdict === "string" && ["next", "retry", "skip", "branch", "rejoin"].includes(value.verdict) && typeof value.message === "string" && Array.isArray(value.completedStepIds) && value.completedStepIds.every(safeId) && (value.nextStepId === null || safeId(value.nextStepId)) && (value.plan === undefined || isPlan(value.plan)) && (value.verdict !== "branch" || isPlan(value.plan)) && (value.rejoinStepId === undefined || safeId(value.rejoinStepId));
}

export async function requestDesk(body: object, signal: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(65_000);
  let response: Response;
  try {
    response = await fetch("/api/whyboard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.any([signal, timeout]), cache: "no-store" });
  } catch (error) {
    if (timeout.aborted && !signal.aborted) throw new Error("等待回复超时，输入已保留。请再试一次。");
    throw error;
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(object(payload) && typeof payload.message === "string" ? payload.message : `请求失败（${response.status}），请再试一次。`);
  return payload;
}

export function answerText(payload: unknown) {
  if (!object(payload) || payload.kind !== "answer" || typeof payload.message !== "string" || !payload.message.trim()) throw new Error("没有收到回复。可以保留问题再试一次。");
  return payload.message;
}
