"use client";

import { useCallback, useSyncExternalStore } from "react";
import { isRevision, type Revision } from "@/lib/whyboard/lecture";
import type { ConceptPlan, LessonSupport } from "@/lib/whyboard/types";
import { supportPatch } from "@/lib/whyboard/lesson-support";
import type { Progress } from "@/lib/whyboard/progress";
import type { FlowChange, FlowSession } from "@/lib/whyboard/flow";

export type ConceptSession = { lecture?:boolean; sessionId: string; plan: ConceptPlan; updated: number; noteUpdated?:number; progress?: Progress; flow?: FlowSession };
export type Passage = { sectionId: string; quote: string; at?: number };
export type Annotation = { start: number; end: number; quote: string; comment: string };
export type Assessment = { text: string; passed: boolean; summary: string; annotations: Annotation[]; missing: string[] };
export type ConceptMessage = { id: string; role: "user" | "assistant"; content: string; passage?: Passage; inline?:"formula"|"depth" };
export type Notebook = {
  mode: "read" | "recall";
  read: boolean;
  draft: string;
  draftVersion: number;
  assessment: Assessment | null;
  messages: ConceptMessage[];
  revisions:Revision[];
  question: string;
  quizQuestion?: string;
  passage: Passage | null;
};

const sessionKey = "whyboard:concept:sessions:v1";
const notebookKey = (id: string) => `whyboard:concept:notes:v1:${id}`;
const emptySessions: ConceptSession[] = [];
const blank: Notebook = { mode: "read", read: false, draft: "", draftVersion: 0, assessment: null, messages: [], revisions:[], question: "", passage: null };
const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const isString = (x: unknown): x is string => typeof x === "string";
const isStrings = (x: unknown): x is string[] => Array.isArray(x) && x.every(isString);

export function isConceptPlan(x: unknown): x is ConceptPlan {
  if (!isObject(x) || ![x.id, x.title, x.subject, x.question].every(isString) || !x.id || !x.title || (x.source !== "local" && x.source !== "model")) return false;
  if (!isStrings(x.prerequisites) || !isStrings(x.suggestions) || !isStrings(x.links)) return false;
  if (x.prerequisiteNotes !== undefined && !(Array.isArray(x.prerequisiteNotes) && x.prerequisiteNotes.every(item => isObject(item) && isString(item.title) && isString(item.body)))) return false;
  return Array.isArray(x.sections) && x.sections.length > 0 && x.sections.every(s => isObject(s) && isString(s.id) && s.id.length > 0 && isString(s.title) && isString(s.body)) &&
    new Set(x.sections.map(s => s.id)).size === x.sections.length;
}
function isSession(x: unknown): x is ConceptSession {
  return isObject(x) && isString(x.sessionId) && isConceptPlan(x.plan) && typeof x.updated === "number" && Number.isFinite(x.updated);
}
function isPassage(x: unknown): x is Passage {
  return isObject(x) && isString(x.quote) && isString(x.sectionId);
}
function isMessage(x: unknown): x is ConceptMessage {
  return isObject(x) && isString(x.id) && (x.role === "user" || x.role === "assistant") && isString(x.content) && (!x.passage || isPassage(x.passage));
}

/** Only paint notes that can be located, verbatim, in this exact submission. Offsets use UTF-16. */
export function readAssessment(input: unknown, text: string): Assessment {
  if (!isObject(input) || typeof input.passed !== "boolean" || !isString(input.summary) || !isStrings(input.missing) || !Array.isArray(input.annotations)) throw new Error("批注结构不完整，请重新提交复述。");
  const annotations = input.annotations.map((entry: unknown) => {
    if (!isObject(entry) || !Number.isSafeInteger(entry.start) || !Number.isSafeInteger(entry.end) || !isString(entry.quote) || !isString(entry.comment)) throw new Error("批注缺少原文位置，请重新提交复述。");
    const { start, end } = entry as { start: number; end: number };
    if (start < 0 || end > text.length || end <= start || text.slice(start, end) !== entry.quote) throw new Error("批注和这份原文不匹配，请重新提交复述。");
    return { start, end, quote: entry.quote, comment: entry.comment };
  }).sort((a,b) => a.start - b.start);
  if (annotations.some((item,i) => i > 0 && item.start < annotations[i - 1].end)) throw new Error("批注位置重叠，请重新提交复述。");
  return { text, passed: input.passed, summary: input.summary, annotations, missing: input.missing };
}

function decodeNotebook(value: unknown): Notebook {
  if (!isObject(value)) return blank;
  const draft = isString(value.draft) ? value.draft : "";
  let assessment: Assessment | null = null;
  if (isObject(value.assessment) && value.assessment.text === draft) {
    try { assessment = readAssessment(value.assessment, draft); } catch { /* Keep the draft when a persisted annotation is invalid. */ }
  }
  return {
    mode: value.mode === "recall" ? "recall" : "read", read: value.read === true,
    draft, draftVersion: Number.isSafeInteger(value.draftVersion) ? value.draftVersion as number : 0, assessment,
    ...(isString(value.quizQuestion) && {quizQuestion:value.quizQuestion}),
    question: isString(value.question) ? value.question : "", passage: isPassage(value.passage) ? value.passage : null,
    revisions:Array.isArray(value.revisions) ? value.revisions.filter(isRevision) : [],
    messages: Array.isArray(value.messages) ? value.messages.filter(isMessage) : [],
  };
}

