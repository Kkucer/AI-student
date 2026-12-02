"use client";

import Link from "next/link";
import { FileCode2, FolderOpen, GitBranch } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { codeFileAccept, codeLineCount, isCodeFile, isCodeSource, isGitHubCodeHistory, maxCodeBytes, maxCodeLines, maxFolderCandidates, type CodeDraft } from "@/lib/code-diagnostics";
import "./code-diagnostic-source.css";

type LoadedCode = { draft: CodeDraft; text: string };
type FolderEntry = { path: string; file: File };
type RepositoryTree = { repository: string; head: string; paths: string[]; truncated: boolean };
const root = "/api/github/code";

async function requestCode(signal: AbortSignal, path?: string) {
  const response = await fetch(root, path === undefined ? { signal, cache: "no-store" } : {
    signal, cache: "no-store", method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof value?.error === "string" ? value.error : "暂时无法读取 GitHub，请重试。");
  return value;
}

export function CodeSourcePicker({ onLoad }: { onLoad: (source: LoadedCode) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [folder, setFolder] = useState<{ entries: FolderEntry[]; truncated: boolean } | null>(null);
  const [showGitHub, setShowGitHub] = useState(false);
  const [tree, setTree] = useState<RepositoryTree | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => active.current?.abort(), []);

  async function perform(task: (signal: AbortSignal) => Promise<void>) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try { await task(controller.signal); }
    catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error && reason.name !== "TypeError" ? reason.message : "暂时无法读取文件，可以重试。");
    } finally {
      if (!controller.signal.aborted) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  function readLocal(entry: FolderEntry) {
    void perform(async signal => {
      if (!isCodeFile(entry.path)) throw new Error("请选择受支持的代码文件。");
      if (entry.file.size > maxCodeBytes) throw new Error("单文件最多 256 KB。可将待讲解的部分另存为文本后导入。");
      const bytes = await entry.file.arrayBuffer();
      if (signal.aborted) return;
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { throw new Error("文件需要使用 UTF-8 编码。"); }
      if (text.includes("\u0000")) throw new Error("请选择纯文本代码文件。");
      if (codeLineCount(text) > maxCodeLines) throw new Error(`单文件最多 ${maxCodeLines} 行。可先选取需要讲解的代码。`);
      onLoad({ draft: { kind: "local", path: entry.path }, text });
    });
  }

  function selectLocal(event: ChangeEvent<HTMLInputElement>, directory: boolean) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setShowGitHub(false);
    setTree(null);
    setError("");
    if (!directory) {
      setFolder(null);
      readLocal({ path: files[0].name, file: files[0] });
      return;
    }

    const selected = new Map<string, File>();
    let truncated = false;
    for (const file of files) {
      const path = file.webkitRelativePath;
      if (!isCodeFile(path) || file.size > maxCodeBytes || selected.has(path)) continue;
      if (selected.size === maxFolderCandidates) { truncated = true; break; }
      selected.set(path, file);
    }
    const entries = [...selected].map(([path, file]) => ({ path, file })).sort((left, right) => left.path.localeCompare(right.path));
    setFolder({ entries, truncated });
    if (!entries.length) setError("没有找到符合大小限制的代码。请选择包含 UTF-8 源文件的文件夹。");
  }

  function listRepository() {
    setFolder(null);
    setShowGitHub(true);
    setTree(null);
    void perform(async signal => {
      const value = await requestCode(signal);
      if (signal.aborted) return;
      if (!isCodeSource({ kind: "github", repository: value?.repository, commit: value?.head, path: "file" }) || !Array.isArray(value?.files)) {
        throw new Error("GitHub 返回的文件列表无法读取。");
      }
      const paths = value.files.flatMap((item: { path?: unknown } | null) => typeof item?.path === "string" && isCodeFile(item.path) ? [item.path] : []);
      setTree({ repository: value.repository, head: value.head, paths: [...new Set<string>(paths)].sort(), truncated: value.truncated === true });
    });
  }

  function readGitHub(path: string) {
    void perform(async signal => {
      const value = await requestCode(signal, path);
      if (signal.aborted) return;
      const source = { kind: "github", repository: value?.repository, commit: value?.head, path: value?.path };
      if (!isCodeSource(source) || source.kind !== "github" || source.path !== path || typeof value.text !== "string" || !Array.isArray(value.history)) {
        throw new Error("无法定位 GitHub 文件的提交来源。请刷新仓库后重试。");
      }
      if (source.repository.toLowerCase() !== tree?.repository.toLowerCase() || source.commit !== tree.head) {
        throw new Error("仓库或分支刚刚更新，请刷新文件列表后重新选择。");
      }
      if (new Blob([value.text]).size > maxCodeBytes || codeLineCount(value.text) > maxCodeLines || value.text.includes("\u0000")) {
        throw new Error(`请选择 256 KB、${maxCodeLines} 行以内的 UTF-8 源文件。`);
      }
      const history = value.history.filter(isGitHubCodeHistory);
      onLoad({ draft: { ...source, history }, text: value.text });
    });
  }

  return <div className="code-source-pickers" aria-busy={busy}>
    <div className="tool-actions">
      <button type="button" className="secondary-button" onClick={() => fileInput.current?.click()}><FileCode2 size={16} aria-hidden="true" />选择代码文件</button>
      <button type="button" className="secondary-button" onClick={() => folderInput.current?.click()}><FolderOpen size={16} aria-hidden="true" />选择文件夹</button>
      <button type="button" className="secondary-button" aria-expanded={showGitHub} onClick={() => {
        if (!showGitHub) { listRepository(); return; }
        active.current?.abort(); active.current = null; setBusy(false); setShowGitHub(false); setTree(null); setError("");
      }}><GitBranch size={16} aria-hidden="true" />从 GitHub 选择</button>
      <input hidden aria-label="本地代码文件" type="file" ref={fileInput} accept={codeFileAccept} onChange={event => selectLocal(event, false)} />
      <input hidden aria-label="本地代码文件夹" type="file" ref={folderInput} webkitdirectory="" onChange={event => selectLocal(event, true)} />
    </div>
    {folder && folder.entries.length > 0 && <>
      <label className="tool-field">文件夹里的源文件<select value="" disabled={busy} onChange={event => {
        const entry = folder.entries.find(file => file.path === event.target.value);
        if (entry) readLocal(entry);
      }}><option value="" disabled>选择要诊断的文件</option>{folder.entries.map(entry => <option key={entry.path} value={entry.path}>{entry.path}</option>)}</select></label>
      {folder.truncated && <p className="code-source-hint">当前列出 {maxFolderCandidates} 个文件。可选择更小的子目录以找到其他文件。</p>}
    </>}
    {showGitHub && <div className="code-github-picker">
      {tree ? <>
        <div className="tool-card-heading"><strong>{tree.repository}</strong><button type="button" className="text-button" disabled={busy} onClick={listRepository}>刷新文件列表</button></div>
        {tree.paths.length ? <label className="tool-field">仓库里的源文件<select value="" disabled={busy} onChange={event => readGitHub(event.target.value)}>
          <option value="" disabled>选择要诊断的文件</option>{tree.paths.map(path => <option key={path} value={path}>{path}</option>)}
        </select></label> : <p>所选仓库目录中没有可读的代码文件。</p>}
        {tree.truncated && <p className="code-source-hint">文件列表只展示部分结果，可在设置里缩小仓库目录。</p>}
      </> : !busy && <div className="tool-actions"><Link className="text-button" href="/settings">前往设置连接仓库</Link><button type="button" className="text-button" onClick={listRepository}>重试读取仓库</button></div>}
    </div>}
    {busy && <p className="code-source-hint" role="status">正在读取来源…</p>}
    {error && <p className="code-source-error" role="alert">{error}</p>}
  </div>;
}

