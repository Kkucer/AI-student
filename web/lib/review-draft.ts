"use client";

import { useMemo, useSyncExternalStore } from "react";
import { uuidPattern } from "./account-types";
import type { RecallResult } from "./recall";

type DraftTarget = { id: string; lastAttempt: string | null; step?: { id: string; revision: number } };
export type ReviewDraft = {
  id: string;
  cardId: string;
  baseAttempt: string | null;
  stepId: string | null;
  revision: number | null;
  recall: string;
  elapsed: number;
  firstInput: number | null;
  result: RecallResult | null;
  reusedText: boolean;
};

type Drafts = Record<string, ReviewDraft>;
const changed = "feynman-review-drafts-changed";
const fallback = new Map<string, string>();
const keyFor = (owner: string | null) => "feynman-review-drafts.v1:" + (owner ?? "guest");

function read(key: string) {
  const unsaved = fallback.get(key);
  if (unsaved !== undefined) return unsaved;
  try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; }
}

function validDuration(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function records(raw: string): Drafts {
  try {
    const book: unknown = JSON.parse(raw);
    if (!book || typeof book !== "object" || Array.isArray(book)) return {};
    return Object.fromEntries(Object.entries(book).filter(([cardId, value]) => value && value.cardId === cardId &&
      typeof value.id === "string" && uuidPattern.test(value.id) &&
      (value.baseAttempt === null || typeof value.baseAttempt === "string") &&
      (value.stepId === null || typeof value.stepId === "string") &&
      (value.revision === null || Number.isInteger(value.revision)) &&
      typeof value.recall === "string" && typeof value.reusedText === "boolean" && validDuration(value.elapsed) &&
      (value.firstInput === null || validDuration(value.firstInput) && value.firstInput <= value.elapsed) &&
      (value.result === null || (value.result && validDuration(value.result.timeMs) && validDuration(value.result.stallMs) &&
        value.result.stallMs <= value.result.timeMs && Number.isInteger(value.result.prompts) && value.result.prompts >= 0 &&
        typeof value.result.skipped === "boolean"))));
  } catch { return {}; }
}

function store(key: string, draftBook: Drafts) {
  const raw = JSON.stringify(draftBook);
  let stored = false;
  try {
    sessionStorage.setItem(key, raw);
    fallback.delete(key);
    stored = true;
  } catch {
    fallback.set(key, raw);
  }
  window.dispatchEvent(new Event(changed));
  return stored;
}

function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh);
  return () => window.removeEventListener(changed, refresh);
}

export function useReviewDrafts(owner: string | null) {
  const raw = useSyncExternalStore(subscribe, () => read(keyFor(owner)), () => "");
  return useMemo(() => records(raw), [raw]);
}

export function reviewDraftStored(owner: string | null) {
  return !fallback.has(keyFor(owner));
}

export function newReviewDraft(card: DraftTarget, recall = ""): ReviewDraft {
  return {
    id: crypto.randomUUID(), cardId: card.id, baseAttempt: card.lastAttempt,
    stepId: card.step?.id ?? null, revision: card.step?.revision ?? null, recall,
    elapsed: 0, firstInput: null, result: null, reusedText: !!recall,
  };
}

export function reviewDraftMatches(draft: ReviewDraft, card: DraftTarget) {
  return draft.cardId === card.id && draft.baseAttempt === card.lastAttempt &&
    draft.stepId === (card.step?.id ?? null) && draft.revision === (card.step?.revision ?? null);
}

export function saveReviewDraft(owner: string | null, draft: ReviewDraft, start = false) {
  const key = keyFor(owner);
  const book = records(read(key));
  if (!start && book[draft.cardId]?.id !== draft.id) return false;
  return store(key, { ...book, [draft.cardId]: draft });
}

export function clearReviewDraft(owner: string | null, draft: ReviewDraft) {
  const key = keyFor(owner);
  const book = records(read(key));
  if (book[draft.cardId]?.id !== draft.id) return;
  delete book[draft.cardId];
  store(key, book);
}
