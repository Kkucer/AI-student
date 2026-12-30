import { atlasContext, recordLearningBatch } from "../learning-agent/memory";
import { attachmentDisplayName, cleanAttachmentText, fileExtension, importKind } from "../whyboard/attachments";
import { resolveStudyMaterials } from "../whyboard/resolve-materials";
import { getTopic } from "./topics";
import type { AtlasCandidate, AtlasPlacement } from "./placement";
import type { TopicDetail } from "./topic-details";
import { importPointKey, type ImportComparison, type ImportOutline } from "./import-protocol";
import { hasImportContent, importCandidates, prepareImportText } from "./import-selection";

export type ImportedPoint = { id: string; title: string; existing: boolean };

export function atlasFileName(file: File) {
  return attachmentDisplayName(file.webkitRelativePath || file.name);
}

export function isAtlasMaterial(file: File) {
  return Boolean(importKind(fileExtension(file.name)));
}

export class ImportRequestError extends Error {
  constructor(message: string, readonly status: number, readonly phase?: "extract" | "compare", readonly imageRejected=false) { super(message); }
  get blocksImport() { return !this.imageRejected && [401, 402, 403, 404, 409, 422].includes(this.status); }
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, ms);
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  });
}

async function analyze<T>(input: object, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch("/api/atlas/import", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
        signal: AbortSignal.any([signal, AbortSignal.timeout(75_000)]),
      });
      const data = await response.json().catch(() => null);
      // An unsupported picture must not strand the remaining text documents.
      if (!response.ok) throw new ImportRequestError(data?.message || "模型分析暂时失败。", response.status, data?.phase,
        "materials" in input && (response.status===422 || data?.code==="vision-required"));
      if (!data) throw new ImportRequestError("接口未返回可读取的分析结果。", 502);
      return data as T;
    } catch (error) {
      signal.throwIfAborted();
      // Invalid replies already get a targeted retry on the server.
      if ("materials" in input || attempt >= 1 || (error instanceof ImportRequestError && ![429, 503].includes(error.status)) ||
          (error instanceof Error && error.name === "TimeoutError")) throw error;
      await delay(1800, signal);
    }
  }
}

function compareTopic({ id, title, subject, summary }: AtlasCandidate): AtlasCandidate {
  return { id, title, subject, summary };
}

function excerpt(text: string, quote: string) {
  const offset = text.indexOf(quote);
  if (offset < 0) throw new Error("无法在原文件中定位引文，请重新导入。");
  const start = Math.max(0, offset - 360);
  const end = Math.min(text.length, offset + quote.length + 580);
  return cleanAttachmentText(text.slice(start, end));
}

