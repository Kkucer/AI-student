"use client";

import { useSyncExternalStore } from "react";
import { currentMaterialConnections } from "./material-connections";
import { materialsKey } from "./account-types";
import { isPortfolioCourseId } from "./course-portfolio";
import { detectFormat, extractMaterial } from "./material-extract";
import { snapshotMaterialNote } from "./material-notes";
import { initialMaterialCriterion, materialEvidenceMatches } from "./material-outline";
import { materialPointKey } from "./material-practice";
import { rememberMaterialNoteSnapshots } from "./material-practice-store";
import { locationLabel, materialExcerpt, materialExcerptLimit, materialFileLimit, materialMaxBlocks, type MaterialBlock, type MaterialJob,
  type MaterialLink, type MaterialPoint, type MaterialRecognition, type PublishedMaterial } from "./material-types";
import { affectsPart, readPart, workspaceChanged, workspaceOwner, workspaceScopeChanged, writePart } from "./workspace-storage";

type ScopedJob = MaterialJob & { owner: string };
const storeName = "jobs";
const empty: MaterialJob[] = [];
const emptyPublished: PublishedMaterial[] = [];
const changeEvent = "feynman-material-jobs";
const announceKey = "feynman-material-change";
const listeners = new Set<() => void>();
const active = new Set<string>();
let database: Promise<IDBDatabase> | undefined;
let loadedOwner: string | undefined;
let snapshot = empty;
let observing = false;
let refreshNumber = 0;
let publishedRaw: string | null = null;
let publishedCache = emptyPublished;
const currentOwner = () => workspaceOwner() ?? "guest";

function db() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("feynman-course-materials", 1);
      request.onupgradeneeded = () => {
        const jobs = request.result.createObjectStore(storeName, { keyPath: ["owner", "id"] });
        jobs.createIndex("owner", "owner");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("无法打开材料存储。"));
      request.onblocked = () => reject(new Error("旧标签页占用了材料存储，请先关闭旧标签页。"));
    });
    database.catch(() => { database = undefined; });
  }
  return database;
}

async function operation<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const connection = await db();
  return new Promise<T>((resolve, reject) => {
    const transaction = connection.transaction(storeName, mode);
    const request = action(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(new Error("材料存储操作失败。请检查浏览器可用空间。"));
  });
}

function readJob(owner: string, id: string): Promise<ScopedJob | undefined> {
  return operation("readonly", store => store.get([owner, id]));
}

async function saveJob(record: ScopedJob) {
  await operation("readwrite", store => store.put(record));
  announceJob();
}

function announceJob() {
  window.dispatchEvent(new Event(changeEvent));
  try { localStorage.setItem(announceKey, crypto.randomUUID()); } catch { /* Same-tab update already sent. */ }
}

