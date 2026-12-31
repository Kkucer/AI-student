"use client";

import { useSyncExternalStore } from "react";
import type { Plan, LessonSupport } from "@/lib/whyboard/types";
import { supportPatch } from "@/lib/whyboard/lesson-support";
import type { Progress } from "@/lib/whyboard/progress";
import type { FlowChange, FlowSession } from "@/lib/whyboard/flow";

export type SavedSession = { lecture?:boolean; sessionId: string; plan: Plan; completed: number; total: number; updated: number; noteUpdated?:number; progress?: Progress; flow?: FlowSession };
const key = "whyboard:sessions:v1";
const empty: SavedSession[] = [];
let cached: SavedSession[] = empty;
let previous: string | null | undefined;
let memoryOnly = false;

function validSession(value: unknown): value is SavedSession {
  if (!value || typeof value !== "object") return false;
  const record = value as SavedSession;
  const plan = record.plan;
  return typeof record.sessionId === "string" && Number.isFinite(record.updated) && Number.isInteger(record.completed) && Number.isInteger(record.total) && !!plan &&
    typeof plan.id === "string" && typeof plan.title === "string" && typeof plan.question === "string" &&
    typeof plan.subject === "string" && (plan.source === "local" || plan.source === "model") &&
    typeof plan.answer === "string" && (plan.links === undefined || (Array.isArray(plan.links) && plan.links.every(link => typeof link === "string"))) && Array.isArray(plan.suggestions) && plan.suggestions.every(item => typeof item === "string") &&
    Array.isArray(plan.steps) && (plan.steps.length > 0 || !!plan.answer.trim()) && plan.steps.every(step => step && [step.id,step.title,step.result,step.hint].every(field => typeof field === "string"));
}

function snapshot(): SavedSession[] {
  if (typeof window === "undefined") return empty;
  try {
    const raw = localStorage.getItem(key);
    if (memoryOnly || raw === previous) return cached;
    previous = raw;
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cached = Array.isArray(parsed) ? parsed.filter(validSession) : empty;
  } catch { return cached; }
  return cached;
}
function subscribe(notify: () => void) {
  function storage(event: StorageEvent) { if (event.key === key || event.key === null) notify(); }
  window.addEventListener("storage", storage);
  window.addEventListener("whyboard-saved", notify);
  return () => { window.removeEventListener("storage", storage); window.removeEventListener("whyboard-saved", notify); };
}
export function useSessions() { return useSyncExternalStore(subscribe, snapshot, () => empty); }
export {snapshot as readSessions};
const noSubscription = () => () => {};
export function useHydrated() { return useSyncExternalStore(noSubscription, () => true, () => false); }

function save(records: SavedSession[]) {
  const serialized = JSON.stringify(records);
  try { localStorage.setItem(key,serialized); previous = serialized; memoryOnly = false; }
  catch { memoryOnly = true; }
  cached = records;
  window.dispatchEvent(new Event("whyboard-saved"));
  return !memoryOnly;
}
export function createSession(plan: Plan, flow?:FlowSession, lecture=false) {
  const sessionId = crypto.randomUUID();
  const session = { sessionId, plan, flow, lecture, completed: 0, total: 1, updated: Date.now() };
  save([session,...snapshot()]);
  return sessionId;
}
export function savePreparedPlan(sessionId: string, plan: Pick<Plan,"id"|"guide"> & Partial<Pick<Plan,"subject"|"atlas"|"missingSupport">>,support?:LessonSupport) {
  const rows = snapshot();
  const session = rows.find(row => row.sessionId === sessionId);
  if (!session || session.plan.id!==plan.id) return;
  const patch=support && supportPatch(session.plan,plan.subject??session.plan.subject,support);
  save([{...session,noteUpdated:session.noteUpdated??session.updated,plan:{...session.plan,...plan,...patch},updated:Date.now()},...rows.filter(row=>row!==session)]);
}
export function saveDeskFlow(sessionId: string, change:FlowChange) {
  const rows=snapshot();
  const session=rows.find(row=>row.sessionId===sessionId);
  if (session?.flow) save([{...session,noteUpdated:change.supplement ? Date.now() : session.noteUpdated??session.updated,flow:{...session.flow,...change},updated:Date.now()},...rows.filter(row=>row!==session)]);
}
export function saveGuideProgress(sessionId: string, progress: Progress) {
  const rows = snapshot();
  const session = rows.find(row => row.sessionId === sessionId);
  if (session) save([{...session,noteUpdated:session.noteUpdated??session.updated,progress,updated:Date.now()},...rows.filter(row=>row!==session)]);
}
export function keepProgress(event: Event) {
  const info: unknown = (event as CustomEvent).detail;
  if (!info || typeof info !== "object") return;
  const {sessionId,completed,total} = info as Pick<SavedSession,"sessionId"|"completed"|"total">;
  if (!Number.isInteger(completed) || !Number.isInteger(total) || total < 1 || completed < 0 || completed > total) return;
  const sessions = snapshot();
  const old = sessions.find(session=>session.sessionId===sessionId);
  if (!old || (old.completed===completed && old.total===total)) return;
  save([{...old,noteUpdated:old.noteUpdated??old.updated,completed,total,updated:Date.now()},...sessions.filter(session=>session!==old)]);
}
export function isTemporarySession() { return memoryOnly; }

export function dateText(time:number,full=false) {
  return new Intl.DateTimeFormat("zh-CN",full ? {year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"} : {month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(time);
}
