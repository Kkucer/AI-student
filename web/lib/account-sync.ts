"use client";

import { useEffect, useSyncExternalStore } from "react";
import { isWorkspaceParts, workbenchKey, workspaceKeys, type Account, type Parts, type RemoteWorkspace, type WriteResult } from "./account-types";
import { equal, mergeGuestWorkspace, mergeWorkspace } from "./workspace-merge";
import { affectsPart, readParts, restoreParts, switchWorkspace, workspaceChanged } from "./workspace-storage";

type Write = { requestId: string; baseRevision: number; parts: Parts; importHash?: string; localBeforeImport?: Parts };
type Metadata = { base: RemoteWorkspace; pending?: Write };
type Conflict = { remote: RemoteWorkspace; paths: string[] };
type Status = "loading" | "guest" | "ready" | "saving" | "offline" | "expired" | "conflict";
type View = { account: Account | null; enabled: boolean; status: Status; message: string; conflicts: string[] };
const noCloud = { revision: 0, parts: {} };
const accountTimeoutMs = 15_000;
const initial: View = { account: null, enabled: false, status: "loading", message: "", conflicts: [] };
const listeners = new Set<() => void>();
const signal = "feynman-account-session";
let view = initial;
let meta: Metadata = { base: noCloud };
let conflict: Conflict | null = null;
let generation = 0;
let activeSync: Promise<void> | null = null;
let activeSession: Promise<void> | null = null;
let changingSession = false;
let signedOutHere = false;
let syncTimer: ReturnType<typeof setTimeout> | undefined;

function publish(change: Partial<View>) {
  view = { ...view, ...change };
  for (const listener of listeners) listener();
}

function metadataKey(owner: string) { return "feynman-account-sync:" + owner; }

function saveMetadata(owner: string, next: Metadata) {
  // A pending request belongs to this tab. Another tab can open or save while
  // this request is waiting for its acknowledgement.
  sessionStorage.setItem(metadataKey(owner), JSON.stringify(next));
  try { localStorage.setItem(metadataKey(owner), JSON.stringify({ base: next.base })); }
  catch { /* The current tab already has a recovery copy. */ }
  meta = next;
}

function getMetadata(owner: string) {
  try {
    const raw = sessionStorage.getItem(metadataKey(owner)) ?? localStorage.getItem(metadataKey(owner));
    if (raw) return JSON.parse(raw) as Metadata;
  } catch { /* Start reconciliation from revision zero. */ }
  return { base: noCloud };
}

function setAccount(account: Account | null) {
  if (view.account?.id === account?.id) return;
  generation++;
  clearTimeout(syncTimer);
  conflict = null;
  activeSync = null;
  meta = account ? getMetadata(account.id) : { base: noCloud };
  switchWorkspace(account?.id ?? null);
  publish({ account, conflicts: [] });
}

async function requestAccount<T>(url: string, options?: RequestInit, allowConflict = false): Promise<T> {
  const signal = AbortSignal.timeout(accountTimeoutMs);
  try {
    const response = await fetch(url, { ...options, cache: "no-store", signal });
    const value = await response.json().catch(() => null);
    if (!response.ok && !(allowConflict && response.status === 409)) {
      throw Object.assign(new Error(value?.message ?? "账户请求失败，可以重试。"), { status: response.status });
    }
    if (!value || typeof value !== "object") throw new Error("账户服务返回的内容暂时无法读取，可以重试。");
    return value as T;
  } catch (error) {
    if (signal.aborted) throw new Error("账户请求超时，本机记录已保留，可以重试。");
    if (error instanceof TypeError) throw new Error("暂时无法连接账户服务，本机记录已保留。");
    throw error;
  }
}

function workspaceRequest<T>(owner: string, write?: Write) {
  return requestAccount<T>("/api/account/workspace?owner=" + encodeURIComponent(owner), write ? {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: write.requestId, baseRevision: write.baseRevision, parts: write.parts, importHash: write.importHash }),
  } : undefined, !!write);
}

type SessionResponse = { enabled: boolean; account: Account | null; message?: string };

async function requestSession(options?: RequestInit) {
  const session = await requestAccount<SessionResponse>("/api/account/session", options);
  if (typeof session.enabled !== "boolean" || (session.account !== null &&
      (typeof session.account?.id !== "string" || typeof session.account?.email !== "string"))) {
    throw new Error("无法确认当前登录状态，本机记录已保留。");
  }
  return session;
}