async function changeMaterialJob(owner: string, id: string, change: (previous: ScopedJob | undefined) => ScopedJob) {
  const connection = await db();
  await new Promise<void>((resolve, reject) => {
    const transaction = connection.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    const request = store.get([owner, id]);
    let reason: unknown;
    request.onsuccess = () => {
      try { store.put(change(request.result)); }
      catch (error) { reason = error; transaction.abort(); }
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(reason ?? new Error("无法保存草稿，请检查浏览器可用空间。"));
  });
  announceJob();
}

function notify() {
  for (const listener of listeners) listener();
}

async function refresh(resume = false) {
  const owner = currentOwner();
  const version = ++refreshNumber;
  if (loadedOwner !== owner) {
    loadedOwner = owner;
    snapshot = empty;
    notify();
  }
  try {
    const records: ScopedJob[] = await operation("readonly", store => store.index("owner").getAll(owner));
    if (version !== refreshNumber || owner !== currentOwner()) return;
    snapshot = records.sort((a, b) => b.createdAt - a.createdAt);
    notify();
    if (resume) for (const record of records) {
      if (record.status === "queued" || record.status === "processing") void processMaterial(owner, record.id).catch(() => {});
    }
  } catch {
    if (loadedOwner === owner && snapshot === empty) notify();
  }
}

function useJobsSubscribe(listener: () => void) {
  listeners.add(listener);
  if (!observing) {
    observing = true;
    window.addEventListener(changeEvent, () => void refresh());
    window.addEventListener(workspaceScopeChanged, () => void refresh(true));
    window.addEventListener("storage", event => { if (event.key === announceKey) void refresh(); });
    void refresh(true);
  }
  return () => { listeners.delete(listener); };
}

export function useMaterialJobs() {
  return useSyncExternalStore(useJobsSubscribe, () => currentOwner() === loadedOwner ? snapshot : empty, () => empty);
}

function makeDraft(blocks: MaterialBlock[]) {
  const material = blocks.filter(block => block.text.trim() || block.formulas.length || block.shapes?.length);
  const points: MaterialPoint[] = material.map((block, index) => {
    const term = block.text.match(/(?:^|\n)\s*(?:定义|定理|概念)\s*[：:]\s*([^\n。；]{2,34})/u)?.[1].trim();
    const title = (term || block.title || locationLabel(block.location)).slice(0, 100);
    return { id: "concept-" + (index + 1), title, blockIds: [block.id], formulas: block.formulas, criterion: initialMaterialCriterion(block, title) };
  });
  const links: MaterialLink[] = [];
  for (const [index, block] of material.entries()) {
    const text = block.text.replace(/^.*?\n/, "");
    for (const previous of points.slice(0, index)) {
      if (previous.title.length >= 3 && text.includes(previous.title) && !/^第\s*\d+/.test(previous.title)) {
        links.push({ from: previous.id, to: points[index].id });
      }
      if (links.length >= materialMaxBlocks * 2) break;
    }
  }
  return { points, links };
}

async function processMaterial(owner: string, id: string) {
  const key = owner + ":" + id;
  if (active.has(key)) return;
  active.add(key);
  const execute = async () => {
    if (owner !== currentOwner()) return;
    const previous = await readJob(owner, id);
    if (!previous || !["queued", "processing"].includes(previous.status) || owner !== currentOwner()) return;
    const attempt = crypto.randomUUID();
    await saveJob({ ...previous, status: "processing", attempt, error: undefined });
    let next: Partial<ScopedJob>;
    try {
      const extracted = await extractMaterial(previous.file, previous.format);
      next = { ...extracted, ...makeDraft(extracted.blocks), status: "draft", error: undefined };
    } catch (cause) {
      next = { status: "failed", error: cause instanceof Error ? cause.message : "解析失败，请重试。" };
    }
    const pending = await readJob(owner, id);
    if (pending?.attempt === attempt) await saveJob({ ...pending, ...next });
  };
  try {
    if (navigator.locks) await navigator.locks.request("feynman-material:" + key, execute);
    else await execute();
  } finally { active.delete(key); }
}

export async function addMaterial(file: File) {
  const format = detectFormat(file.name);
  if (!format) throw new Error("请选择 Markdown、PDF、PPT、PPTX、PNG 或 JPG 文件。");
  if (!file.size || file.size > materialFileLimit) throw new Error("文件应大于 0 字节且不超过 16 MB。");
  const owner = currentOwner();
  const id = crypto.randomUUID();
  await saveJob({ owner, id, file, format, name: file.name, title: file.name, status: "queued", createdAt: Date.now(), blocks: [], points: [], links: [] });
  void processMaterial(owner, id).catch(() => {});
  return id;
}

export async function retryMaterial(id: string) {
  const owner = currentOwner();
  const job = await readJob(owner, id);
  if (!job || job.status !== "failed" || owner !== currentOwner()) throw new Error("这份材料当前无法重试。");
  await saveJob({ ...job, status: "queued", error: undefined });
  void processMaterial(owner, id).catch(() => {});
}

export function applyMaterialRecognition(job: MaterialJob, sourceId: string, preferredPoint: string, recognition: MaterialRecognition) {
  const source = job.blocks.find(block => block.id === sourceId);
  if (!source || source.location.kind === "lines") return { job, pointId: undefined };
  const text = !source.text.trim() && !source.transcript?.trim() ? recognition.text.trim().slice(0, materialExcerptLimit) : "";
  const expressions = recognition.formulas.map(formula => formula.trim()).filter(Boolean);
  const related = job.points.filter(point => point.blockIds.includes(sourceId));
  const current = related.find(point => point.id === preferredPoint) ?? related[0];
  let points = job.points;
  let pointId = current?.id;
  if (current && expressions.length) {
    points = points.map(point => point.id === pointId ? { ...point, formulas: [...new Set([...point.formulas, ...expressions])] } : point);
  } else if (!current && (text || expressions.length) && points.length < materialMaxBlocks) {
    pointId = "manual-" + crypto.randomUUID();
    points = [...points, { id: pointId, title: text.split("\n")[0]?.slice(0, 60) || source.title,
      blockIds: [sourceId], formulas: [...new Set([...source.formulas, ...expressions])], criterion: "" }];
  }
  const blocks = text ? job.blocks.map((block): MaterialBlock => block.id === sourceId ?
    { ...block, transcript: text, transcriptOrigin: recognition.engine } : block) : job.blocks;
  return { job: { ...job, blocks, points }, pointId };
}

function editedMaterialJob(previous: ScopedJob, job: MaterialJob, editRevision: string): ScopedJob {
  const entered = new Map(job.blocks.map(block => [block.id, block]));
  const blocks = previous.blocks.map((block): MaterialBlock => {
    if (block.location.kind === "lines" || block.text.trim() || !entered.has(block.id)) return block;
    const input = entered.get(block.id);
    const transcript = input?.transcript?.trim().slice(0, materialExcerptLimit);
    return { ...block, transcript: transcript || undefined,
      transcriptOrigin: transcript ? input?.transcriptOrigin : undefined };
  });
  const sources = blocks.map(block => ({ id: block.id, text: materialExcerpt(block) }));
  const points = job.points.map(({ evidence, ...point }) => ({
    ...point, ...(evidence && point.blockIds.includes(evidence.blockId) && materialEvidenceMatches(evidence, sources) ? { evidence } : {}),
  }));
  const links = job.links.filter(({ to, evidence }) => !evidence ||
    (points.some(point => point.id === to && point.blockIds.includes(evidence.blockId)) && materialEvidenceMatches(evidence, sources)));
  const connections = currentMaterialConnections(blocks, points, job.connections);
  const courseId = isPortfolioCourseId(job.courseId) ? job.courseId : undefined;
  return { ...previous, title: job.title, courseId, points, links, blocks, connections, status: "draft", editRevision };
}

export async function saveMaterialDraft(job: MaterialJob, expectedRevision?: string | null) {
  const owner = currentOwner();
  const version = crypto.randomUUID();
  await changeMaterialJob(owner, job.id, previous => {
    if (!previous || !["draft", "published"].includes(previous.status) || owner !== currentOwner()) throw new Error("当前材料不可编辑。");
    if (expectedRevision !== undefined && (previous.editRevision ?? null) !== expectedRevision) {
      throw new Error("已保存的草稿已更新，请打开最新版本后继续。");
    }
    return editedMaterialJob(previous, job, version);
  });
  return version;
}

function checkGraph(job: MaterialJob) {
  const pointIds = new Set(job.points.map(point => point.id));
  const blocks = new Set(job.blocks.map(block => block.id));
  if (!job.title.trim() || !job.points.length || job.points.length > materialMaxBlocks || pointIds.size !== job.points.length ||
      job.points.some(point => !point.title.trim() || !point.blockIds.length || point.blockIds.some(id => !blocks.has(id)))) {
    throw new Error("请先核对课程标题、概念名称和原文位置。");
  }
  const remaining = new Set(pointIds);
  while (remaining.size) {
    const next = [...remaining].find(id => !job.links.some(link => link.to === id && remaining.has(link.from)));
    if (!next) throw new Error("先修关系出现循环。请移除一条关系后再发布。");
    remaining.delete(next);
  }
  if (job.links.some(link => !pointIds.has(link.from) || !pointIds.has(link.to))) throw new Error("有先修关系缺少有效的概念。");
}

function publishedItems(): PublishedMaterial[] {
  try {
    const raw = readPart(materialsKey);
    if (publishedRaw !== raw) {
      const records = raw ? JSON.parse(raw) as Record<string, PublishedMaterial> : {};
      publishedRaw = raw;
      publishedCache = Object.values(records).filter(record => typeof record?.id === "string" &&
        Array.isArray(record.blocks) && Array.isArray(record.points) && Array.isArray(record.links));
    }
    return publishedCache;
  } catch { return emptyPublished; }
}

function subscribePublished(listener: () => void) {
  const refresh = (event: StorageEvent) => { if (affectsPart(event, materialsKey)) listener(); };
  window.addEventListener(workspaceChanged, listener);
  window.addEventListener(workspaceScopeChanged, listener);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(workspaceChanged, listener);
    window.removeEventListener(workspaceScopeChanged, listener);
    window.removeEventListener("storage", refresh);
  };
}

