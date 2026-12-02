"use client";

import { reviewsKey as key } from "./account-types";
import { readPart, workspaceOwner, writePart, workspaceScopeChanged } from "./workspace-storage";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createEmptyCard, fsrs, type CardInput, type Grade } from "ts-fsrs";
import { concepts, evidenceFor, historicalReviewTurn, mapStatus, stepNeedsExplanation, type Concept } from "./knowledge";
import { featuredLesson, type LessonId } from "./lessons";
import { stepHasContent } from "./notebook";
import { updateStudy, type Session } from "./study";

type Attempt = { id: string; rating: Grade; reviewedAt: string; recall: string; dueAt: string; timeMs: number; stallMs?: number; prompts: number; skipped: boolean };
export type ReviewRecord = { card?: CardInput; addedAt: string; history: Attempt[] };
type Records = Record<string, ReviewRecord>;
type Sessions = Partial<Record<LessonId, Session>>;

const changed = "feynman-concept-reviews-change";
const empty: Records = {};
let cachedRaw: string | null = null;
let cached = empty;
let cachedOwner = workspaceOwner();

function read() {
  const owner = workspaceOwner();
  if (owner !== cachedOwner) {
    cachedOwner = owner;
    cachedRaw = null;
    cached = empty;
  }
  const raw = readPart(key);
  if (raw !== cachedRaw) {
    const decoded: Records = raw ? JSON.parse(raw) : empty;
    if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw Error("无法读取复习记录");
    cachedRaw = raw;
    cached = decoded;
  }
  return cached;
}

function save(records: Records) {
  const raw = JSON.stringify(records);
  writePart(key, raw);
  cachedRaw = raw;
  cached = records;
  window.dispatchEvent(new Event(changed));
}

function snapshot() {
  try { return read(); } catch { return cached; }
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  window.addEventListener(workspaceScopeChanged, listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener(workspaceScopeChanged, listener);
  };
}

export function useReviewRecords() {
  return useSyncExternalStore(subscribe, snapshot, () => empty);
}

export function useReviewClock() {
  const [time, setTime] = useState(0);
  useEffect(() => {
    const tick = () => setTime(Date.now());
    const initial = setTimeout(tick, 0);
    const interval = setInterval(tick, 10_000);
    window.addEventListener("focus", tick);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return time;
}

export function addReviews(nodes: Concept[]) {
  addReviewIds(nodes.map(node => node.id));
}

export function addReviewIds(ids: string[]) {
  const records = read();
  const missing = ids.filter(id => !records[id]);
  if (!missing.length) return;
  const addedAt = new Date().toISOString();
  save({ ...records, ...Object.fromEntries(missing.map(id => [id, { addedAt, history: [] }])) });
}

export function reviewAnchorId(id: string) {
  return "review-" + id;
}

export function reviewHref(id: string) {
  return "/review#" + encodeURIComponent(reviewAnchorId(id));
}

function reviewEvidence(node: Concept, sessions: Sessions) {
  const evidence = evidenceFor(node, sessions);
  const point = node.point;
  const passed = evidence.findLast(step => point ? step.evidence?.includes(point) : step.outcome === "explained");
  const gaps = evidence.filter(step => stepNeedsExplanation(node, step));
  const session = node.lessonId ? sessions[node.lessonId] : undefined;
  const attempted = session && gaps.findLast(step => attemptedGap(session, step));
  const gap = attempted ?? (passed ? undefined : gaps.at(-1));
  const wholeTheorem = node.id === featuredLesson.id;
  const eligible = wholeTheorem ? mapStatus(node, sessions) === "verified" : !!(passed || attempted);
  return { step: gap ?? passed ?? evidence.findLast(step => step.outcome === "explained"), gap, eligible };
}

function attemptedGap(session: Session, step: { id: string; revision: number }) {
  const replies = session.messages.filter(message => message.role === "student" && message.step.id === step.id &&
    message.step.revision === step.revision && message.assessment?.outcome === "needs-explanation");
  return !replies.length || replies.some(message => message.assessment?.hint !== "answer-request");
}

export async function finishLessonReview(lessonId: LessonId) {
  const owner = workspaceOwner();
  const finish = async () => {
    if (workspaceOwner() !== owner) return;
    let cards: string[] = [];
    updateStudy(study => {
      const session = study.sessions[lessonId];
      if (!session || session.pending || !session.steps.some(stepHasContent)) return study;
      cards = concepts.filter(node => node.lessonId === lessonId && reviewEvidence(node, study.sessions).eligible).map(node => node.id);
      return session.finishedAt ? study : {
        ...study, sessions: { ...study.sessions, [lessonId]: { ...session, finishedAt: Date.now() } },
      };
    });
    if (cards.length) addReviewIds(cards);
  };
  if (navigator.locks) await navigator.locks.request(key, finish);
  else await finish();
}

export function reviewCards(sessions: Sessions, records: Records) {
  return concepts.flatMap(node => {
    const session = node.lessonId && sessions[node.lessonId];
    const record = records[node.id];
    if (!record && (!session || !session.finishedAt)) return [];
    const evidence = reviewEvidence(node, sessions);
    const completed = !!(session && session.finishedAt && evidence.eligible);
    if (!record && !completed) return [];
    const archive = !evidence.step && session ? historicalReviewTurn(node, session) : undefined;
    const last = record?.history.at(-1);
    const dueAt = last?.dueAt ?? record?.addedAt ?? new Date(session && session.finishedAt || 0).toISOString();
    const needsExplanation = !!evidence.gap || (archive?.assessment?.outcome === "needs-explanation" &&
      (!node.point || !archive.assessment.evidence.includes(node.point)));
    return [{ node, step: evidence.step ?? archive?.step, priorTurn: archive?.id, needsExplanation,
      dueAt, lastAttempt: last?.id ?? null, reviewed: !!last, firstAutomatic: completed && !last }];
  });
}

export async function rateReview(node: Concept, rating: Grade, recall: string, attemptId: string, expectedLastId: string | null, context: Pick<Attempt, "timeMs" | "stallMs" | "prompts" | "skipped">) {
  return rateReviewId(node.id, rating, recall, attemptId, expectedLastId, context);
}

export async function rateReviewId(id: string, rating: Grade, recall: string, attemptId: string, expectedLastId: string | null, context: Pick<Attempt, "timeMs" | "stallMs" | "prompts" | "skipped">) {
  const owner = workspaceOwner();
  const update = async () => {
    if (owner !== workspaceOwner()) throw Error("账户已切换，请在原工作区继续复习。");
    const records = read();
    const previous = records[id];
    const existing = previous?.history.find(item => item.id === attemptId);
    if (existing) return existing.dueAt;
    if ((previous?.history.at(-1)?.id ?? null) !== expectedLastId) throw Error("此知识点已在其他窗口完成复习，请打开最新卡片。");
    const now = new Date();
    const { card } = fsrs({ enable_fuzz: false }).next(previous?.card ?? createEmptyCard(now), now, rating);
    const dueAt = card.due.toISOString();
    const reviewedAt = now.toISOString();
    const attempt = { id: attemptId, rating, reviewedAt, recall, dueAt, ...context };
    const record = { addedAt: previous?.addedAt ?? reviewedAt, card, history: [...(previous?.history ?? []), attempt] };
    save({ ...records, [id]: record });
    return dueAt;
  };
  return navigator.locks ? navigator.locks.request(key, update) : update();
}