export function checkAccount() {
  if (changingSession) return Promise.resolve();
  if (activeSession) return activeSession;
  const epoch = generation;
  const request = requestSession().then(result => {
    if (epoch !== generation) return;
    if (!result.account && view.account && !signedOutHere) {
      publish({ status: "expired", message: "登录已失效。本机改动保留在原账户，请重新登录以继续。", enabled: result.enabled });
      return;
    }
    signedOutHere = false;
    setAccount(result.account);
    publish({
      enabled: result.enabled,
      status: result.account ? view.status === "expired" ? "saving" : view.status : "guest",
      message: result.account ? view.message : "",
    });
    if (result.account) void syncWorkspace();
  }).catch(error => {
    if (epoch === generation && view.status !== "conflict") publish({ status: "offline", message: error instanceof Error ? error.message : "暂时无法连接账户服务。" });
  }).finally(() => {
    if (activeSession === request) activeSession = null;
  });
  activeSession = request;
  return request;
}

export async function accountAction(action: "login" | "register" | "logout", email?: string, password?: string) {
  if (changingSession) return;
  changingSession = true;
  const epoch = ++generation;
  try {
    // Wait for a request already sent by this tab before changing its cookie session.
    clearTimeout(syncTimer);
    await Promise.all([activeSync, activeSession]);
    activeSync = null;
    const result = await requestSession({
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, email, password }),
    });
    if (epoch !== generation) return result;
    setAccount(result.account);
    try { localStorage.setItem(signal, action + ":" + Date.now()); } catch { /* The current tab already switched. */ }
    publish({
      enabled: result.enabled,
      status: !result.account ? "guest" : conflict ? "conflict" : "saving",
      message: conflict ? "本机和云端修改了同一项。请选择要采用的版本。" : result.message ?? "",
      conflicts: conflict?.paths ?? [],
    });
    return result;
  } finally {
    changingSession = false;
    if (view.account) void syncWorkspace();
  }
}

function planRemote(owner: string, remote: RemoteWorkspace, base: RemoteWorkspace) {
  if (!isWorkspaceParts(remote.parts)) throw new Error("云端数据格式不兼容，本机记录已保留。");
  const local = readParts(owner);
  const result = mergeWorkspace(base.parts, local, remote.parts);
  if (result.conflicts.length) {
    conflict = { remote, paths: result.conflicts };
    saveMetadata(owner, { base });
    publish({ status: "conflict", message: "本机和云端修改了同一项。请选择要采用的版本。", conflicts: conflict.paths });
    return false;
  }
  if (!equal(local, result.parts)) restoreParts(owner, result.parts);
  saveMetadata(owner, { base: remote });
  return true;
}

async function synchronize(owner: string, epoch: number) {
  const stillCurrent = () => generation === epoch && view.account?.id === owner;
  const previous = meta;
  if (!meta.pending) {
    const remote = await workspaceRequest<RemoteWorkspace>(owner);
    if (!stillCurrent()) return;
    if (remote.revision !== previous.base.revision && !planRemote(owner, remote, previous.base)) return;
  }
  const local = readParts(owner);
  const write = meta.pending ?? (equal(local, meta.base.parts) ? undefined : {
    requestId: crypto.randomUUID(), baseRevision: meta.base.revision, parts: local,
  });
  if (!write) {
    publish({ status: "ready", message: "云端已同步。" });
    return;
  }
  if (!meta.pending) saveMetadata(owner, { ...meta, pending: write });
  publish({ status: "saving", message: "正在同步…" });
  const result = await workspaceRequest<WriteResult>(owner, write);
  if (!stillCurrent()) return;
  if (result.kind === "saved" || result.kind === "replay") {
    const written = { revision: result.writtenRevision ?? result.revision, parts: write.parts };
    if (write.localBeforeImport && !planRemote(owner, written, { revision: write.baseRevision, parts: write.localBeforeImport })) return;
    if (result.revision !== written.revision) {
      if (!planRemote(owner, result, written)) return;
    } else {
      saveMetadata(owner, { base: written });
    }
  } else {
    if (!planRemote(owner, result, meta.base)) return;
  }
  if (write.importHash && result.kind !== "conflict") {
    localStorage.setItem("feynman-guest-import:" + owner + ":" + write.importHash, "true");
  }
  const message = result.kind === "duplicate-import" ? "此前已导入这份游客记录。" :
    write.importHash && result.kind === "conflict" ? "云端记录刚刚更新，请重试导入。" :
    write.importHash ? "游客记录已导入。" : "云端已同步。";
  publish({ status: "ready", message });
  if (!equal(readParts(owner), meta.base.parts)) scheduleSync();
}

