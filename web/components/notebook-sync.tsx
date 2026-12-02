"use client";

import Link from "next/link";
import { Download, FolderOpen, GitBranch, Upload } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { notesPrefix } from "@/lib/account-types";
import { lessonPath, type Lesson } from "@/lib/lessons";
import { materialPracticeHref } from "@/lib/material-practice";
import { scanGitHubNotes, writeGitHubNote, type GitHubNotebookSnapshot } from "@/lib/notebook-github";
import { generatedMaterialNote, generatedNote, linkedLesson, markdownBytes, materialNotebookPath, notebookFileLimit, planMarkdownSync,
  versionAt, type MarkdownChange, type MarkdownFiles, type MaterialNotebookNote } from "@/lib/notebook-sync";
import {
  authorizeVault, connectVault, directoryPicker, disconnectVault, downloadNote, editNotebookFile, notebookOwner,
  NotebookEditConflict, notebookStorageChanged, openGeneratedNotebookFile, persistNotebookEdit, readNotebook, readNotebookEdit, readSelectedNotes,
  readVaultFile, recordNotebookBackup, recordNotebookSync, rememberMatchingFiles, requireNotebookOwner, scanVault, writeVaultFile,
  type NotebookEdit, type NotebookWorkspace, type VaultDirectory,
} from "@/lib/obsidian-vault";
import type { Session } from "@/lib/study";
import { readPart, workspaceScopeChanged } from "@/lib/workspace-storage";
import { NotebookSyncPreview, type NotebookDecision, type NotebookDecisions } from "./notebook-sync-preview";

type Target =
  | { kind: "obsidian"; title: string; key: string; writable: true; handle: VaultDirectory }
  | { kind: "github"; title: string; key: string; writable: boolean; snapshot: GitHubNotebookSnapshot }
  | { kind: "files"; title: string; key: null; writable: false };
type Preview = { target: Target; changes: MarkdownChange[] };
type NotebookSyncProps = { lesson: Lesson; session: Session; materialNotes: MaterialNotebookNote[] };

function subscribeScope(listener: () => void) {
  window.addEventListener(workspaceScopeChanged, listener);
  return () => window.removeEventListener(workspaceScopeChanged, listener);
}

function messageFor(error: unknown) {
  return error instanceof Error ? error.message : "笔记操作未完成，请重试。";
}

async function checkNativeBinding(owner: string, target: Extract<Target, { kind: "obsidian" }>) {
  const current = (await readNotebook(owner)).directory;
  requireNotebookOwner(owner);
  if (!current || "obsidian:" + current.id !== target.key) throw new Error("Obsidian 目录已经更换，请重新检查。");
}

async function makePreview(owner: string, target: Target, external: MarkdownFiles) {
  const workspace = await readNotebook(owner);
  requireNotebookOwner(owner);
  const base = target.key ? workspace.bases[target.key] ?? {} : {};
  const changes = planMarkdownSync(base, workspace.files, external, target.kind === "files" ? Object.keys(external) : undefined);
  if (target.key) await rememberMatchingFiles(owner, target.key, changes);
  return { target, changes: changes.filter(change => change.action !== "unchanged") };
}

function selectedMarkdown(change: MarkdownChange, decision: NotebookDecision) {
  return decision.choice === "merge" ? decision.text : decision.choice === "local" ? change.local : change.external;
}

function withNoteLock<T>(owner: string, path: string, action: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request("feynman-notebook:" + owner + ":" + path, action) : action();
}

