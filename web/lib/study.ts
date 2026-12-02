"use client";

import { useSyncExternalStore } from "react";
import { workbenchKey } from "./account-types";
import { affectsPart, readPart, workspaceOwner, writePart, workspaceScopeChanged } from "./workspace-storage";
import { validateBoardSelection, type BoardSelection } from "./board-selection";
import { assessmentGap, evaluate, type Evidence } from "./demo";
import type { LessonId } from "./lessons";
import type { RelationEdits } from "./knowledge";
import type { DailyPlan } from "./review-plan";
import type { Appearance } from "./appearance";
import type { MaterialPracticeRecords } from "./material-practice";
import type { MaterialDiagnosticCheck } from "./material-diagnosis";
import { boardOnlyReply, inspectTutorSketch, roleQuestion, withBoardObservation, type StudentRole, type TutorMode, type TutorReply } from "./tutor";
import type { ModelProvider } from "./tutor-provider";
import { analyzeNotesLocal, emptyNotes, extractFormulas, maxNotesLength, notesToSteps, type NoteMark, type NotesMode, type NotesState } from "./derivation-notes";

export type Point = { x: number; y: number };
export type Stroke = { id: string; points: Point[] };
export type Board = { width: number; height: number; strokes: Stroke[] };
export type Step = { id: string; revision: number; text: string; formula: string; outcome?: "needs-explanation" | "explained" | "unverified"; evidence?: Evidence[]; gap?: Evidence };
export type Message = {
  id: string; role: "user" | "student"; text: string; step: Step; index: number;
  assessment?: TutorReply; sketch?: BoardSelection; replyTo?: string; materialCheck?: MaterialDiagnosticCheck;
};
export type TutorContext = { role: StudentRole; mode: TutorMode; provider?: ModelProvider; historyTopic?: string };
type Pending = { step: Step; index: number; text: string; readyAt: number; requestId?: string; tutor?: TutorContext; error?: string; materialCheck?: MaterialDiagnosticCheck };
export type Session = {
  finishedAt?: number;
  studentRole?: StudentRole;
  steps: Step[]; messages: Message[]; board: Board; activeStep: string | null; notes?: NotesState;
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
  version: 1; lastLesson: LessonId | null; theme: "light" | "dark"; appearance?: Appearance; tutorMode?: TutorMode; tutorProvider?: ModelProvider;
  portfolioReview?: string[]; sessions: Partial<Record<LessonId, Session>>; materialPractice?: MaterialPracticeRecords;
  crossRelationEdits?: RelationEdits; reviewPlan?: DailyPlan;
};

const initial: Study = { version: 1, lastLesson: null, theme: "light", sessions: {} };
export const emptySession: Session = {
  steps: [], messages: [], board: { width: 1000, height: 2000, strokes: [] }, activeStep: null,
  drafts: {}, pending: null, seenMessage: null,
};

type Snapshot = { data: Study; error: string | null; ready: boolean };
const initialSnapshot: Snapshot = { data: initial, error: null, ready: false };
let current = initialSnapshot;
let storedRaw: string | null = null;
const listeners = new Set<() => void>();
const timers = new Map<LessonId, ReturnType<typeof setTimeout>>();
const requests = new Map<LessonId, AbortController>();
const noteRequests = new Map<LessonId, AbortController>();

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
  for (const request of noteRequests.values()) request.abort();
  noteRequests.clear();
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


// ---- 自由书写与标黄提问 ----

export function updateNotes(id: LessonId, update: (notes: NotesState) => NotesState) {
  updateSession(id, session => {
    const notes = session.notes ?? emptyNotes;
    const next = update(notes);
    return next === notes ? session : { ...session, notes: next };
  });
}

export function setNotesText(id: LessonId, text: string) {
  if (text.length > maxNotesLength) return;
  updateSession(id, session => {
    const notes = session.notes ?? emptyNotes;
    if (notes.text === text) return session;
    return { ...session, finishedAt: undefined, notes: { ...notes, text } };
  });
}

export function setNotesMode(id: LessonId, mode: NotesMode) {
  updateNotes(id, notes => notes.mode === mode ? notes : { ...notes, mode });
}

export function startNotesReview(id: LessonId) {
  updateNotes(id, notes => notes.phase === "reviewing" ? notes : { ...notes, phase: "reviewing" });
}

export function backToWriting(id: LessonId) {
  noteRequests.get(id)?.abort();
  noteRequests.delete(id);
  updateNotes(id, notes => ({ ...notes, phase: "writing", analyzing: false, error: undefined }));
}

function recordNotesAnalysis(id: LessonId, text: string, marks: NoteMark[], error?: string) {
  updateNotes(id, notes => ({
    ...notes, analyzing: false, error, marks: error ? notes.marks : marks,
    analyzedText: error ? notes.analyzedText : text, analyzedAt: error ? notes.analyzedAt : Date.now(),
  }));
}

