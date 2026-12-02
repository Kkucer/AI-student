"use client";

import { useSyncExternalStore } from "react";
import { workbenchKey } from "./account-types";
import { affectsPart, readPart, workspaceOwner, writePart, workspaceScopeChanged } from "./workspace-storage";
import { validateBoardSelection, type BoardSelection } from "./board-selection";
import { assessmentGap, evaluate, type Evidence } from "./demo";
import type { LessonId } from "./lessons";
import type { RelationEdits } from "./knowledge";
import type { MaterialPracticeRecords } from "./material-practice";
import type { MaterialDiagnosticCheck } from "./material-diagnosis";
import { boardOnlyReply, inspectTutorSketch, roleQuestion, withBoardObservation, type StudentRole, type TutorMode, type TutorReply } from "./tutor";
import type { ModelProvider } from "./tutor-provider";

export type Point = { x: number; y: number };
export type Stroke = { id: string; points: Point[] };
export type Board = { width: number; height: number; strokes: Stroke[] };
export type Step = { id: string; revision: number; text: string; formula: string; outcome?: "needs-explanation" | "explained" | "unverified"; evidence?: Evidence[]; gap?: Evidence };
export type Message = {
  id: string; role: "user" | "student"; text: string; step: Step; index: number;
  assessment?: TutorReply; sketch?: BoardSelection; replyTo?: string; materialCheck?: MaterialDiagnosticCheck;
};
type TutorContext = { role: StudentRole; mode: TutorMode; provider?: ModelProvider; historyTopic?: string };
type Pending = { step: Step; index: number; text: string; readyAt: number; requestId?: string; tutor?: TutorContext; error?: string; materialCheck?: MaterialDiagnosticCheck };
export type Session = {
  finishedAt?: number;
  studentRole?: StudentRole;
  steps: Step[]; messages: Message[]; board: Board; activeStep: string | null;
  drafts: Record<string, string>; pending: Pending | null; seenMessage: string | null;
};

export function chatDraftKey(step: Step | null) {
  return step ? step.id + ":" + step.revision : "first-turn";
}

export function updateChatDraft(session: Session, step: Step | null, value: string, onlyIfEmpty = false) {
  const key = chatDraftKey(step);
  const previous = session.drafts[key] ?? "";
  if (previous === value) return session;
  if (onlyIfEmpty) {
    const current = !step || session.steps.some(item => item.id === step.id && item.revision === step.revision);
    if (previous.trim() || !current) return session;
  }
  return { ...session, drafts: { ...session.drafts, [key]: value } };
}

export function acknowledgeStudentReply(session: Session, id: string) {
  return session.seenMessage !== id && session.messages.findLast(message => message.role === "student")?.id === id
    ? { ...session, seenMessage: id } : session;
}

export function findBoardSource(message: Message, messages: Message[]): BoardSelection | undefined {
  const source = message.role === "user" ? message : messages.find(entry => entry.role === "user" && entry.id === message.replyTo);
  return validateBoardSelection(source?.sketch) ? source.sketch : undefined;
}
type Study = {
  version: 1; lastLesson: LessonId | null; theme: "light" | "dark"; tutorMode?: TutorMode; tutorProvider?: ModelProvider;
  portfolioReview?: string[]; sessions: Partial<Record<LessonId, Session>>; materialPractice?: MaterialPracticeRecords;
  crossRelationEdits?: RelationEdits;
};

const initial: Study = { version: 1, lastLesson: null, theme: "light", sessions: {} };
export const emptySession: Session = {
  steps: [], messages: [], board: { width: 1000, height: 630, strokes: [] }, activeStep: null,
  drafts: {}, pending: null, seenMessage: null,
};

type Snapshot = { data: Study; error: string | null; ready: boolean };
const initialSnapshot: Snapshot = { data: initial, error: null, ready: false };
let current = initialSnapshot;
let storedRaw: string | null = null;
const listeners = new Set<() => void>();
const timers = new Map<LessonId, ReturnType<typeof setTimeout>>();
const requests = new Map<LessonId, AbortController>();

function notify() {
  for (const listener of listeners) listener();
}