async function fileResult(owner: string, target: Target, change: MarkdownChange, text: string, github?: GitHubNotebookSnapshot) {
  requireNotebookOwner(owner);
  if (markdownBytes(text) > notebookFileLimit) throw new Error("Markdown 超过 256 KB，请拆分后再同步。");
  if (target.kind === "obsidian") {
    await checkNativeBinding(owner, target);
    if (await readVaultFile(target.handle, change.path) !== change.external) {
      throw new Error("目录版本已经更新，请重新查看预览。");
    }
  }
  if (github && versionAt(github.files, change.path) !== change.external) {
    throw new Error("GitHub 版本已经更新，请重新查看预览。");
  }
  const externalWrite = text !== change.external && target.kind !== "files";
  if (externalWrite && !target.writable) throw new Error("此连接没有写入权限。");
  await recordNotebookBackup(owner, target.title, change);
  requireNotebookOwner(owner);
  if (externalWrite && target.kind === "obsidian") {
    await checkNativeBinding(owner, target);
    await writeVaultFile(target.handle, change.path, change.external, text, () => checkNativeBinding(owner, target));
    if (await readVaultFile(target.handle, change.path) !== text) throw new Error("写入后目录文件又发生变化，请重新检查。");
  }
  if (externalWrite && github && target.kind === "github") {
    await writeGitHubNote(github, change.path, github.shas[change.path] ?? null, text);
  }
  await recordNotebookSync(owner, target.key, change, text);
}

