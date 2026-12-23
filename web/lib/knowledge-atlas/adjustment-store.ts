"use client";

import { useMemo, useSyncExternalStore } from "react";
import { readAdjustments, type AtlasAdjustments } from "./adjustments";

const key = "whyboard:atlas-adjustments:v1";
const change = "whyboard-atlas-adjusted";

function raw() {
  try { return window.localStorage.getItem(key); }
  catch { return null; }
}

function subscribe(listener: () => void) {
  const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) listener(); };
  window.addEventListener("storage", storage);
  window.addEventListener(change, listener);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(change, listener);
  };
}

export const atlasAdjustments = () => readAdjustments(raw());

export function useAtlasAdjustments() {
  const value = useSyncExternalStore(subscribe, raw, () => null);
  const settings = useMemo(() => readAdjustments(value), [value]);
  function save(next: AtlasAdjustments) {
    if (raw() !== value) throw new Error("图谱已在其他页面更新，请重新检查后再保存。");
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      throw new Error("当前浏览器无法保存图谱修改，请检查本机存储空间。");
    }
    window.dispatchEvent(new Event(change));
  }
  return {settings, save};
}