async function eventId(name: string, quote: string, placement: AtlasPlacement, details?: TopicDetail[]) {
  const text = JSON.stringify([name, quote, placement.topicId, ...[placement.parentIds, placement.dependentIds,
    placement.relatedIds, placement.mergedIds].map(values => [...new Set(values)].sort()),
    ...(details?.length ? [details.map(item => item.kind + ":" + item.body).sort()] : [])]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return "atlas-import:" + Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function saveOutline(outline: ImportOutline, text: string, name: string, progress: (message: string) => void, signal: AbortSignal) {
  const previous = atlasContext();
  const topics = outline.topics.map(compareTopic);
  const candidates = importCandidates(topics, previous);
  let results: ImportComparison[] = [];
  if (candidates.length) {
    progress(`正在与图谱中的 ${candidates.length} 个候选知识点比对…`);
    const result = await analyze<{ comparisons: ImportComparison[] }>({ action: "compare", topics, candidates }, signal);
    results = result.comparisons;
  }

  const latest = candidates.length ? atlasContext() : previous;
  const latestById = new Map(latest.map(item => [item.id, item]));
  const byKey = new Map(latest.map(item => [importPointKey(item), item]));
  const newIds = new Map<string, string>();
  const placements = new Map<string, AtlasPlacement>();
  for (const point of outline.topics) {
    const relations = results.flatMap(item => {
      const relation = item.matches.find(match => match.id === point.id)?.relation;
      return relation && latestById.has(item.id) ? [{ id: item.id, relation }] : [];
    });
    const key = importPointKey(point);
    const matches = relations.filter(item => item.relation === "same").flatMap(item => latestById.get(item.id) ?? []);
    const exact = byKey.get(key);
    if (exact && !matches.some(item => item.id === exact.id)) matches.unshift(exact);
    const existing = matches.find(item => getTopic(item.id)) ?? matches[0];
    const topicId = existing?.id ?? newIds.get(key) ?? "atlas-" + crypto.randomUUID();
    if (!existing) newIds.set(key, topicId);
    placements.set(point.id, {
      topicId, title: existing?.title ?? point.title,
      mergedIds: matches.filter(item => item.id !== topicId && !getTopic(item.id)).map(item => item.id),
      parentIds: relations.filter(item => item.relation === "prerequisite").map(item => item.id),
      dependentIds: relations.filter(item => item.relation === "dependent").map(item => item.id),
      relatedIds: [
        ...relations.filter(item => item.relation === "related").map(item => item.id),
        ...matches.filter(item => item.id !== topicId && getTopic(item.id)).map(item => item.id),
      ],
    });
  }

  for (const link of outline.links) {
    const from = placements.get(link.from), to = placements.get(link.to);
    if (!from || !to || from.topicId === to.topicId) continue;
    if (link.kind === "prerequisite") to.parentIds.push(from.topicId);
    else from.relatedIds.push(to.topicId);
  }

  const assigned = new Map<string, ImportedPoint>();
  const records = await Promise.all(outline.topics.map(async point => {
    const atlas = placements.get(point.id)!;
    const existing = latestById.get(atlas.topicId);
    assigned.set(atlas.topicId, { id: atlas.topicId, title: atlas.title, existing: Boolean(existing) });
    const id = await eventId(name, point.quote, atlas, point.details);
    return { id, topicId: atlas.topicId, title: atlas.title, atlas, kind: "imported" as const, source: "model" as const,
      materialName: name, summary: point.summary, evidence: excerpt(text, point.quote), topicDetails: point.details,
      subject: existing?.subject ?? point.subject, mode: point.mode,
      question: point.mode === "derivation" ? `推导${atlas.title}，说明成立条件。` : `讲解${atlas.title}，给出一个例子。` };
  }));
  signal.throwIfAborted();
  recordLearningBatch(records);
  return [...assigned.values()];
}

export async function importAtlasFile(file: File, signal: AbortSignal, progress: (message: string) => void,
  onExtracted: (titles: string[]) => void): Promise<{ points: ImportedPoint[]; sampled: boolean; notice?: string }> {
  signal.throwIfAborted();
  if (!file.size) return { points: [], sampled: false };
  const { importStudyMaterial } = await import("../whyboard/import-material");
  const name = atlasFileName(file);
  progress("正在读取资料…");
  const material = await importStudyMaterial(file, signal, progress, { full: true });
  signal.throwIfAborted();
  const { text, sampled } = prepareImportText(material.text);
  const [source]=material.ocrFile ? await resolveStudyMaterials([{name,text,ocrFile:material.ocrFile}],signal) : [];
  if (source?.image) {
    progress("正在提炼文件的核心知识点…");
    const outline=await analyze<ImportOutline & {visualEvidence:string}>({action:"extract",materials:[source]},signal);
    signal.throwIfAborted();
    if (!outline.topics.length) return {points:[],sampled:false};
    onExtracted(outline.topics.map(point=>point.title));
    const points=await saveOutline(outline,outline.visualEvidence,name,progress,signal);
    return {points,sampled:false};
  }
  const skipped = { points: [], sampled, notice: material.notice };
  if (!hasImportContent(text)) return skipped;
  progress(sampled ? "正在从各处原文节选提炼核心知识点…" : "正在提炼文件的核心知识点…");
  const outline = await analyze<ImportOutline>({ action: "extract", text, name }, signal);
  signal.throwIfAborted();
  if (!outline.topics.length) return skipped;
  onExtracted(outline.topics.map(point => point.title));
  const points = await saveOutline(outline, material.text, name, progress, signal);
  return { points, sampled, notice: material.notice };
}