function NotebookSyncPanel({ owner, lesson, session, materialNotes }: NotebookSyncProps & { owner: string }) {
  const [workspace, setWorkspace] = useState<NotebookWorkspace>();
  const [source, setSource] = useState<"obsidian" | "github">("obsidian");
  const [materialPath, setMaterialPath] = useState("");
  const [editor, setEditor] = useState<NotebookEdit>();
  const [editConflict, setEditConflict] = useState<{ saved: string | null }>();
  const [draftStored, setDraftStored] = useState(true);
  const [preview, setPreview] = useState<Preview>();
  const [decisions, setDecisions] = useState<NotebookDecisions>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDetailsElement>(null);
  const active = useRef(false);
  const supportsDirectory = useSyncExternalStore(subscribeScope, () => typeof directoryPicker() === "function", () => true);
  const dirty = Boolean(editor && editor.text !== editor.original);
  const selectedLesson = editor ? linkedLesson(editor.text) : undefined;
  const availableMaterialNotes = new Map(materialNotes.map(note => [materialNotebookPath(note), note]));
  const activeMaterial = availableMaterialNotes.get(materialPath);
  const editorMaterial = editor && availableMaterialNotes.get(editor.path);
  const names = Object.keys(workspace?.files ?? {}).sort((a, b) => a.localeCompare(b, "zh-CN"));

  useEffect(() => {
    let listening = true;
    let restored = false;
    const refresh = () => {
      void readNotebook(owner).then(current => {
        if (!listening || notebookOwner() !== owner) return;
        setWorkspace(current);
        if (restored) return;
        restored = true;
        const draft = readNotebookEdit(owner);
        if (!draft) return;
        const saved = versionAt(current.files, draft.path);
        if (saved === draft.text) {
          setEditor({ ...draft, original: saved });
          setDraftStored(persistNotebookEdit(owner));
        } else {
          setEditor(draft);
          if (saved !== draft.original) setEditConflict({ saved });
        }
        if (panel.current) panel.current.open = true;
      }, error => { if (listening) setProblem(messageFor(error)); });
    };
    const storage = (event: StorageEvent) => { if (event.key === notebookStorageChanged) refresh(); };
    refresh();
    window.addEventListener(notebookStorageChanged, refresh);
    window.addEventListener("storage", storage);
    return () => {
      listening = false;
      window.removeEventListener(notebookStorageChanged, refresh);
      window.removeEventListener("storage", storage);
    };
  }, [owner]);

  useEffect(() => {
    if (draftStored || !dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draftStored, dirty]);

  function showEditor(next?: NotebookEdit) {
    if (!next || next.path !== editor?.path) setEditConflict(undefined);
    setEditor(next);
    setDraftStored(persistNotebookEdit(owner, next));
  }

  async function run(action: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setNotice("");
    setProblem("");
    try {
      requireNotebookOwner(owner);
      await action();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setProblem(messageFor(error));
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  function showPreview(next: Preview) {
    setPreview(next);
    setDecisions(Object.fromEntries(next.changes.filter(change => change.action === "pull")
      .map(change => [change.path, { choice: "external" }])));
  }

  function folder() {
    void run(async () => {
      const result = await connectVault(owner, workspace?.directory);
      setWorkspace(result);
      setPreview(undefined);
      setNotice("已连接 " + result.directory?.handle.name + "。");
    });
  }

  function check() {
    void run(async () => {
      if (source === "github") {
        const snapshot = await scanGitHubNotes();
        showPreview(await makePreview(owner, {
          kind: "github", title: snapshot.repository + " · " + snapshot.branch + (snapshot.notesDirectory ? " / " + snapshot.notesDirectory : ""),
          key: "github:" + snapshot.connectionId, writable: snapshot.allowWrite, snapshot,
        }, snapshot.files));
        return;
      }
      const directory = workspace?.directory;
      if (!directory) throw new Error("请先连接 Obsidian 笔记目录。");
      await authorizeVault(directory.handle, "read");
      requireNotebookOwner(owner);
      showPreview(await makePreview(owner, {
        kind: "obsidian", title: directory.handle.name, key: "obsidian:" + directory.id, writable: true, handle: directory.handle,
      }, await scanVault(directory.handle)));
    });
  }

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    void run(async () => {
      const external = await readSelectedNotes(files);
      showPreview(await makePreview(owner, { kind: "files", title: "所选 Markdown 文件", key: null, writable: false }, external));
    });
  }

  function addNote(materialNote?: MaterialNotebookNote) {
    void run(async () => {
      if (dirty) return;
      const note = materialNote ? generatedMaterialNote(materialNote, window.location.origin) :
        generatedNote(lesson, session, readPart(notesPrefix + lesson.id) ?? "");
      const { text, created } = await withNoteLock(owner, note.path, () => openGeneratedNotebookFile(owner, note.path, note.text));
      showEditor({ path: note.path, text, original: text });
      setPreview(undefined);
      setNotice(created ? "学习笔记已加入同步文件。" : "已打开已有的同步笔记。");
    });
  }

  function saveEditor() {
    if (!editor || editConflict) return;
    void run(async () => {
      try {
        await withNoteLock(owner, editor.path, () => editNotebookFile(owner, editor.path, editor.text, editor.original));
      } catch (error) {
        if (!(error instanceof NotebookEditConflict)) throw error;
        setEditConflict({ saved: error.saved });
        return;
      }
      showEditor({ ...editor, original: editor.text });
      setNotice("Markdown 已保存到工作台同步区。");
    });
  }

  function apply() {
    if (!preview || dirty || editConflict) return;
    void run(async () => {
      const { target, changes } = preview;
      const chosen = changes.flatMap(change => {
        const choice = decisions[change.path];
        const text = choice ? selectedMarkdown(change, choice) : null;
        return text === null ? [] : [{ change, text }];
      });
      if (target.kind === "obsidian") {
        const writes = chosen.some(({ change, text }) => text !== change.external);
        await authorizeVault(target.handle, writes ? "readwrite" : "read");
        await checkNativeBinding(owner, target);
      }
      const github = target.kind === "github" ? await scanGitHubNotes() : undefined;
      if (github && target.kind === "github" && github.connectionId !== target.snapshot.connectionId) {
        throw new Error("GitHub 连接已更换，请重新检查。");
      }
      const applied = new Map<string, string>();
      const problems: string[] = [];
      for (const { change, text } of chosen) {
        try {
          await withNoteLock(owner, change.path, () => fileResult(owner, target, change, text, github));
          applied.set(change.path, text);
        } catch (error) {
          problems.push(change.path + "：" + messageFor(error));
          if (notebookOwner() !== owner) break;
        }
      }
      requireNotebookOwner(owner);
      const remaining = changes.filter(change => !applied.has(change.path));
      setPreview(remaining.length ? { target, changes: remaining } : undefined);
      if (editor && applied.has(editor.path)) {
        const text = applied.get(editor.path)!;
        showEditor({ ...editor, text, original: text });
      } else if (!editor && applied.size === 1) {
        const [path, text] = applied.entries().next().value!;
        showEditor({ path, text, original: text });
      }
      if (applied.size) setNotice("已应用 " + applied.size + " 份文件。");
      if (problems.length) setProblem(problems.slice(0, 3).join("；") + (problems.length > 3 ? " · 共 " + problems.length + " 份未完成" : ""));
    });
  }

  return <details className="notebook-sync" ref={panel}>
    <summary><strong>Markdown 同步</strong><span className="journal-meta">Obsidian / GitHub</span></summary>
    <div className="notebook-sync-body">
      <div className="journal-bar">
        <div className="journal-tabs notebook-source" aria-label="同步来源" role="group">
          <button type="button" disabled={busy} aria-pressed={source === "obsidian"}
            onClick={() => { setSource("obsidian"); setPreview(undefined); setProblem(""); setNotice(""); }}>Obsidian</button>
          <button type="button" disabled={busy} aria-pressed={source === "github"}
            onClick={() => { setSource("github"); setPreview(undefined); setProblem(""); setNotice(""); }}>GitHub</button>
        </div>
        <div className="journal-actions">
          <button type="button" className="secondary-button" disabled={busy || dirty || !workspace} onClick={() => addNote()}>添加本节笔记</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={15}/>导入 Markdown</button>
          <input type="file" hidden ref={fileInput} onChange={upload} multiple accept=".md,.markdown,text/markdown"/>
        </div>
      </div>
      {materialNotes.length > 0 && <div className="journal-bar notebook-material-picker">
        <label className="notebook-file-select">导入讲义的笔记
          <select disabled={busy || dirty} value={activeMaterial ? materialPath : ""} onChange={event => setMaterialPath(event.currentTarget.value)}>
            <option value="">选择已写过的知识点</option>
            {[...availableMaterialNotes].map(([path, { material, point }]) => <option key={path} value={path}>{material.title} · {point.title}</option>)}
          </select>
        </label>
        <button type="button" className="secondary-button" disabled={busy || dirty || !activeMaterial || !workspace}
          onClick={() => { if (activeMaterial) addNote(activeMaterial); }}>加入同步文件</button>
      </div>}
      <div className="notebook-connection journal-bar">
        {source === "obsidian" ? <>
          <span className="journal-meta"><FolderOpen size={16}/>{supportsDirectory
            ? workspace?.directory?.handle.name ?? "选择 Obsidian 笔记目录"
            : "使用 Markdown 导入和下载在浏览器与 Obsidian 之间传递文件"}</span>
          <div className="journal-actions">
            {supportsDirectory && <button type="button" className="secondary-button" disabled={busy}
              onClick={folder}>{workspace?.directory ? "更换目录" : "连接目录"}</button>}
            {workspace?.directory && <button type="button" className="text-button" disabled={busy} onClick={() => {
              void run(async () => {
                setWorkspace(await disconnectVault(owner));
                setPreview(undefined);
                setNotice("已断开目录。");
              });
            }}>断开</button>}
            {supportsDirectory && workspace?.directory && <button type="button" className="primary-button" disabled={busy} onClick={check}>检查同步</button>}
          </div>
        </> : <>
          <span className="journal-meta"><GitBranch size={16}/>从设置中授权的仓库读取 Markdown</span>
          <div className="journal-actions">
            <Link className="text-button" href="/settings">GitHub 设置</Link>
            <button type="button" className="primary-button" disabled={busy} onClick={check}>检查同步</button>
          </div>
        </>}
      </div>
      <div className="journal-bar">
        <label className="notebook-file-select">工作台笔记
          <select disabled={busy || dirty || !names.length} value={editor?.path ?? ""} onChange={event => {
            const path = event.currentTarget.value;
            const text = versionAt(workspace?.files ?? {}, path);
            showEditor(text === null ? undefined : { path, text, original: text });
          }}>
            <option value="">选择 Markdown 文件</option>
            {names.map(path => <option value={path} key={path}>{path}</option>)}
          </select>
        </label>
        {editor && <button type="button" className="secondary-button" onClick={() => downloadNote(editor.path, editor.text)}>
          <Download size={15}/>下载 Markdown
        </button>}
      </div>
      {editor && <div className="notebook-note-editor">
        <label className="notebook-merge-label">编辑 Markdown
          <textarea className="journal-editor notebook-markdown" value={editor.text} spellCheck={false} disabled={busy}
            onChange={event => showEditor({ ...editor, text: event.currentTarget.value })}/>
        </label>
        {editConflict && <div className="notebook-edit-conflict">
          <p role="status">另一处更新了这篇笔记。你的草稿仍在编辑区。</p>
          <details className="notebook-comparison" open><summary>查看已保存版本</summary>
            <pre>{editConflict.saved ?? "已保存的文件已移除。"}</pre>
          </details>
          <div className="journal-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => {
              showEditor({ ...editor, original: editConflict.saved }); setEditConflict(undefined);
            }}>保留草稿继续编辑</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => {
              const saved = editConflict.saved;
              showEditor(saved === null ? undefined : { ...editor, text: saved, original: saved }); setEditConflict(undefined);
            }}>放弃草稿并载入已保存版</button>
          </div>
        </div>}
        <div className="journal-bar">
          {editorMaterial ? <Link className="text-button" href={materialPracticeHref(editorMaterial.material.id, editorMaterial.point.id)}>返回讲义讲解</Link> :
            selectedLesson ? <Link className="text-button" href={lessonPath(selectedLesson.id)}>返回{selectedLesson.title}讲解</Link> : <span/>}
          <div className="journal-actions">
            {dirty && !editConflict && <button type="button" disabled={busy} className="text-button"
              onClick={() => showEditor(editor.original === null ? undefined : { ...editor, text: editor.original })}>还原正在编辑的版本</button>}
            <button type="button" className="secondary-button" disabled={busy || !dirty || !!editConflict} onClick={saveEditor}>保存 Markdown</button>
          </div>
        </div>
        {dirty && !draftStored && <p role="status" className="notebook-problem">草稿暂时无法写入浏览器。 <button type="button" className="text-button"
          onClick={() => setDraftStored(persistNotebookEdit(owner, editor))}>重试保存草稿</button></p>}
      </div>}
      {preview && <NotebookSyncPreview changes={preview.changes} target={preview.target.title} writable={preview.target.writable}
        filesOnly={preview.target.kind === "files"} choices={decisions}
        onChoice={(path, choice) => setDecisions(current => ({ ...current, [path]: choice }))} apply={apply} busy={busy} unsaved={dirty || !!editConflict}/>}
      {busy && <p role="status" className="journal-meta">正在处理笔记…</p>}
      {notice && <p role="status" className="journal-meta">{notice}</p>}
      {problem && <p role="alert" className="notebook-problem">{problem}</p>}
      {!!workspace?.backups.length && <details className="notebook-backups">
        <summary>同步前快照</summary>
        <ul>{workspace.backups.map(backup => <li key={backup.id} className="journal-bar">
          <span>{backup.path} <span className="journal-meta">· {new Date(backup.savedAt).toLocaleString("zh-CN")}</span></span>
          <div className="journal-actions">
            {(["base", "local", "external"] as const).map(side => {
              const text = backup[side];
              return text === null ? null : <button type="button" key={side} className="text-button"
                onClick={() => downloadNote(backup.path, text)}>下载{side === "base" ? "共同版本" : side === "local" ? "工作台版本" : "外部版本"}</button>;
            })}
          </div>
        </li>)}</ul>
      </details>}
    </div>
  </details>;
}

export function NotebookSync(props: NotebookSyncProps) {
  const owner = useSyncExternalStore(subscribeScope, notebookOwner, () => "guest");
  return <NotebookSyncPanel key={owner} owner={owner} {...props}/>;
}

