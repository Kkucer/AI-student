"use client";

import { useMemo, useSyncExternalStore } from "react";
import { isCodePath, isCodeSource, isGitHubCodeHistory, type CodeDraft } from "./code-diagnostics";
import type { DiagnosticReport, Material } from "./diagnostics";
import { isMaterialDiagnosticTarget, type MaterialDiagnosticTarget } from "./material-diagnosis";

export type DiagnosticDraft = {
  kind: Material;
  name: string;
  text: string;
  codeDraft: CodeDraft | null;
  reference?: MaterialDiagnosticTarget;
};

type DraftBook = Partial<Record<string, DiagnosticDraft>>;
export const newDiagnosticKey = "new";
export const reportDraftKey = (id: string) => "report:" + id;
export const emptyDiagnosticDraft: DiagnosticDraft = { kind: "derivation", name: "", text: "", codeDraft: null };
const changed = "feynman-diagnostic-drafts-changed";
const fallback = new Map<string, string>();
const storageKey = (owner: string | null) => "feynman-diagnostic-drafts.v1:" + (owner ?? "guest");

function read(key: string) {
  const unsaved = fallback.get(key);
  if (unsaved !== undefined) return unsaved;
  try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; }
}

function validCodeDraft(value: unknown): value is CodeDraft {
  if (!value || typeof value !== "object") return false;
  if ("kind" in value && value.kind === "local") return "path" in value && isCodePath(value.path);
  return isCodeSource(value) && value.kind === "github" && "history" in value &&
    Array.isArray(value.history) && value.history.every(isGitHubCodeHistory);
}

function decode(raw: string): DraftBook {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([id, item]) => {
      if ((id !== newDiagnosticKey && (!id.startsWith("report:") || id.length > 240)) || !item ||
          !["derivation", "notes", "code"].includes(item.kind) ||
          typeof item.name !== "string" || typeof item.text !== "string") return [];
      const draft: DiagnosticDraft = {
        kind: item.kind, name: item.name, text: item.text,
        codeDraft: item.kind === "code" && validCodeDraft(item.codeDraft) ? item.codeDraft : null,
        reference: item.kind !== "code" && isMaterialDiagnosticTarget(item.reference) ? item.reference : undefined,
      };
      return [[id, draft]];
    }));
  } catch { return {}; }
}

function store(key: string, book: DraftBook) {
  const raw = JSON.stringify(book);
  let saved = false;
  try {
    sessionStorage.setItem(key, raw);
    fallback.delete(key);
    saved = true;
  } catch { fallback.set(key, raw); }
  window.dispatchEvent(new Event(changed));
  return saved;
}

function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh);
  return () => window.removeEventListener(changed, refresh);
}

export function useDiagnosticDrafts(owner: string | null, ready: boolean) {
  const raw = useSyncExternalStore(subscribe, () => ready ? read(storageKey(owner)) : "", () => "");
  return useMemo(() => decode(raw), [raw]);
}

export function draftFromReport(report: DiagnosticReport): DiagnosticDraft {
  const source = report.codeSource;
  return {
    kind: report.kind, name: report.name, text: report.text,
    codeDraft: source?.kind === "github" ? { ...source, history: report.findings.flatMap(finding => finding.code?.history ?? []) } :
      source?.kind === "local" ? { kind: "local", path: source.path } : null,
    reference: report.comparison,
  };
}

export function diagnosticDraftsStored(owner: string | null) {
  return !fallback.has(storageKey(owner));
}

export function updateDiagnosticDraft(owner: string | null, id: string, initial: DiagnosticDraft, change: Partial<DiagnosticDraft>) {
  const key = storageKey(owner);
  const book = decode(read(key));
  return store(key, { ...book, [id]: { ...(book[id] ?? initial), ...change } });
}

export function clearDiagnosticDraft(owner: string | null, id: string) {
  const key = storageKey(owner);
  const book = decode(read(key));
  if (Object.hasOwn(book, id)) {
    delete book[id];
    return store(key, book);
  }
  return diagnosticDraftsStored(owner);
}