export function syncWorkspace() {
  if (activeSync) return activeSync;
  const owner = view.account?.id;
  if (!owner || conflict || changingSession || view.status === "expired") return Promise.resolve();
  const epoch = generation;
  const promise = synchronize(owner, epoch).catch(error => {
    if (epoch !== generation) return;
    const expired = error.status === 401 || error.status === 403;
    publish({ status: expired ? "expired" : "offline", message: expired ? "登录已失效或浏览器已切换账户。此账户的改动保存在本机。" : error.message || "同步暂时失败，修改已保存在本机。" });
  }).finally(() => {
    if (activeSync === promise) activeSync = null;
  });
  activeSync = promise;
  return promise;
}

export async function syncedWorkbenchRevision(owner: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await syncWorkspace();
    if (view.account?.id !== owner || view.status !== "ready") break;
    if (!meta.pending && readParts(owner)[workbenchKey] === meta.base.parts[workbenchKey]) return meta.base.revision;
  }
  throw new Error("云端讲解版本尚未同步。请在设置中检查账户同步，再重新交卷。");
}

function scheduleSync() {
  clearTimeout(syncTimer);
  if (view.account && !conflict && view.status !== "expired") syncTimer = setTimeout(() => { void syncWorkspace(); }, 550);
}

export async function importGuestWorkspace() {
  const owner = view.account?.id;
  if (!owner || conflict || view.status !== "ready") return;
  if (activeSync) await activeSync;
  if (view.account?.id !== owner || view.status !== "ready" || meta.pending || conflict) return;
  const guest = readParts(null);
  if (!Object.keys(guest).length) {
    publish({ message: "本浏览器没有游客记录可导入。" });
    return;
  }
  const epoch = generation;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(guest))));
  if (epoch !== generation || view.account?.id !== owner) return;
  const importHash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const stamp = "feynman-guest-import:" + owner + ":" + importHash;
  if (localStorage.getItem(stamp)) {
    publish({ message: "此前已导入这份游客记录。" });
    return;
  }
  if (activeSync) await activeSync;
  if (epoch !== generation || meta.pending || conflict) return;
  const localBeforeImport = readParts(owner);
  const parts = mergeGuestWorkspace(localBeforeImport, guest);
  const write = { requestId: crypto.randomUUID(), baseRevision: meta.base.revision, parts, importHash, localBeforeImport };
  saveMetadata(owner, { ...meta, pending: write });
  await syncWorkspace();
}

export function resolveWorkspace(preference: "local" | "remote") {
  const owner = view.account?.id;
  if (!owner || !conflict) return;
  const local = readParts(owner);
  const { remote } = conflict;
  const result = mergeWorkspace(meta.base.parts, local, remote.parts, preference);
  const backup = preference === "remote" ? local : remote.parts;
  localStorage.setItem("feynman-account-backup:" + owner, JSON.stringify(backup));
  restoreParts(owner, result.parts);
  saveMetadata(owner, { base: remote });
  conflict = null;
  publish({ conflicts: [], status: "ready", message: "已处理冲突，正在同步。" });
  void syncWorkspace();
}

export function workspaceBackup() {
  const owner = view.account?.id;
  if (!owner) return null;
  return localStorage.getItem("feynman-account-backup:" + owner);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useAccount() {
  return useSyncExternalStore(subscribe, () => view, () => initial);
}

export function useAccountSync() {
  const account = useAccount();
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") void checkAccount();
    };
    const storage = (event: StorageEvent) => {
      if (event.key === signal) {
        signedOutHere = event.newValue?.startsWith("logout:") ?? false;
        void checkAccount();
      } else if (view.account && workspaceKeys.some(key => affectsPart(event, key))) {
        scheduleSync();
      }
    };
    const online = () => { void checkAccount(); };
    void checkAccount();
    window.addEventListener(workspaceChanged, scheduleSync);
    window.addEventListener("storage", storage);
    window.addEventListener("focus", check);
    window.addEventListener("online", online);
    const timer = setInterval(check, 18_000);
    return () => {
      window.removeEventListener(workspaceChanged, scheduleSync);
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", online);
      clearInterval(timer);
      clearTimeout(syncTimer);
    };
  }, []);
  return account;
}
