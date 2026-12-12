import { atlasContext, recordLearningBatch } from "../learning-agent/memory";
import { attachmentDisplayName, cleanAttachmentText, fileExtension, importKind } from "../whyboard/attachments";
import { getTopic } from "./topics";
import type { AtlasCandidate, AtlasPlacement } from "./placement";
import type { TopicDetail } from "./topic-details";
import {
  atlasImportCandidateBatch, materialChunks, type ImportComparison, type ImportOutline,
} from "./import-protocol";

export function atlasFileName(file: File) {
  return attachmentDisplayName(file.webkitRelativePath || file.name);
}

export function isAtlasMaterial(file: File) {
  return Boolean(importKind(fileExtension(file.name)));
}

export class ImportRequestError extends Error {
  constructor(message: string, readonly status: number, readonly phase?: "extract" | "compare") { super(message); }
  get blocksImport() { return [401, 402, 403, 404, 409, 422].includes(this.status); }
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

async function analyze<T>(input: object, signal: AbortSignal, splitOnInvalid = false): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch("/api/atlas/import", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
        signal: AbortSignal.any([signal, AbortSignal.timeout(75_000)]),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new ImportRequestError(data?.message || "模型分析暂时失败。", response.status, data?.phase);
      if (!data) throw new ImportRequestError("接口未返回可读取的分析结果。", 502);
      return data as T;
    } catch (error) {
      signal.throwIfAborted();
      if (attempt >= 2 || (error instanceof ImportRequestError &&
          (!([429, 502, 503, 504].includes(error.status)) || (splitOnInvalid && error.status === 502)))) throw error;
      await delay(1800 * 2 ** attempt, signal);
    }
  }
}

const pointKey = (point: Pick<AtlasCandidate, "title" | "subject">) =>
  point.subject + ":" + point.title.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();

function compareTopic({ id, title, subject, summary }: AtlasCandidate): AtlasCandidate {
  return { id, title, subject, summary };
}

function excerpt(text: string, quote: string) {
  const offset = text.indexOf(quote);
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
  if (!outline.topics.length) return [];
  const previous = atlasContext();
  const results: ImportComparison[] = [];
  const topics = outline.topics.map(compareTopic);
  async function compare(candidates: AtlasCandidate[]) {
    try {
      const result = await analyze<{ comparisons: ImportComparison[] }>(
        { action: "compare", topics, candidates }, signal, candidates.length > 1);
      results.push(...result.comparisons);
    } catch (error) {
      if (!(error instanceof ImportRequestError) || error.status !== 502 || candidates.length < 2) throw error;
      const middle = Math.floor(candidates.length / 2);
      await compare(candidates.slice(0, middle));
      await compare(candidates.slice(middle));
    }
  }
  for (let start = 0; start < previous.length; start += atlasImportCandidateBatch) {
    progress(`已提取 ${topics.length} 个知识点，正在比对已有图谱（${start} / ${previous.length}）…`);
    await compare(previous.slice(start, start + atlasImportCandidateBatch));
  }

  const latest = atlasContext();
  const latestById = new Map(latest.map(item => [item.id, item]));
  const byKey = new Map(latest.map(item => [pointKey(item), item]));
  const newIds = new Map<string, string>();
  const placements = new Map<string, AtlasPlacement>();
  for (const point of outline.topics) {
    const relations = results.flatMap(item => {
      const relation = item.matches.find(match => match.id === point.id)?.relation;
      return relation && latestById.has(item.id) ? [{ id: item.id, relation }] : [];
    });
    const key = pointKey(point);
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

  const assigned = new Set<string>();
  const records = await Promise.all(outline.topics.map(async point => {
    const atlas = placements.get(point.id)!;
    assigned.add(atlas.topicId);
    const existing = latestById.get(atlas.topicId);
    const id = await eventId(name, point.quote, atlas, point.details);
    return { id, topicId: atlas.topicId, title: atlas.title, atlas, kind: "imported" as const, source: "model" as const,
      materialName: name, summary: point.summary, evidence: excerpt(text, point.quote), topicDetails: point.details,
      subject: existing?.subject ?? point.subject, mode: point.mode,
      question: point.mode === "derivation" ? `推导${atlas.title}，说明成立条件。` : `讲解${atlas.title}，给出一个例子。` };
  }));
  signal.throwIfAborted();
  recordLearningBatch(records);
  return [...assigned];
}

export async function importAtlasFile(file: File, signal: AbortSignal, progress: (message: string) => void,
  onSaved: (ids: string[]) => void, onExtracted: (count: number) => void) {
  const { importStudyMaterial } = await import("../whyboard/import-material");
  const name = atlasFileName(file);
  progress("正在读取资料…");
  const material = await importStudyMaterial(file, signal, progress, { full: true });
  let batch = 0;
  const problems: string[] = [];
  for (const text of materialChunks(material.text)) {
    progress(`正在提取第 ${++batch} 段的知识点…`);
    try {
      const outline = await analyze<ImportOutline>({ action: "extract", text, name }, signal);
      onExtracted(outline.topics.length);
      const saved = await saveOutline(outline, text, name, progress, signal);
      if (saved.length) onSaved(saved);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ImportRequestError && error.blocksImport) throw error;
      problems.push(error instanceof Error ? error.message : "这一段分析未完成。");
    }
  }
  return [material.notice, problems.length && `${problems.length} 段分析未完成。首条提示：${problems[0]}`].filter(Boolean).join(" ");
}
