"use client";

import { isMarkdownPath, markdownBytes, notebookFileCount, notebookFileLimit, reservedDirectory, sourceFileText, versionAt, type MarkdownChange, type MarkdownFiles } from "./notebook-sync";
import { workspaceOwner } from "./workspace-storage";

type DirectoryPermission = { mode: "read" | "readwrite" };
export type VaultDirectory = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemHandle>;
  requestPermission?: (options: DirectoryPermission) => Promise<PermissionState>;
};
type DirectoryPicker = (options: { mode: "readwrite"; id: string }) => Promise<VaultDirectory>;

type LocalConnection = { id: string; handle: VaultDirectory };
export type NotebookBackup = Omit<MarkdownChange, "action"> & {
  id: string; target: string; savedAt: number;
};
export type NotebookWorkspace = {
  owner: string;
  files: MarkdownFiles;
  bases: Record<string, MarkdownFiles>;
  backups: NotebookBackup[];
  directory?: LocalConnection;
};
export type NotebookEdit = { path: string; text: string; original: string | null };
export class NotebookEditConflict extends Error {
  constructor(readonly saved: string | null) {
    super("工作台里已经保存了另一个版本。");
  }
}
const storeName = "workspaces";
let database: Promise<IDBDatabase> | undefined;
export const notebookStorageChanged = "feynman-notebook-sync-change";

export const notebookOwner = () => workspaceOwner() ? "account:" + workspaceOwner() : "guest";

export function requireNotebookOwner(owner: string) {
  if (owner !== notebookOwner()) throw new Error("工作区已经切换，请重新检查同步。");
}

const editKey = (owner: string) => "feynman-notebook-draft.v1:" + owner;

export function readNotebookEdit(owner: string): NotebookEdit | undefined {
  requireNotebookOwner(owner);
  try {
    const value = JSON.parse(sessionStorage.getItem(editKey(owner)) ?? "null") as Partial<NotebookEdit> | null;
    if (typeof value?.path === "string" && isMarkdownPath(value.path) && typeof value.text === "string" &&
        (typeof value.original === "string" || value.original === null) && value.text !== value.original) {
      return { path: value.path, text: value.text, original: value.original };
    }
  } catch { /* Unavailable or invalid draft storage leaves the saved notes accessible. */ }
}

export function persistNotebookEdit(owner: string, edit?: NotebookEdit) {
  requireNotebookOwner(owner);
  const key = editKey(owner);
  try {
    if (edit && edit.text !== edit.original) sessionStorage.setItem(key, JSON.stringify(edit));
    else sessionStorage.removeItem(key);
    return true;
  } catch { return false; }
}

function connection() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("feynman-notebook-sync", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "owner" });
      request.onsuccess = () => {
        const opened = request.result;
        opened.onversionchange = () => { opened.close(); database = undefined; };
        resolve(opened);
      };
      request.onerror = () => reject(new Error("无法打开笔记存储。"));
      request.onblocked = () => reject(new Error("笔记存储被旧标签页占用。"));
    });
    void database.catch(() => { database = undefined; });
  }
  return database;
}

const emptyNotebook = (owner: string): NotebookWorkspace => ({ owner, files: {}, bases: {}, backups: [] });

export async function readNotebook(owner: string) {
  const db = await connection();
  return new Promise<NotebookWorkspace>((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const request = tx.objectStore(storeName).get(owner);
    request.onsuccess = () => resolve(request.result ?? emptyNotebook(owner));
    request.onerror = () => reject(new Error("无法读取本机同步笔记。"));
  });
}

export async function updateNotebook(owner: string, update: (data: NotebookWorkspace) => void) {
  requireNotebookOwner(owner);
  const db = await connection();
  requireNotebookOwner(owner);
  const result = await new Promise<NotebookWorkspace>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const request = store.get(owner);
    let workspace: NotebookWorkspace;
    let failure: unknown;
    request.onsuccess = () => {
      try {
        requireNotebookOwner(owner);
        workspace = request.result ?? emptyNotebook(owner);
        update(workspace);
        store.put(workspace);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(workspace);
    tx.onabort = tx.onerror = () => reject(failure ?? new Error("无法保存笔记同步记录。请检查浏览器存储空间。"));
  });
  window.dispatchEvent(new Event(notebookStorageChanged));
  try { localStorage.setItem(notebookStorageChanged, crypto.randomUUID()); } catch { /* This tab already received the update. */ }
  return result;
}

