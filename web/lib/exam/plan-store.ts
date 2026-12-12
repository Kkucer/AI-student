"use client";

import { useSyncExternalStore } from "react";

const storageKey = "whyboard:exam-plan:v1";
const eventName = "whyboard-exam-plan";
const empty: readonly string[] = [];
let lastRaw: string | null = null;
let cached = empty;

function snapshot() {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw !== lastRaw) {
      const value:unknown = raw ? JSON.parse(raw) : null;
      cached = Array.isArray(value) ? [...new Set(value.filter((id):id is string=>
        typeof id==="string" && !!id.trim() && id.length<=200))] : empty;
      lastRaw = raw;
    }
    return cached;
  } catch { return empty; }
}

function subscribe(listener:()=>void) {
  const storage = (event:StorageEvent) => { if (event.key===storageKey || event.key===null) listener(); };
  window.addEventListener("storage",storage);
  window.addEventListener(eventName,listener);
  return ()=>{
    window.removeEventListener("storage",storage);
    window.removeEventListener(eventName,listener);
  };
}

export function useImportedExamPlan() {
  return useSyncExternalStore(subscribe,snapshot,()=>empty);
}

export function cancelExamPlan() {
  window.localStorage.removeItem(storageKey);
  window.dispatchEvent(new Event(eventName));
}

export function importExamPlan(ids:readonly string[]) {
  window.localStorage.setItem(storageKey,JSON.stringify(ids));
  window.dispatchEvent(new Event(eventName));
}