function save(data: Study) {
  try {
    const raw = JSON.stringify(data);
    writePart(workbenchKey, raw);
    storedRaw = raw;
    current = { data, error: null, ready: true };
  } catch {
    current = { data, error: "暂时无法保存到此浏览器。你的输入仍在页面上。", ready: true };
  }
  notify();
}

export function updateStudy(update: (study: Study) => Study) {
  load(true);
  const next = update(current.data);
  if (next !== current.data) save(next);
}

export function retrySave() {
  save(current.data);
}

export function updateSession(id: LessonId, update: (session: Session) => Session) {
  updateStudy((study) => {
    const session = study.sessions[id] ?? emptySession;
    const next = update(session);
    return next === session ? study : { ...study, sessions: { ...study.sessions, [id]: next } };
  });
}

function load(refresh = false) {
  if (current.ready && (!refresh || current.error)) return;
  try {
    const raw = readPart(workbenchKey);
    if (current.ready && storedRaw === raw) return;
    const data = raw ? JSON.parse(raw) as Study : initial;
    if (!data || data.version !== 1 || !data.sessions) throw new Error("Invalid saved study");
    clearReplyTimers();
    storedRaw = raw;
    current = { data, error: null, ready: true };
    for (const id of Object.keys(data.sessions) as LessonId[]) scheduleReply(id);
  } catch {
    current = { data: current.data, error: "暂时无法读取此浏览器的学习记录。", ready: true };
  }
  notify();
}

let observingStorage = false;

function clearReplyTimers() {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}

function resetScope() {
  clearReplyTimers();
  for (const request of requests.values()) request.abort();
  requests.clear();
  storedRaw = null;
  current = initialSnapshot;
  load();
}