function checkedText(text: string) {
  if (markdownBytes(text) > notebookFileLimit) throw new Error("Markdown 超过 256 KB，请拆分后再保存。");
}

function setNote(workspace: NotebookWorkspace, path: string, text: string) {
  if (!isMarkdownPath(path)) throw new Error("Markdown 文件路径无效。");
  checkedText(text);
  if (!Object.hasOwn(workspace.files, path) && Object.keys(workspace.files).length >= notebookFileCount) {
    throw new Error("工作台同步区已达到 200 篇笔记。");
  }
  workspace.files[path] = text;
}

export function editNotebookFile(owner: string, path: string, proposed: string, known: string | null) {
  return updateNotebook(owner, workspace => {
    const saved = versionAt(workspace.files, path);
    if (saved !== known) throw new NotebookEditConflict(saved);
    setNote(workspace, path, proposed);
  });
}

export async function openGeneratedNotebookFile(owner: string, path: string, proposed: string) {
  let created = false;
  const workspace = await updateNotebook(owner, current => {
    if (versionAt(current.files, path) !== null) return;
    setNote(current, path, proposed);
    created = true;
  });
  requireNotebookOwner(owner);
  return { text: workspace.files[path], created };
}

export function recordNotebookBackup(owner: string, target: string, change: MarkdownChange) {
  return updateNotebook(owner, workspace => {
    if (versionAt(workspace.files, change.path) !== change.local) throw new Error("工作台笔记在预览后已经修改，请重新检查。");
    workspace.backups = [{
      id: crypto.randomUUID(), path: change.path, target, base: change.base, local: change.local, external: change.external, savedAt: Date.now(),
    }, ...workspace.backups].slice(0, 20);
  });
}

export function rememberMatchingFiles(owner: string, target: string, changes: MarkdownChange[]) {
  const matching = changes.filter(change => change.action === "unchanged" && change.local !== null && change.local !== change.base);
  if (!matching.length) return;
  return updateNotebook(owner, workspace => {
    if (target.startsWith("obsidian:") && target !== "obsidian:" + workspace.directory?.id) {
      throw new Error("Obsidian 目录发生变化，请重新检查。");
    }
    const base = workspace.bases[target] ?? {};
    for (const change of matching) {
      if (change.local !== null && versionAt(workspace.files, change.path) === change.local) {
        base[change.path] = change.local;
      }
    }
    workspace.bases[target] = base;
    const obsolete = Object.keys(workspace.bases).filter(key => key.startsWith("github:") && key !== target);
    if (target.startsWith("github:") && obsolete.length > 4) delete workspace.bases[obsolete[0]];
  });
}

export function recordNotebookSync(owner: string, target: string | null, change: MarkdownChange, text: string) {
  return updateNotebook(owner, workspace => {
    if (target?.startsWith("obsidian:") && target !== "obsidian:" + workspace.directory?.id) {
      throw new Error("Obsidian 目录已经更换，请重新检查。");
    }
    if (versionAt(workspace.files, change.path) !== change.local) throw new Error("工作台笔记在预览后已经修改，请重新检查。");
    setNote(workspace, change.path, text);
    if (target) {
      const base = workspace.bases[target] ?? {};
      base[change.path] = text;
      workspace.bases[target] = base;
    }
  });
}