export function revealCodeLine(line: number) {
  const row = document.getElementById(`line-${line}`);
  const details = row?.closest("details");
  if (!row || !details) return;
  details.open = true;
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "center", inline: "nearest" });
}

export function CodeSourceText({ text }: { text: string }) {
  const rows = text.split(/\r\n?|\n/);

  useEffect(() => {
    const reveal = () => {
      const target = /^#line-([1-9]\d*)$/.exec(window.location.hash);
      if (target) revealCodeLine(Number(target[1]));
    };
    const frame = requestAnimationFrame(reveal);
    window.addEventListener("hashchange", reveal);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("hashchange", reveal); };
  }, [text]);

  return <details className="tool-source code-source"><summary>查看带行号的源文件</summary>
    <ol className="code-source-rows" aria-label="带行号的源文件">{rows.map((row, index) => <li key={index} id={`line-${index + 1}`} tabIndex={-1}>
      <span className="code-source-number" aria-hidden="true">{index + 1}</span><code>{row || " "}</code>
    </li>)}</ol>
  </details>;
}

export function CodeExplanation({ explanation, save }: { explanation?: string; save: (value: string) => void }) {
  const [draft, setDraft] = useState(explanation ?? "");
  const ready = draft.trim() !== "" && draft.trim() !== explanation;
  return <details className="code-explanation">
    <summary>{explanation ? "查看或修改讲解" : "补充这一行的讲解"}</summary>
    <form onSubmit={event => { event.preventDefault(); if (ready) save(draft.trim()); }}>
      <label className="tool-field">我的讲解<textarea rows={3} maxLength={6000} value={draft} onChange={event => setDraft(event.target.value)}
        placeholder="用一个具体输入说明这段逻辑，记录你检查过的边界。" /></label>
      <button type="submit" className="secondary-button" disabled={!ready}>保存讲解</button>
    </form>
  </details>;
}
