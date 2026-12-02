"use client";

import { useMemo, useSyncExternalStore } from "react";
import { isPortfolioCourseId } from "./course-portfolio";
import type { MaterialBlock, MaterialEvidence, MaterialJob } from "./material-types";

type Transcript = Pick<MaterialBlock, "transcript" | "transcriptOrigin">;
type Recovery = Pick<MaterialJob, "title" | "courseId" | "points" | "links" | "connections"> & {
  sessionId: string;
  baseRevision: string | null;
  transcripts: Record<string, Transcript>;
};
type Recoveries = Partial<Record<string, Recovery>>;

const changed = "feynman-material-recovery-changed";
const fallback = new Map<string, string>();
const keyFor = (owner: string | null) => "feynman-material-recovery.v1:" + (owner ?? "guest");

function read(key: string) {
  const pending = fallback.get(key);
  if (pending !== undefined) return "0" + pending;
  try { return "1" + (sessionStorage.getItem(key) ?? ""); } catch { return "1"; }
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}

function evidenceShape(evidence: MaterialEvidence | undefined) {
  return evidence === undefined || !!evidence && typeof evidence.blockId === "string" && typeof evidence.quote === "string";
}

function readRecoveries(raw: string): Recoveries {
  try {
    const book: unknown = JSON.parse(raw);
    if (!book || typeof book !== "object" || Array.isArray(book)) return {};
    return Object.fromEntries(Object.entries(book).filter(([, value]) =>
      typeof value?.sessionId === "string" && (value.baseRevision === null || typeof value.baseRevision === "string") &&
      typeof value.title === "string" && (value.courseId === undefined || isPortfolioCourseId(value.courseId)) &&
      value.transcripts && typeof value.transcripts === "object" && !Array.isArray(value.transcripts) &&
      Array.isArray(value.points) && value.points.every((point: MaterialJob["points"][number]) =>
        point && typeof point.id === "string" && typeof point.title === "string" && typeof point.criterion === "string" &&
        stringList(point.blockIds) && stringList(point.formulas) && evidenceShape(point.evidence)) &&
      Array.isArray(value.links) && value.links.every((link: MaterialJob["links"][number]) =>
        link && typeof link.from === "string" && typeof link.to === "string" && evidenceShape(link.evidence)) &&
      (value.connections === undefined || Array.isArray(value.connections) && value.connections.every((item: unknown) =>
        !!item && typeof item === "object" && ["pointId", "conceptId", "blockId", "quote", "reason"].every(field =>
          typeof (item as Record<string, unknown>)[field] === "string")))));
  } catch { return {}; }
}

function store(key: string, records: Recoveries) {
  const raw = JSON.stringify(records);
  try {
    sessionStorage.setItem(key, raw);
    fallback.delete(key);
  } catch { fallback.set(key, raw); }
  window.dispatchEvent(new Event(changed));
}

function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh);
  return () => window.removeEventListener(changed, refresh);
}

export function useMaterialRecoveries(owner: string | null) {
  const snapshot = useSyncExternalStore(subscribe, () => read(keyFor(owner)), () => "1");
  return useMemo(() => ({ saved: snapshot[0] === "1", drafts: readRecoveries(snapshot.slice(1)) }), [snapshot]);
}

function editableTranscript(block: MaterialBlock) {
  return block.location.kind !== "lines" && !block.text.trim();
}

export function rememberMaterialRecovery(owner: string | null, job: MaterialJob) {
  const key = keyFor(owner);
  const revision: Recovery = {
    sessionId: crypto.randomUUID(), baseRevision: job.editRevision ?? null,
    title: job.title, courseId: job.courseId, points: job.points, links: job.links, connections: job.connections,
    transcripts: Object.fromEntries(job.blocks.filter(editableTranscript).map(block => [block.id, {
      transcript: block.transcript, transcriptOrigin: block.transcriptOrigin,
    }])),
  };
  store(key, { ...readRecoveries(read(key).slice(1)), [job.id]: revision });
}

export function retryMaterialRecovery(owner: string | null) {
  const key = keyFor(owner);
  store(key, readRecoveries(read(key).slice(1)));
}

export function restoreMaterialRecovery(job: MaterialJob, recovery: Recovery) {
  const { title, courseId, points, links, connections, transcripts } = recovery;
  return {
    ...job, title, courseId, points, links, connections,
    blocks: job.blocks.map(block => {
      const source = editableTranscript(block) ? transcripts[block.id] : undefined;
      if (!source || typeof source !== "object") return block;
      return { ...block, transcript: typeof source.transcript === "string" ? source.transcript : undefined,
        transcriptOrigin: source.transcriptOrigin === "docling" || source.transcriptOrigin === "vision" || source.transcriptOrigin === "model"
          ? source.transcriptOrigin : undefined };
    }),
  };
}

export function clearMaterialRecovery(owner: string | null, id: string, sessionId: string) {
  const key = keyFor(owner);
  const records = readRecoveries(read(key).slice(1));
  if (records[id]?.sessionId !== sessionId) return;
  delete records[id];
  store(key, records);
}