// The index and each notebook live separately. Typing in one lesson does not rewrite other lessons.
const cache = new Map<string, { raw: string | null; value: unknown }>();
const unsaved = new Set<string>();
const changeEvent = "whyboard-concept-storage";
function load<T>(key: string, initial: T, decode: (input: unknown) => T): T {
  if (typeof window === "undefined") return initial;
  const previous = cache.get(key);
  if (unsaved.has(key) && previous) return previous.value as T;
  try {
    const raw = localStorage.getItem(key);
    if (previous && raw === previous.raw) return previous.value as T;
    let value = initial;
    if (raw) try { value = decode(JSON.parse(raw)); } catch { /* Preserve other books if one entry is damaged. */ }
    cache.set(key,{raw,value});
    return value;
  } catch { return previous ? previous.value as T : initial; }
}
function store<T>(key: string, value: T) {
  const raw = JSON.stringify(value);
  try { localStorage.setItem(key, raw); unsaved.delete(key); }
  catch { unsaved.add(key); }
  cache.set(key,{raw,value});
  window.dispatchEvent(new CustomEvent(changeEvent,{detail:key}));
}
function subscribe(key: string, notify: () => void) {
  const remote = (event: StorageEvent) => { if (event.key === null || event.key === key) notify(); };
  const local = (event: Event) => { if ((event as CustomEvent<string>).detail === key) notify(); };
  window.addEventListener("storage", remote);
  window.addEventListener(changeEvent, local);
  return () => { window.removeEventListener("storage", remote); window.removeEventListener(changeEvent, local); };
}
const sessions = () => load(sessionKey, emptySessions, input => Array.isArray(input) ? input.filter(isSession) : emptySessions);
export {sessions as readConceptSessions};
const subscribeSessions = (notify: () => void) => subscribe(sessionKey, notify);
export function useConceptSessions(): ConceptSession[] {
  return useSyncExternalStore(subscribeSessions, sessions, () => emptySessions);
}
export function createConceptSession(plan: ConceptPlan, flow?:FlowSession, lecture=false): string {
  if (!isConceptPlan(plan)) throw new Error("概念讲解不完整，请重新生成。");
  const sessionId = crypto.randomUUID();
  store(sessionKey,[{sessionId,plan,flow,lecture,updated:Date.now()}, ...sessions()]);
  return sessionId;
}
export function savePreparedConceptPlan(sessionId: string, plan: Pick<ConceptPlan,"id"|"guide"> & Partial<Pick<ConceptPlan,"subject"|"atlas"|"missingSupport">>,support?:LessonSupport) {
  const rows = sessions();
  const session = rows.find(row => row.sessionId === sessionId);
  if (!session || session.plan.id!==plan.id) return;
  const patch=support && supportPatch(session.plan,plan.subject??session.plan.subject,support);
  store(sessionKey,[{...session,noteUpdated:session.noteUpdated??session.updated,plan:{...session.plan,...plan,...patch},updated:Date.now()},...rows.filter(row=>row!==session)]);
}
export function saveConceptFlow(sessionId:string,change:FlowChange) {
  const rows=sessions();
  const session=rows.find(row=>row.sessionId===sessionId);
  if (session?.flow) store(sessionKey,[{...session,noteUpdated:change.supplement ? Date.now() : session.noteUpdated??session.updated,flow:{...session.flow,...change},updated:Date.now()},...rows.filter(row=>row!==session)]);
}
export function saveConceptProgress(sessionId: string, progress: Progress) {
  const rows = sessions();
  const session = rows.find(row => row.sessionId === sessionId);
  if (session) store(sessionKey,[{...session,noteUpdated:session.noteUpdated??session.updated,progress,updated:Date.now()},...rows.filter(row=>row!==session)]);
}
export const getNotebook = (id: string) => load(notebookKey(id),blank,decodeNotebook);
export function useNotebook(id: string) {
  const listen = useCallback((notify: () => void) => subscribe(notebookKey(id),notify),[id]);
  return useSyncExternalStore(listen, () => getNotebook(id), () => blank);
}
export function updateNotebook(id: string, update: (previous: Notebook) => Notebook, activity = false) {
  const prev = getNotebook(id);
  const next = update(prev);
  if (prev === next) return;
  store(notebookKey(id),next);
  if (activity) {
    const all = sessions();
    const current = all.find(entry => entry.sessionId === id);
    if (current) store(sessionKey, [{...current,noteUpdated:current.noteUpdated??current.updated,updated:Date.now()},...all.filter(entry => entry !== current)]);
  }
}
export function isNotebookTemporary(id: string) { return unsaved.has(notebookKey(id)) || unsaved.has(sessionKey); }