export function directoryPicker() {
  return (window as Window & { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
}

export async function connectVault(owner: string, previous?: LocalConnection) {
  const pick = directoryPicker();
  if (!pick) throw new Error("此浏览器可以使用文件导入和 Markdown 下载。");
  const handle = await pick.call(window, { mode: "readwrite", id: "feynman-notebook" });
  const same = previous && await previous.handle.isSameEntry(handle);
  return updateNotebook(owner, workspace => {
    if (workspace.directory && !same) delete workspace.bases["obsidian:" + workspace.directory.id];
    workspace.directory = { id: same ? previous.id : crypto.randomUUID(), handle };
  });
}

export function disconnectVault(owner: string) {
  return updateNotebook(owner, workspace => {
    if (workspace.directory) delete workspace.bases["obsidian:" + workspace.directory.id];
    delete workspace.directory;
  });
}

export async function authorizeVault(handle: VaultDirectory, mode: DirectoryPermission["mode"]) {
  if (handle.requestPermission && await handle.requestPermission({ mode }) !== "granted") {
    throw new Error(mode === "readwrite" ? "需要写入目录权限。可以保留预览或下载 Markdown。" : "需要读取目录权限，也可以直接导入 Markdown 文件。");
  }
}

function vaultError(error: unknown) {
  if (error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name)) {
    return new Error("目录访问授权已失效，请重新连接目录。");
  }
  return error;
}

export async function scanVault(root: VaultDirectory) {
  const result: MarkdownFiles = {};
  let directories = 0;
  let files = 0;
  async function visit(directory: VaultDirectory, prefix = "", depth = 0) {
    if (++directories > 600 || depth > 15) throw new Error("目录层级或范围过大，请选择具体笔记子目录。");
    for await (const entry of directory.values()) {
      if (reservedDirectory(entry.name)) continue;
      const path = prefix + entry.name;
      if (entry.kind === "directory") await visit(entry as VaultDirectory, path + "/", depth + 1);
      if (entry.kind !== "file" || !/\.(?:md|markdown)$/i.test(entry.name)) continue;
      if (!isMarkdownPath(path)) throw new Error("无法同步文件路径 " + path + "。");
      if (++files > notebookFileCount) throw new Error("此目录超过 200 篇 Markdown，请选择更小的笔记目录。");
      result[path] = await sourceFileText(await (entry as FileSystemFileHandle).getFile());
    }
  }
  try { await visit(root); }
  catch (error) { throw vaultError(error); }
  return result;
}

async function fileInVault(root: VaultDirectory, path: string, create = false) {
  if (!isMarkdownPath(path)) throw new Error("Markdown 文件路径无效。");
  const pieces = path.split("/");
  const filename = pieces.pop()!;
  let directory: FileSystemDirectoryHandle = root;
  for (const piece of pieces) directory = await directory.getDirectoryHandle(piece, { create });
  return directory.getFileHandle(filename, { create });
}

const missing = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError";

export async function readVaultFile(root: VaultDirectory, path: string) {
  try { return await sourceFileText(await (await fileInVault(root, path)).getFile()); }
  catch (error) {
    if (missing(error)) return null;
    throw vaultError(error);
  }
}

export async function writeVaultFile(root: VaultDirectory, path: string, expected: string | null, text: string, beforeCommit?: () => Promise<void>) {
  checkedText(text);
  if (await readVaultFile(root, path) !== expected) throw new Error("目录文件在预览后已经更新，请重新检查。");
  const file = await fileInVault(root, path, true);
  if (await sourceFileText(await file.getFile()) !== (expected ?? "")) throw new Error("目录文件在预览后已经更新，请重新检查。");
  const options: FileSystemCreateWritableOptions & { mode: "exclusive" } = { keepExistingData: false, mode: "exclusive" };
  const writer = await file.createWritable(options).catch(error => {
    if (error instanceof DOMException && ["InvalidStateError", "NoModificationAllowedError"].includes(error.name)) {
      throw new Error("目录文件正被另一个写入操作使用，请重新检查后重试。");
    }
    throw vaultError(error);
  });
  try {
    await writer.write(text);
    await beforeCommit?.();
    if (await readVaultFile(root, path) !== (expected ?? "")) throw new Error("目录文件在保存期间已修改，请重新检查。");
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => undefined);
    throw vaultError(error);
  }
}

export async function readSelectedNotes(files: File[]) {
  if (files.length > notebookFileCount) throw new Error("一次最多选择 200 篇 Markdown。");
  const result: MarkdownFiles = {};
  for (const file of files) {
    if (!/\.(?:md|markdown)$/i.test(file.name)) continue;
    const path = file.webkitRelativePath ? file.webkitRelativePath.split("/").slice(1).join("/") : file.name;
    if (!isMarkdownPath(path)) throw new Error("无法导入文件路径 " + path + "。");
    if (Object.hasOwn(result, path)) throw new Error("所选文件有两个相同的路径 " + path + "。");
    result[path] = await sourceFileText(file);
  }
  if (!Object.keys(result).length) throw new Error("所选位置没有可导入的 Markdown。");
  return result;
}

export function downloadNote(path: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = path.split("/").at(-1) ?? "学习笔记.md";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

