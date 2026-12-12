"use client";

import Link from "next/link";
import { ChevronDown, FileUp, FolderOpen, LoaderCircle, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useConnection } from "@/components/why/connection";
import { atlasFileName, importAtlasFile, ImportRequestError, isAtlasMaterial } from "@/lib/knowledge-atlas/import-client";
import { attachmentAccept } from "@/lib/whyboard/attachments";
import { memoryIsTemporary } from "@/lib/learning-agent/memory";

type Report = { files: number; processed: number; points: number; extracted: number; successfulBatches: number; skipped: number;
  file: string; stage: string; issues: { name: string; message: string }[] };

export function AtlasImportPanel({ onFinish }: { onFinish: (id: string) => void }) {
  const [open, setOpen] = useState(false);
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
    const points = new Set<string>();
    const issues: Report["issues"] = [];
    const state: Report = { files: files.length, skipped: selected.length - files.length, processed: 0,
      points: 0, extracted: 0, successfulBatches: 0, file: "", stage: "", issues };
    const refresh = () => { if (request.current === controller) setReport({ ...state, issues: [...issues] }); };
    refresh();
    try {
      for (const file of files) {
        controller.signal.throwIfAborted();
        state.file = atlasFileName(file);
        try {
          const notice = await importAtlasFile(file, controller.signal, message => { state.stage = message; refresh(); },
            ids => {
              for (const id of ids) points.add(id);
              state.points = points.size;
              refresh();
            }, count => {
              state.successfulBatches++;
              state.extracted += count;
              refresh();
            });
          if (notice) issues.push({ name: state.file, message: notice });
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
      else if (state.extracted) state.stage = "模型已提取知识点，但图谱比对未完成。";
      else state.stage = issues.length ? "资料分析失败，请查看下方原因。" : "资料中没有识别到可单独学习的知识点。";
    } catch (cause) {
      state.stage = cause instanceof ImportRequestError && cause.blocksImport ? cause.message : "已停止。已整理的知识点已保留。";
    } finally {
      if (request.current === controller) {
        state.file = "";
        refresh();
        const first = points.values().next().value;
        if (first) onFinish(first);
        setRunning(false);
        request.current = null;
      }
    }
  }

  return <div className="ka-import">
    <button type="button" className="ka-filter ka-import-toggle" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="ka-import-panel">
      <Upload size={16} aria-hidden="true"/>导入学习资料<ChevronDown size={14} aria-hidden="true"/>
    </button>
    <section id="ka-import-panel" className="ka-import-panel" hidden={!open} aria-label="导入学习资料">
      <p>可导入文件或整个文件夹。长资料会分批发送给已连接的模型并整理到图谱，可能需要一些时间。</p>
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
        {report.files > 0 && <p>模型已返回 {report.successfulBatches} 段提取结果。</p>}
        {report.skipped > 0 && <p>已跳过 {report.skipped} 个格式不受支持的文件。</p>}
        {report.points > 0 && memoryIsTemporary() && <p role="alert">浏览器存储空间不足，部分知识点暂时只在本次打开期间可用。</p>}
        {report.issues.length > 0 && <details open={!running && report.points === 0 ? true : undefined}><summary>{report.issues.length} 份文件有提示</summary><ul>{report.issues.map((issue, index) =>
          <li key={index}>{issue.name} · {issue.message}</li>)}</ul></details>}
        {running && <button type="button" className="ka-import-link" onClick={() => request.current?.abort()}>停止导入</button>}
      </div>}
    </section>
  </div>;
}
