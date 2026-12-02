"use client";

import { workspaceKeys, type Parts } from "./account-types";

export const workspaceChanged = "feynman-workspace-changed";
export const workspaceScopeChanged = "feynman-workspace-scope";
let owner: string | null = null;

function prefix(id: string | null) {
  return id ? "feynman-account:" + id + ":" : "";
}

export function workspaceOwner() {
  return owner;
}

export function affectsPart(event: StorageEvent, key: string) {
  return event.key === null || event.key === prefix(owner) + key;
}

export function switchWorkspace(id: string | null) {
  if (owner === id) return;
  owner = id;
  window.dispatchEvent(new Event(workspaceScopeChanged));
}

export function readPart(key: string) {
  return localStorage.getItem(prefix(owner) + key);
}

export function writePart(key: string, raw: string) {
  localStorage.setItem(prefix(owner) + key, raw);
  window.dispatchEvent(new Event(workspaceChanged));
}

export function readParts(id: string | null): Parts {
  return Object.fromEntries(workspaceKeys.flatMap(key => {
    const raw = localStorage.getItem(prefix(id) + key);
    return raw === null ? [] : [[key, raw]];
  }));
}

export function restoreParts(id: string, parts: Parts) {
  const base = prefix(id);
  const changes = workspaceKeys.flatMap(key => {
    const oldValue = localStorage.getItem(base + key);
    const newValue = parts[key] ?? null;
    return newValue === oldValue ? [] : [{ key: base + key, oldValue, newValue }];
  });
  if (!changes.length) return;
  const written: typeof changes = [];
  try {
    for (const change of changes) {
      if (change.newValue === null) localStorage.removeItem(change.key);
      else localStorage.setItem(change.key, change.newValue);
      written.push(change);
    }
  } catch (error) {
    for (const change of written) localStorage.removeItem(change.key);
    for (const change of written) {
      if (change.oldValue !== null) localStorage.setItem(change.key, change.oldValue);
    }
    throw error;
  }
  if (id === owner) window.dispatchEvent(new Event(workspaceScopeChanged));
}