function subscribe(listener: () => void) {
  if (!observingStorage) {
    observingStorage = true;
    window.addEventListener(workspaceScopeChanged, resetScope);
    window.addEventListener("storage", event => {
      if (affectsPart(event, workbenchKey)) load(true);
    });
  }
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

export function useStudy() {
  return useSyncExternalStore(subscribe, () => current, () => initialSnapshot);
}

export function newStep(): Step {
  return { id: crypto.randomUUID(), revision: 1, text: "", formula: "" };
}

export function changeStep(id: LessonId, stepId: string, field: "text" | "formula", value: string) {
  updateSession(id, (session) => ({
    ...session,
    finishedAt: session.steps.some(step => step.id === stepId && step[field] !== value) ? undefined : session.finishedAt,
    steps: session.steps.map((step) => step.id === stepId && step[field] !== value
      ? { ...step, [field]: value, revision: step.revision + 1, outcome: undefined, evidence: undefined, gap: undefined }
      : step),
  }));
}

type TurnOptions = { sketch?: BoardSelection; draftKey?: string; addStep?: boolean };

export function submitTurn(id: LessonId, step: Step, text: string, tutor: TutorContext = { role: "strict", mode: "local" }, options: TurnOptions = {}) {
  const { sketch, draftKey, addStep } = options;
  let queued = false;
  if ((sketch && !validateBoardSelection(sketch)) || (!sketch && !text.trim())) return false;
  updateSession(id, (session) => {
    if (session.pending) return session;
    const existing = session.steps.findIndex(item => item.id === step.id);
    if (existing < 0 ? !addStep : session.steps[existing].revision !== step.revision) return session;
    const index = existing < 0 ? session.steps.length : existing;
    const steps = existing < 0 ? [...session.steps, step] : session.steps;
    const requestId = crypto.randomUUID();
    const pending = { step, index, text, readyAt: Date.now() + 560, requestId, tutor };
    const message: Message = { id: requestId, role: "user", text, step, index, sketch };
    queued = true;
    return {
      ...session, activeStep: step.id, steps, pending, messages: [...session.messages, message],
      drafts: draftKey ? { ...session.drafts, [draftKey]: "" } : session.drafts,
    };
  });
  if (queued) scheduleReply(id);
  return queued;
}

function scheduleReply(id: LessonId) {
  const session = current.data.sessions[id];
  const pending = session?.pending;
  if (!pending || pending.error || timers.has(id) || requests.has(id)) return;
  const drawing = session.messages.find(message => message.id === pending.requestId && message.role === "user")?.sketch;
  const sketch = validateBoardSelection(drawing) ? drawing : undefined;

  if (pending.tutor?.mode === "model" && pending.requestId) {
    void fetchReply(id, pending, sketch);
    return;
  }

  timers.set(id, setTimeout(() => {
    timers.delete(id);
    const role = pending.tutor?.role ?? "strict";
    const observation = inspectTutorSketch(id, sketch, pending.step.text, pending.text);
    if (sketch && !pending.text.trim()) {
      recordReply(id, pending, boardOnlyReply(role, "local", observation));
      return;
    }
    const local = evaluate(id, pending.step.formula, pending.text, pending.step.text);
    const voice = roleQuestion(local, role, local.text, pending.tutor?.historyTopic);
    recordReply(id, pending, withBoardObservation({ ...local, ...voice, mode: "local" }, observation));
  }, Math.max(0, pending.readyAt - Date.now())));
}

function sameTurn(currentTurn: Pending | null, submitted: Pending) {
  return !!currentTurn && (submitted.requestId ? currentTurn.requestId === submitted.requestId :
    currentTurn.readyAt === submitted.readyAt && currentTurn.step.id === submitted.step.id && currentTurn.step.revision === submitted.step.revision);
}

function recordReply(id: LessonId, pending: Pending, reply: TutorReply) {
  const { step, text, index } = pending;
  const gap = assessmentGap(step.formula, step.text, text, reply);
  const message: Message = {
    id: crypto.randomUUID(), role: "student", text: reply.text, step, index, assessment: reply, replyTo: pending.requestId,
  };
  updateSession(id, session => {
    if (!sameTurn(session.pending, pending)) return session;
    return {
      ...session, pending: null, messages: [...session.messages, message],
      steps: !text.trim() || reply.outcome === "unverified" ? session.steps : session.steps.map(item => item.id === step.id && item.revision === step.revision
        ? {
            ...item,
            outcome: item.outcome === "explained" && reply.outcome !== "explained" ? item.outcome : reply.outcome,
            gap,
            evidence: [...new Set([...(item.evidence ?? []), ...reply.evidence])],
          } : item),
    };
  });
}

async function fetchReply(id: LessonId, pending: Pending, sketch: BoardSelection | undefined) {
  const request = new AbortController();
  const owner = workspaceOwner();
  requests.set(id, request);
  try {
    const response = await fetch("/api/tutor", {
      method: "POST", headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(22000)]),
      body: JSON.stringify({
        requestId: pending.requestId, lessonId: id, stepId: pending.step.id, stepRevision: pending.step.revision,
        expectedOwner: owner,
        stepText: pending.step.text, formula: pending.step.formula, explanation: pending.text,
        role: pending.tutor?.role, provider: pending.tutor?.provider, historyTopic: pending.tutor?.historyTopic,
        sketch,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "联网评估未完成。");
    if (result.requestId !== pending.requestId || result.reply?.mode !== "model" || typeof result.reply.text !== "string") {
      throw new Error("评估回复格式不正确。");
    }
    if (!request.signal.aborted && owner === workspaceOwner()) recordReply(id, pending, result.reply);
  } catch (error) {
    if (request.signal.aborted || owner !== workspaceOwner()) return;
    const message = error instanceof Error && error.name === "TimeoutError" ? "联网评估超时。" :
      error instanceof Error && !/fetch|load failed|network/i.test(error.message) ? error.message : "暂时无法连接评估服务。";
    updateSession(id, session => sameTurn(session.pending, pending) && session.pending
      ? { ...session, pending: { ...session.pending, error: message } } : session);
  } finally {
    if (requests.get(id) === request) requests.delete(id);
  }
}

export function retryTurn(id: LessonId, local = false) {
  updateSession(id, session => {
    const pending = session.pending;
    if (!pending?.error) return session;
    const tutor = pending.tutor && local ? { ...pending.tutor, mode: "local" as const } : pending.tutor;
    return { ...session, pending: { ...pending, error: undefined, tutor } };
  });
  scheduleReply(id);
}