export function usePublishedMaterials() {
  return useSyncExternalStore(subscribePublished, publishedItems, () => emptyPublished);
}

function publishedBlocks(blocks: MaterialBlock[]): PublishedMaterial["blocks"] {
  return blocks.map(({ id, location, title, text, formulas, transcript, transcriptOrigin }) => ({
    id, location, title, text: text.slice(0, materialExcerptLimit), formulas,
    ...(transcript && !text.trim() ? { transcript: transcript.slice(0, materialExcerptLimit) } : {}),
    ...(transcript && !text.trim() && transcriptOrigin ? { transcriptOrigin } : {}),
  }));
}

export async function publishMaterial(id: string, expectedRevision?: string) {
  const owner = currentOwner();
  const job = await readJob(owner, id);
  if (!job || !["draft", "published"].includes(job.status) || owner !== currentOwner()) throw new Error("材料尚未完成校对。");
  if (expectedRevision && expectedRevision !== job.editRevision) throw new Error("草稿版本已更新，请核对后重新发布。");
  checkGraph(job);
  const blocks = publishedBlocks(job.blocks);
  const connections = currentMaterialConnections(blocks, job.points, job.connections);
  const points = await Promise.all(job.points.map(async ({ id, title, blockIds, formulas, criterion, evidence }) => {
    const context = JSON.stringify([title, formulas, criterion, blocks.filter(block => blockIds.includes(block.id))]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(context));
    const edition = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return { id, title, blockIds, formulas, edition, ...(evidence ? { evidence } : {}) };
  }));
  const published: PublishedMaterial = {
    id, title: job.title, format: job.format, links: job.links,
    blocks, points, ...(connections.length ? { connections } : {}),
    ...(isPortfolioCourseId(job.courseId) ? { courseId: job.courseId } : {}),
  };
  await changeMaterialJob(owner, id, latest => {
    if (owner !== currentOwner()) throw new Error("当前工作区已切换，请重新打开讲义。");
    if (!latest || latest.editRevision !== job.editRevision || latest.title !== job.title || latest.courseId !== job.courseId ||
      JSON.stringify([latest.points, latest.links, latest.connections, publishedBlocks(latest.blocks)]) !==
      JSON.stringify([job.points, job.links, job.connections, blocks])) {
      throw new Error("讲义在发布期间已修改，请刷新这份草稿后再发布。");
    }
    const records = Object.fromEntries(publishedItems().map(record => [record.id, record]));
    const raw = JSON.stringify({ ...records, [id]: published });
    if (new TextEncoder().encode(raw).length > 420_000) throw new Error("已发布的讲义摘要超过大小限制。可将新增材料拆成较短章节。");
    const previous = records[id];
    writePart(materialsKey, raw);
    if (previous) {
      const active = new Set(points.map(point => materialPointKey(published, point)));
      rememberMaterialNoteSnapshots(previous.points.flatMap(point => {
        const key = materialPointKey(previous, point);
        return active.has(key) ? [] : [{ key, note: snapshotMaterialNote(previous, point) }];
      }));
    }
    return { ...latest, status: "published", publishedCriteria: Object.fromEntries(points.map((point, index) =>
      [point.id, { edition: point.edition, text: job.points[index].criterion.trim() || "说明核心定义和适用条件。" }])) };
  });
}