/** 提交当前全部文字给 AI 分析。联网模式失败时保留旧的标黄并显示错误。 */
export function analyzeNotes(id: LessonId, tutor: TutorContext, local = false) {
  const notes = current.data.sessions[id]?.notes;
  const text = notes?.text ?? "";
  if (!text.trim()) return false;
  noteRequests.get(id)?.abort();
  const request = new AbortController();
  noteRequests.set(id, request);
  updateNotes(id, saved => ({ ...saved, analyzing: true, error: undefined }));
  if (tutor.mode !== "model" || local) {
    setTimeout(() => {
      if (request.signal.aborted) return;
      noteRequests.delete(id);
      recordNotesAnalysis(id, text, analyzeNotesLocal(id, text, tutor.role, tutor.historyTopic));
    }, 350);
    return true;
  }
  const owner = workspaceOwner();
  void (async () => {
    try {
      const response = await fetch("/api/tutor/analyze", {
        method: "POST", headers: { "Content-Type": "application/json" },
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(24000)]),
        body: JSON.stringify({
          requestId: crypto.randomUUID(), lessonId: id, expectedOwner: owner, text,
          role: tutor.role, provider: tutor.provider, historyTopic: tutor.historyTopic,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "联网分析未完成。");
      if (!Array.isArray(result.reply?.marks)) throw new Error("分析结果格式不正确。");
      if (!request.signal.aborted && owner === workspaceOwner()) recordNotesAnalysis(id, text, result.reply.marks);
    } catch (error) {
      if (request.signal.aborted || owner !== workspaceOwner()) return;
      const message = error instanceof Error && error.name === "TimeoutError" ? "联网分析超时。" :
        error instanceof Error && !/fetch|load failed|network/i.test(error.message) ? error.message : "暂时无法连接分析服务。";
      recordNotesAnalysis(id, text, [], message);
    } finally {
      if (noteRequests.get(id) === request) noteRequests.delete(id);
    }
  })();
  return true;
}

/** 把一处标黄所在的句子作为一步加入对话，由 AI 学生先提出该处的问题。 */
export function askAboutMark(id: LessonId, mark: NoteMark, tutor: TutorContext): Step {
  const formula = extractFormulas(mark.quote).join("\n");
  let result: Step | undefined;
  updateSession(id, session => {
    if (session.pending) return session;
    const existing = session.steps.find(step => step.text === mark.quote);
    const step = existing ?? { ...newStep(), text: mark.quote, formula };
    result = step;
    const index = session.steps.findIndex(item => item.id === step.id);
    const position = index < 0 ? session.steps.length : index;
    const hint = (mark.hint ?? "justification") as TutorReply["hint"];
    const reply: TutorReply = {
      text: mark.question, role: tutor.role, mode: tutor.mode, outcome: "needs-explanation", hint, evidence: [],
    };
    const userId = crypto.randomUUID();
    const messages: Message[] = [
      ...session.messages,
      { id: userId, role: "user", text: mark.quote, step, index: position },
      { id: crypto.randomUUID(), role: "student", text: mark.question, step, index: position, assessment: reply, replyTo: userId },
    ];
    const gap = assessmentGap(step.formula, step.text, mark.quote, reply);
    const marked = { ...step, outcome: step.outcome === "explained" ? step.outcome : "needs-explanation" as const, gap };
    return {
      ...session, activeStep: step.id, messages, finishedAt: undefined,
      steps: index < 0 ? [...session.steps, marked] : session.steps.map(item => item.id === step.id ? marked : item),
      notes: session.notes ? { ...session.notes, asked: [...new Set([...(session.notes.asked ?? []), mark.id])] } : session.notes,
    };
  });
  return result!;
}

/** 结束讲解前，把自由书写的段落整理成分步记录，已有步骤保持不变。 */
export function syncNotesSteps(id: LessonId) {
  updateSession(id, session => {
    const text = session.notes?.text ?? "";
    const additions = notesToSteps(text).filter(item => !session.steps.some(step => step.text.trim() && (item.text.includes(step.text.trim()) || step.text.includes(item.text))))
      .map(item => ({ ...newStep(), ...item }));
    return additions.length ? { ...session, steps: [...session.steps, ...additions] } : session;
  });
}

export function changeStepMarkdown(id: LessonId, stepId: string, markdown: string) {
  const formula = extractFormulas(markdown).join("\n");
  updateSession(id, session => ({
    ...session,
    finishedAt: session.steps.some(step => step.id === stepId && (step.text !== markdown || step.formula !== formula)) ? undefined : session.finishedAt,
    steps: session.steps.map(step => step.id === stepId && (step.text !== markdown || step.formula !== formula)
      ? { ...step, text: markdown, formula, revision: step.revision + 1, outcome: undefined, evidence: undefined, gap: undefined }
      : step),
  }));
}

export function readStudy() {
  load();
  return current.data;
}

export function setReviewPlan(plan: DailyPlan | undefined) {
  updateStudy(study => ({ ...study, reviewPlan: plan }));
}

export function setRelationEdits(edits: RelationEdits | undefined) {
  updateStudy(study => ({ ...study, crossRelationEdits: edits }));
}
