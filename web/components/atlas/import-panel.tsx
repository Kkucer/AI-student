"use client";

import Link from "next/link";
import { ChevronDown, FileUp, FolderOpen, LoaderCircle, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useConnection } from "@/components/why/connection";
import { atlasFileName, importAtlasFile, ImportRequestError, isAtlasMaterial, type ImportedPoint } from "@/lib/knowledge-atlas/import-client";
import { atlasImportPointLimit } from "@/lib/knowledge-atlas/import-protocol";
import { attachmentAccept } from "@/lib/whyboard/attachments";
import { memoryIsTemporary } from "@/lib/learning-agent/memory";

type Report = { files: number; processed: number; points: number; extracted: string[]; saved: ImportedPoint[]; sampled: number; skipped: number; unsupported: number;
  file: string; stage: string; issues: { name: string; message: string }[] };

export function AtlasImportPanel({ onFinish, open, onToggle }: { onFinish: (id: string) => void; open: boolean; onToggle: () => void }) {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const { connection, error, reload } = useConnection();

  useEffect(() => () => {
    const current = request.current;
    request.current = null;
    current?.abort();
  }, []);

  async function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!selected.length || request.current) return;

    const files = selected.filter(isAtlasMaterial);
    const controller = new AbortController();
    request.current = controller;
    setRunning(true);
    const points = new Map<string, ImportedPoint>();
    const issues: Report["issues"] = [];
    const state: Report = { files: files.length, unsupported: selected.length - files.length, skipped: 0, processed: 0,
      points: 0, extracted: [], saved: [], sampled: 0, file: "", stage: "", issues };
    const refresh = () => { if (request.current === controller) setReport({ ...state, issues: [...issues] }); };
    refresh();
    try {
      for (const file of files) {
        controller.signal.throwIfAborted();
        state.file = atlasFileName(file);
        state.extracted = [];
        try {
          const result = await importAtlasFile(file, controller.signal, message => { state.stage = message; refresh(); },
            titles => { state.extracted = titles; refresh(); });
          if (!result.points.length) state.skipped++;
          for (const point of result.points) if (!points.has(point.id)) points.set(point.id, point);
          state.points = points.size;
          state.saved = [...points.values()].slice(0, atlasImportPointLimit);
          state.extracted = [];
          if (result.sampled) state.sampled++;
          if (result.notice) issues.push({ name: state.file, message: result.notice });
        } catch (cause) {
          controller.signal.throwIfAborted();
          issues.push({ name: state.file, message: cause instanceof Error && cause.name !== "TypeError" ? cause.message : "暂时无法读取或分析，请重试。" });
          if (cause instanceof ImportRequestError && cause.blocksImport) {
            if (cause.status === 409) reload();
            throw cause;
          }
        }
        state.processed++;
        refresh();
      }
      if (!files.length) state.stage = "所选内容没有可导入的文件。";
      else if (points.size) state.stage = issues.length ? "已整理到知识图谱。部分文件未完整分析。" : "已整理到知识图谱。";
      else if (state.extracted.length) state.stage = "已提取知识点，比对未完成，尚未写入图谱。";
      else state.stage = issues.length ? "部分资料未能完整分析，请查看下方提示。" : "已处理完毕，图谱未改动。";
    } catch (cause) {
      state.stage = cause instanceof ImportRequestError && cause.blocksImport ? cause.message : "已停止。已整理的知识点已保留。";
    } finally {
      if (request.current === controller) {
        state.file = "";
        refresh();
        const first = points.keys().next().value;
        if (first) onFinish(first);
        setRunning(false);
        request.current = null;
      }
    }
  }

  return <div className="ka-import">
    <button type="button" className="ka-filter ka-import-toggle" onClick={onToggle} aria-expanded={open} aria-controls="ka-import-panel">
      <Upload size={16} aria-hidden="true"/>导入学习资料<ChevronDown size={14} aria-hidden="true"/>
    </button>
    <section id="ka-import-panel" className="ka-import-panel" hidden={!open} aria-label="导入学习资料">
      <p>每份资料通常提炼 1–3 个核心知识点，最多 {atlasImportPointLimit} 个。没有知识点的文件会自动跳过。长文会分段节选。</p>
      <p>选定后会立即分析所选文件。导入文件夹前，请先移出隐私资料。</p>
      <div className="ka-import-choices">
        <input ref={filesInput} type="file" multiple accept={attachmentAccept} hidden onChange={importFiles}/>
        <input ref={folderInput} type="file" webkitdirectory="" multiple hidden onChange={importFiles}/>
        <button type="button" disabled={running || !connection?.configured} onClick={() => filesInput.current?.click()}><FileUp size={16} aria-hidden="true"/>选择文件</button>
        <button type="button" disabled={running || !connection?.configured} onClick={() => folderInput.current?.click()}><FolderOpen size={16} aria-hidden="true"/>选择文件夹</button>
      </div>
      {!connection?.configured && <p>{error ? <>{error} <button className="ka-import-link" type="button" onClick={reload}>重试</button></> : connection
        ? <>请先在设置中<Link href="/settings">连接模型</Link>，再导入资料。</> : "正在读取模型设置…"}</p>}
      {report && <div className="ka-import-report">
        <div role="status" className="ka-import-status">
          {running && <LoaderCircle className="wb-spin" size={15} aria-hidden="true"/>}
          <div>{report.file && <strong>{report.file}</strong>}<span>{report.stage}</span></div>
        </div>
        {report.files > 0 && <p>{report.processed} / {report.files} 份文件已处理 · 已整理 {report.points} 个知识点</p>}
        {report.extracted.length > 0 && <p>已提炼：{report.extracted.join("、")}</p>}
        {report.saved.length > 0 && <ul>{report.saved.map(point => <li key={point.id}>{point.existing ? "匹配已有" : "新增"}：{point.title}</li>)}</ul>}
        {report.points > report.saved.length && <p>其余 {report.points - report.saved.length} 个可在图谱中查看。</p>}
        {report.sampled > 0 && <p>{report.sampled} 份长文使用了原文节选。</p>}
        {report.skipped > 0 && <p>已跳过 {report.skipped} 份未提炼出知识点的文件。</p>}
        {report.unsupported > 0 && <p>已跳过 {report.unsupported} 个格式不受支持的文件。</p>}
        {report.points > 0 && memoryIsTemporary() && <p role="alert">浏览器存储空间不足，部分知识点暂时只在本次打开期间可用。</p>}
        {report.issues.length > 0 && <details open={!running && report.points === 0 ? true : undefined}><summary>{report.issues.length} 份文件有提示</summary><ul>{report.issues.map((issue, index) =>
          <li key={index}>{issue.name} · {issue.message}</li>)}</ul></details>}
        {running && <button type="button" className="ka-import-link" onClick={() => request.current?.abort()}>停止导入</button>}
      </div>}
    </section>
  </div>;
}
