"use client";

import { ArrowLeft, ArrowRight, FileText, FolderOpen, Network, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";
import { MathPreview } from "@/components/math";
import { MaterialSourcePreview } from "@/components/material-source-preview";
import { MaterialConnectionsEditor } from "@/components/material-connections-editor";
import { MaterialOutlineEditor } from "@/components/material-outline-editor";
import { MaterialRecognitionControls, useMaterialRecognition } from "@/components/material-recognition";
import { isPortfolioCourseId, portfolioCourses } from "@/lib/course-portfolio";
import {
  clearMaterialRecovery, rememberMaterialRecovery, restoreMaterialRecovery, retryMaterialRecovery, useMaterialRecoveries,
} from "@/lib/material-recovery";
import { hasMaterialLinkCycle, materialEvidenceMatches } from "@/lib/material-outline";
import { replaceModuleQuery } from "@/lib/module-location";
import { workspaceOwner } from "@/lib/workspace-storage";
import {
  addMaterial,
  applyMaterialRecognition,
  publishMaterial,
  retryMaterial,
  saveMaterialDraft,
  useMaterialJobs,
} from "@/lib/material-store";
import {
  locationLabel,
  materialExcerpt,
  materialExcerptLimit,
  materialFileLimit,
  materialMaxBlocks,
  materialTranscriptLabel,
  type MaterialBlock,
  type MaterialJob,
  type MaterialLink,
  type MaterialPoint,
  type MaterialRecognition,
} from "@/lib/material-types";
import "./material-import.css";

const statusLabels: Record<MaterialJob["status"], string> = {
  queued: "排队中",
  processing: "正在解析",
  failed: "解析失败",
  draft: "待校对",
  published: "已发布",
};

const formatLabels: Record<MaterialJob["format"], string> = {
  markdown: "Markdown",
  pdf: "PDF",
  pptx: "PPTX",
  ppt: "PPT",
  image: "图片",
};

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function mergePoints(job: MaterialJob, keep: MaterialPoint, remove: MaterialPoint): MaterialJob {
  const point = {
    ...keep,
    blockIds: [...new Set([...keep.blockIds, ...remove.blockIds])],
    formulas: [...new Set([...keep.formulas, ...remove.formulas].map(formula => formula.trim()).filter(Boolean))],
    criterion: [...new Set([keep.criterion.trim(), remove.criterion.trim()].filter(Boolean))].join("\n\n"),
  };
  const links = new Map<string, MaterialLink>();
  for (const link of job.links) {
    const from = link.from === remove.id ? keep.id : link.from;
    const to = link.to === remove.id ? keep.id : link.to;
    const key = JSON.stringify([from, to]);
    if (from !== to && (!links.has(key) || !link.evidence)) links.set(key, { ...link, from, to });
  }

  return {
    ...job,
    points: job.points.filter(item => item.id !== remove.id).map(item => item.id === keep.id ? point : item),
    links: [...links.values()],
    connections: job.connections?.map(connection => connection.pointId === remove.id ? { ...connection, pointId: keep.id } : connection),
  };
}

function draftForPublish(job: MaterialJob): MaterialJob {
  const title = job.title.trim();
  if (!title) throw new Error("请填写材料标题。");
  if (job.points.some(point => !point.title.trim())) throw new Error("发布前请填写所有概念的名称。");
  if (job.points.some(point => point.criterion.trim().length > 2500)) throw new Error("每个概念的考察点须在 2500 字以内。");
  if (hasMaterialLinkCycle(job.links)) throw new Error("发布前请移除形成循环的先修关系。");
  return {
    ...job,
    title,
    points: job.points.map(point => ({
      ...point,
      title: point.title.trim(),
      formulas: point.formulas.map(formula => formula.trim()).filter(Boolean),
      criterion: point.criterion.trim(),
    })),
  };
}

function SourceInspector({ job, shownId, onShow, onTranscript, onAdd, onRecognized }: {
  job: MaterialJob; shownId: string; onShow: (id: string) => void;
  onTranscript: (id: string, text: string) => void; onAdd: (source: MaterialBlock) => void;
  onRecognized: (source: MaterialBlock, results: MaterialRecognition) => void;
}) {
  const recognition = useMaterialRecognition(job);
  if (!job.blocks.length) return null;
  const shown = job.blocks.find(block => block.id === shownId) ?? job.blocks[0];
  const sourcePdf = job.format === "pdf" ? job.file : job.previewPdf;
  const sourcePptx = job.format === "pptx" ? job.file : undefined;
  const sourceImage = job.format === "image" ? job.file : undefined;
  return (
    <section className="material-import-section" aria-labelledby="material-source-heading">
      <div className="material-import-section-head">
        <h3 id="material-source-heading">原文片段</h3>
        <span>{job.blocks.length} 个片段</span>
      </div>
      <label className="material-field">
        <span>查看原文位置</span>
        <select value={shown.id} onChange={event => onShow(event.target.value)}>
          {job.blocks.map(block => {
            const entry = recognition.records[block.id];
            const status = entry && ("problem" in entry ? " · 可重试" : block.transcript?.trim() ? " · 已转录" : " · 待核对");
            return <option key={block.id} value={block.id}>{locationLabel(block.location)} · {block.title}{status}</option>;
          })}
        </select>
      </label>
      <div className="material-import-source-preview">
        <MaterialSourcePreview block={shown} sourcePdf={sourcePdf}
          sourcePptx={sourcePptx} sourceImage={sourceImage} showTranscript={false} />
      </div>
      <MaterialRecognitionControls key={shown.id} job={job} source={shown} state={recognition} onAdopt={onRecognized} />
      {shown.location.kind !== "lines" && !shown.text.trim() && <label className="material-field material-transcript">
        <span>{shown.transcriptOrigin ? materialTranscriptLabel(shown) + "（可编辑并随讲义摘录发布）" : "手动转录原文（随讲义摘录发布）"}</span>
        <textarea rows={3} maxLength={materialExcerptLimit} value={shown.transcript ?? ""}
          placeholder="从当前原图或原页抄录可用于讲解的文字…" onChange={event => onTranscript(shown.id, event.target.value)} />
      </label>}
      <div className="material-source-actions">
        <button type="button" className="secondary-button" disabled={job.points.length >= materialMaxBlocks} onClick={() => onAdd(shown)}>
          <Plus size={15} aria-hidden="true" /> 从此处添加概念
        </button>
      </div>
    </section>
  );
}

function ConceptEditor({
  job, selectedId, onSelect, onChange, onShowSource, nameInput,
}: {
  job: MaterialJob;
  selectedId: string;
  onSelect: (id: string) => void;
  onChange: (job: MaterialJob) => void;
  onShowSource: (id: string) => void;
  nameInput: RefObject<HTMLInputElement | null>;
}) {
  const point = job.points.find(item => item.id === selectedId) ?? job.points[0];
  const sources = point ? job.blocks.filter(block => point.blockIds.includes(block.id)) : [];
  const evidence = materialEvidenceMatches(point?.evidence, sources.map(block => ({ id: block.id, text: materialExcerpt(block) }))) ? point?.evidence : undefined;

  function edit(update: Partial<MaterialPoint>) {
    if (point) onChange({ ...job, points: job.points.map(item => item.id === point.id ? { ...point, ...update } : item) });
  }

  return (
    <section className="material-import-section" aria-labelledby="material-concepts-heading">
      <div className="material-import-section-head">
        <h3 id="material-concepts-heading">校对概念</h3>
        <span>{job.points.length} 个概念</span>
      </div>
      {point ? (
        <>
          <label className="material-field">
            <span>选择概念</span>
            <select value={point.id} onChange={event => onSelect(event.target.value)}>
              {job.points.map(item => <option key={item.id} value={item.id}>{item.title.trim() || "未命名概念"}</option>)}
            </select>
          </label>
          <label className="material-field">
            <span>概念名称</span>
            <input ref={nameInput} value={point.title} onChange={event => edit({ title: event.target.value })} />
          </label>
          {sources.length > 0 && (
            <div className="material-source-locations" aria-label="概念出处">
              <span>出处</span>
              {sources.map(block => (
                <button className="text-button" key={block.id} type="button" onClick={() => onShowSource(block.id)}>
                  {locationLabel(block.location)}
                </button>
              ))}
            </div>
          )}
          {evidence && <blockquote className="material-outline-quote">{evidence.quote}</blockquote>}
          <label className="material-field">
            <span>考察点（私有）</span>
            <textarea rows={2} maxLength={2500} value={point.criterion} onChange={event => edit({ criterion: event.target.value })} />
          </label>
          <div className="material-formulas">
            <div className="material-import-section-head">
              <h4>公式</h4>
              <button className="secondary-button" type="button" onClick={() => edit({ formulas: [...point.formulas, ""] })}>
                <Plus size={15} aria-hidden="true" /> 添加公式
              </button>
            </div>
            {point.formulas.map((formula, index) => (
              <div className="material-formula-entry" key={index}>
                <label className="material-field">
                  <span>LaTeX 公式 {index + 1}</span>
                  <textarea rows={2} value={formula} spellCheck={false} className="material-formula-input"
                    onChange={event => edit({ formulas: point.formulas.map((value, position) => position === index ? event.target.value : value) })} />
                </label>
                <button className="text-button" type="button" aria-label={"移除公式 " + (index + 1)}
                  onClick={() => edit({ formulas: point.formulas.filter((_, position) => position !== index) })}>移除</button>
                <MathPreview source={formula} />
              </div>
            ))}
          </div>
          {job.points.length > 1 && <button className="text-button material-remove-point" type="button"
            onClick={() => {
              const points = job.points.filter(item => item.id !== point.id);
              onChange({ ...job, points, links: job.links.filter(link => link.from !== point.id && link.to !== point.id),
                connections: job.connections?.filter(connection => connection.pointId !== point.id) });
              onSelect(points[0].id);
            }}>从草稿移除这个概念</button>}
        </>
      ) : <p className="material-muted">该材料还没有可发布的概念。</p>}
    </section>
  );
}

function RelationsEditor({ job, onChange, onSelect }: { job: MaterialJob; onChange: (job: MaterialJob) => void; onSelect: (id: string) => void }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [keepId, setKeepId] = useState("");
  const [removeId, setRemoveId] = useState("");
  const [problem, setProblem] = useState("");
  const pointById = new Map(job.points.map(point => [point.id, point]));
  const keep = pointById.get(keepId);
  const remove = pointById.get(removeId);
  const choices = job.points.map(point => <option key={point.id} value={point.id}>{point.title.trim() || "未命名概念"}</option>);

  function addLink() {
    if (!pointById.has(from) || !pointById.has(to) || from === to) return;
    if (job.links.some(link => link.from === from && link.to === to)) {
      setProblem("这条先修关系已经存在。");
      return;
    }
    const links = [...job.links, { from, to }];
    if (hasMaterialLinkCycle(links)) {
      setProblem("这条先修关系会形成循环。请先检查已有关系。");
      return;
    }
    onChange({ ...job, links });
    setFrom("");
    setTo("");
    setProblem("");
  }

  function merge() {
    if (!keep || !remove || keep.id === remove.id) return;
    const merged = mergePoints(job, keep, remove);
    if (hasMaterialLinkCycle(merged.links)) {
      setProblem("合并会形成循环。请先移除相关先修关系。");
      return;
    }
    onChange(merged);
    onSelect(keep.id);
    setRemoveId("");
    setProblem("");
  }

  return (
    <section className="material-import-section" aria-labelledby="material-relations-heading">
      <div className="material-import-section-head">
        <h3 id="material-relations-heading">先修关系</h3>
        <span>{job.links.length} 条关系</span>
      </div>
      {job.links.length > 0 && (
        <ul className="material-relation-list">
          {job.links.map((link, index) => {
            const before = pointById.get(link.from)?.title || "未命名概念";
            const after = pointById.get(link.to)?.title || "未命名概念";
            return (
              <li key={link.from + ":" + link.to}>
                <div className="material-relation-description">
                  <span>{before} <ArrowRight size={14} aria-label="是其先修概念" /> {after}</span>
                  {link.evidence && <blockquote className="material-outline-quote">{link.evidence.quote}</blockquote>}
                </div>
                <button type="button" className="text-button" aria-label={"移除关系 " + before + " → " + after}
                  onClick={() => { onChange({ ...job, links: job.links.filter((_, position) => position !== index) }); setProblem(""); }}>移除</button>
              </li>
            );
          })}
        </ul>
      )}
      {job.points.length > 1 ? (
        <>
          <div className="material-relation-form">
            <label className="material-field">
              <span>前置概念</span>
              <select value={pointById.has(from) ? from : ""} onChange={event => { setFrom(event.target.value); setProblem(""); }}>
                <option value="">请选择</option>{choices}
              </select>
            </label>
            <label className="material-field">
              <span>后继概念</span>
              <select value={pointById.has(to) ? to : ""} onChange={event => { setTo(event.target.value); setProblem(""); }}>
                <option value="">请选择</option>{choices}
              </select>
            </label>
            <button type="button" className="secondary-button" onClick={addLink} disabled={!pointById.has(from) || !pointById.has(to) || from === to}>添加先修关系</button>
          </div>
          <details className="material-merge">
            <summary>合并重复概念</summary>
            <div className="material-relation-form">
              <label className="material-field">
                <span>保留的概念</span>
                <select value={keep?.id ?? ""} onChange={event => { setKeepId(event.target.value); setProblem(""); }}>
                  <option value="">请选择</option>{choices}
                </select>
              </label>
              <label className="material-field">
                <span>并入的概念</span>
                <select value={remove?.id ?? ""} onChange={event => { setRemoveId(event.target.value); setProblem(""); }}>
                  <option value="">请选择</option>{choices}
                </select>
              </label>
              <button type="button" className="secondary-button" onClick={merge} disabled={!keep || !remove || keep.id === remove.id}>合并概念</button>
            </div>
          </details>
        </>
      ) : <p className="material-muted">添加先修关系需要至少两个概念。</p>}
      {problem && <p className="validation" role="alert">{problem}</p>}
    </section>
  );
}

function DraftReview({ job, busy, changed, recoverable, conflict, block, point, onEdit, onSave }: {
  job: MaterialJob;
  busy: "save" | "publish" | null;
  changed: boolean;
  recoverable: boolean;
  conflict: boolean;
  block: string | null;
  point: string | null;
  onEdit: (job: MaterialJob) => void;
  onSave: (publish: boolean) => void;
}) {
  const blockId = job.blocks.find(item => item.id === block)?.id ?? job.blocks[0]?.id ?? "";
  const pointId = job.points.find(item => item.id === point)?.id ?? job.points[0]?.id ?? "";
  const sourceRegion = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusNewPoint = useRef(false);
  const currentPoint = job.points.find(point => point.id === pointId) ?? job.points[0];

  useEffect(() => {
    if (!focusNewPoint.current) return;
    focusNewPoint.current = false;
    nameInput.current?.focus();
    nameInput.current?.select();
  }, [pointId]);

  function setBlockId(id: string) {
    replaceModuleQuery({ job: job.id, block: id });
  }

  function setPointId(id: string) {
    replaceModuleQuery({ job: job.id, point: id });
  }

  function showSource(id: string) {
    setBlockId(id);
    sourceRegion.current?.focus();
  }

  function addPoint(source: MaterialBlock) {
    if (job.points.length >= materialMaxBlocks) return;
    const id = "manual-" + crypto.randomUUID();
    const point = { id, title: source.title, blockIds: [source.id], formulas: source.formulas, criterion: "" };
    onEdit({ ...job, points: [...job.points, point] });
    focusNewPoint.current = true;
    setPointId(id);
  }

  function adopt(source: MaterialBlock, suggestion: MaterialRecognition) {
    const next = applyMaterialRecognition(job, source.id, pointId, suggestion);
    onEdit(next.job);
    if (next.pointId) setPointId(next.pointId);
  }

  return (
    <fieldset className="material-import-fields" disabled={!!busy || conflict} aria-label="校对草稿">
      <div className="material-import-actions">
        {(!changed || recoverable) && <span className="material-muted" role="status">
          {changed ? "当前标签页已保留修改" : "草稿保存在本机"}
        </span>}
        <div className="material-import-save-buttons">
          <button type="button" className="secondary-button" disabled={!changed} onClick={() => onSave(false)}>{busy === "save" ? "正在保存…" : "保存草稿"}</button>
          <button type="button" className="primary-button" onClick={() => onSave(true)}><Network size={16} aria-hidden="true" /> {busy === "publish" ? "正在发布…" : "发布到知识地图"}</button>
        </div>
      </div>
      <div className="material-import-metadata">
        <label className="material-field material-title-field">
          <span>材料标题</span>
          <input value={job.title} onChange={event => onEdit({ ...job, title: event.target.value })} />
        </label>
        <label className="material-field">
          <span>所属课程</span>
          <select value={job.courseId ?? ""} onChange={event => {
            const courseId = event.target.value;
            onEdit({ ...job, courseId: isPortfolioCourseId(courseId) ? courseId : undefined });
          }}>
            <option value="">未归类</option>
            {portfolioCourses.map(course => <option key={course.id} value={course.id}>{course.code} · {course.title}</option>)}
          </select>
        </label>
      </div>
      <MaterialOutlineEditor job={job} activeSource={blockId} onSource={showSource} onAdopt={(next, id) => {
        onEdit(next);
        if (id) setPointId(id);
      }} />
      <div className="material-review-columns">
        <ConceptEditor job={job} selectedId={pointId} onSelect={setPointId} onChange={onEdit} onShowSource={showSource} nameInput={nameInput} />
        <div tabIndex={-1} ref={sourceRegion} className="material-source-region">
          <SourceInspector job={job} shownId={blockId} onShow={setBlockId} onAdd={addPoint} onRecognized={adopt}
            onTranscript={(id, transcript) => onEdit({ ...job, blocks: job.blocks.map(block => block.id === id ? { ...block, transcript } : block) })} />
        </div>
      </div>
      <RelationsEditor job={job} onChange={onEdit} onSelect={setPointId} />
      {currentPoint && <MaterialConnectionsEditor key={currentPoint.id} job={job} point={currentPoint} onChange={onEdit} onSource={showSource} />}
    </fieldset>
  );
}

export function MaterialImport() {
  const jobs: MaterialJob[] = useMaterialJobs();
  const params = useSearchParams();
  const owner = workspaceOwner();
  const recovery = useMaterialRecoveries(owner);
  const [busy, setBusy] = useState<{ id: string; action: "save" | "publish" | "retry" } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<{ id?: string; text: string }>();
  const uploadInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const ordered = [...jobs].sort((a, b) => b.createdAt - a.createdAt);
  const selected = ordered.find(job => job.id === params.get("job")) ?? ordered[0];
  const currentRecovery = selected ? recovery.drafts[selected.id] : undefined;
  const conflict = !!(selected && currentRecovery && currentRecovery.baseRevision !== (selected.editRevision ?? null));
  const edited = selected?.status === "draft" && currentRecovery && !conflict ? restoreMaterialRecovery(selected, currentRecovery) : selected;

  useEffect(() => {
    if (recovery.saved) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [recovery.saved]);

  function selectJob(id: string) {
    replaceModuleQuery({ job: id, block: "", point: "" });
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || uploading) return;
    setProblem(undefined);
    if (file.size === 0 || file.size > materialFileLimit) {
      setProblem({ text: "文件须大于 0 字节，且不超过 " + materialFileLimit / 1024 / 1024 + " MB。" });
      return;
    }
    setUploading(true);
    try {
      const id = await addMaterial(file);
      if (window.location.pathname === "/courses/import" && workspaceOwner() === owner) selectJob(id);
    } catch (error) {
      setProblem({ text: errorMessage(error, "没有创建导入任务，请重试。") });
    } finally {
      setUploading(false);
    }
  }

  async function retry(job: MaterialJob) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy({ id: job.id, action: "retry" });
    setProblem(undefined);
    try {
      await retryMaterial(job.id);
    } catch (error) {
      setProblem({ id: job.id, text: errorMessage(error, "重试失败，请再试一次。") });
    } finally {
      setBusy(null);
      inFlight.current = false;
    }
  }

  async function save(job: MaterialJob, publish: boolean) {
    if (inFlight.current || workspaceOwner() !== owner || (job.status === "draft" && conflict)) return;
    inFlight.current = true;
    setBusy({ id: job.id, action: publish ? "publish" : "save" });
    setProblem(undefined);
    try {
      const version = await saveMaterialDraft(publish ? draftForPublish(job) : job, job.editRevision ?? null);
      if (job.status === "draft" && currentRecovery) clearMaterialRecovery(owner, job.id, currentRecovery.sessionId);
      if (publish && workspaceOwner() === owner) await publishMaterial(job.id, version);
    } catch (error) {
      setProblem({ id: job.id, text: errorMessage(error, publish ? "发布失败，草稿可以继续修改。" : "没有保存草稿，请重试。") });
    } finally {
      setBusy(null);
      inFlight.current = false;
    }
  }

  return (
    <main id="main-content" className="course-content material-import-page">
      <div className="material-import-links">
        <Link className="text-button" href="/courses"><ArrowLeft size={16} aria-hidden="true" /> 返回我的课程</Link>
        <Link className="text-button" href="/map?view=materials">已发布材料 <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <header className="material-import-heading">
        <h1>导入教学材料</h1>
        <p>校对概念、公式和先修关系后，发布到知识地图。</p>
      </header>
      <div className="material-import-layout">
        <aside className="material-import-sidebar" aria-label="导入任务">
          <section className="material-import-card material-upload">
            <Upload size={24} aria-hidden="true" />
            <h2>上传材料</h2>
            <p>Markdown、PDF、PPT、PPTX、PNG、JPG。每份最多 {materialFileLimit / 1024 / 1024} MB，解析最多 {materialMaxBlocks} 个片段。</p>
            <input hidden type="file" ref={uploadInput} accept=".md,.markdown,.pdf,.ppt,.pptx,.png,.jpg,.jpeg"
              aria-label="选择教学材料文件" onChange={upload} />
            <button className="primary-button" type="button" disabled={uploading} onClick={() => uploadInput.current?.click()}>
              <FolderOpen size={16} aria-hidden="true" /> {uploading ? "正在创建任务…" : "选择文件"}
            </button>
            {problem && !problem.id && <p className="validation" role="alert">{problem.text}</p>}
          </section>
          <section className="material-import-card material-job-list">
            <h2>导入任务</h2>
            {ordered.length ? (
              <ul>
                {ordered.map(job => (
                  <li key={job.id}>
                    <button type="button" aria-pressed={job.id === selected?.id} onClick={() => selectJob(job.id)}>
                      <span className="material-job-name">{job.id === edited?.id ? edited.title.trim() || job.name : job.title.trim() || job.name}</span>
                      <span className="material-job-meta"><span>{formatLabels[job.format]}</span><span>{statusLabels[job.status]}{recovery.drafts[job.id] ? " · 有校对修改" : ""}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="material-muted">暂无导入任务。</p>}
          </section>
        </aside>
        {edited ? (
          <section className="material-import-card material-review" aria-labelledby="material-current-heading">
            <div className="material-import-current">
              <FileText size={22} aria-hidden="true" />
              <div>
                <h2 id="material-current-heading">{edited.title.trim() || edited.name}</h2>
                <p className="material-muted">{edited.name} · {formatLabels[edited.format]} · {statusLabels[edited.status]}</p>
              </div>
            </div>
            {problem && problem.id === edited.id && <p className="validation" role="alert">{problem.text}</p>}
            {!recovery.saved && <p className="validation" role="status">当前修改尚未写入浏览器。 <button type="button" className="text-button"
              onClick={() => { if (workspaceOwner() === owner) retryMaterialRecovery(owner); }}>重试保存修改</button></p>}
            {edited.status === "draft" && conflict && currentRecovery && <div className="material-import-actions">
              <p className="validation" role="status">已保存的草稿有更新。当前显示最新保存版，此标签页的修改仍保留。</p>
              <button type="button" className="secondary-button" disabled={!!busy} onClick={() => {
                if (workspaceOwner() === owner) rememberMaterialRecovery(owner, restoreMaterialRecovery(edited, currentRecovery));
              }}>恢复此页的修改</button>
            </div>}
            {edited.status === "failed" && (
              <div className="material-job-result">
                {edited.error && <p className="validation" role="alert">{edited.error}</p>}
                <button className="secondary-button" type="button" disabled={!!busy} onClick={() => { void retry(edited); }}>
                  {busy?.id === edited.id ? "正在重试…" : "重试解析"}
                </button>
              </div>
            )}
            {(edited.status === "queued" || edited.status === "processing") && (
              <p className="material-job-result material-muted" role="status">解析完成后，概念和公式会出现在这里。</p>
            )}
            {edited.status === "draft" && (
              <DraftReview key={edited.id} job={edited}
                busy={busy?.action === "save" || busy?.action === "publish" ? busy.action : null}
                changed={!!currentRecovery && !conflict}
                recoverable={recovery.saved} conflict={conflict} block={params.get("block")} point={params.get("point")}
                onEdit={job => { if (!inFlight.current && workspaceOwner() === owner) rememberMaterialRecovery(owner, job); }}
                onSave={publish => { void save(edited, publish); }} />
            )}
            {edited.status === "published" && (
              <div className="material-job-result material-import-actions">
                <Link className="primary-button" href={"/map?view=materials&material=" + encodeURIComponent(edited.id)}>在知识地图查看</Link>
                {edited.blocks.length > 0 && (
                  <Link className="secondary-button" href={"/courses/material/" + encodeURIComponent(edited.id) + "#" + encodeURIComponent(edited.blocks[0].id)}>查看材料原文</Link>
                )}
                <button className="secondary-button" type="button" disabled={!!busy} onClick={() => { void save(edited, false); }}>
                  {busy?.id === edited.id && busy.action === "save" ? "正在打开草稿…" : "重新校对"}
                </button>
              </div>
            )}
          </section>
        ) : (
          <section className="material-import-card material-import-empty">
            <FileText size={28} aria-hidden="true" />
            <h2>等待导入材料</h2>
          </section>
        )}
      </div>
    </main>
  );
}
