"use client";

import { useSyncExternalStore } from "react";

export type Appearance = { accent: string; blur: number; veil: number; opacity: number };

export const defaultAppearance: Appearance = { accent: "default", blur: 12, veil: 0.35, opacity: 0.7 };

export const accentPresets = [
  { id: "default", label: "默认蓝", color: "#395d9b" },
  { id: "teal", label: "湖青", color: "#1f7a8c" },
  { id: "green", label: "松绿", color: "#2f7d5b" },
  { id: "orange", label: "琥珀", color: "#b9651a" },
  { id: "rose", label: "玫红", color: "#b43e63" },
  { id: "purple", label: "藤紫", color: "#6b4fa3" },
  { id: "slate", label: "石墨", color: "#475569" },
] as const;

export const backgroundKey = "feynman-appearance-background";
const changed = "feynman-appearance-background-change";
const hexPattern = /^#[0-9a-f]{6}$/i;

export function accentColor(accent: string) {
  if (hexPattern.test(accent)) return accent;
  return accentPresets.find(item => item.id === accent)?.color ?? accentPresets[0].color;
}

export function normalizeAppearance(value: Partial<Appearance> | undefined): Appearance {
  const clamp = (input: unknown, min: number, max: number, fallback: number) =>
    typeof input === "number" && Number.isFinite(input) ? Math.min(max, Math.max(min, input)) : fallback;
  const accent = typeof value?.accent === "string" && (hexPattern.test(value.accent) || accentPresets.some(item => item.id === value.accent))
    ? value.accent : defaultAppearance.accent;
  return {
    accent, blur: clamp(value?.blur, 0, 30, defaultAppearance.blur), veil: clamp(value?.veil, 0, 0.9, defaultAppearance.veil),
    opacity: clamp(value?.opacity, 0.3, 0.95, defaultAppearance.opacity),
  };
}

function hexToHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return [0, 0, lightness * 100];
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  const hue = max === r ? (g - b) / delta + (g < b ? 6 : 0) : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [hue * 60, saturation * 100, lightness * 100];
}

const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}%)`;

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const accentVariables = ["--primary", "--primary-hover", "--on-primary", "--selected"] as const;

/** 把外观设置写入根元素的 CSS 变量。背景图本身由 Shell 渲染。 */
export function applyAppearance(theme: "light" | "dark", appearance: Appearance, hasBackground: boolean) {
  const root = document.documentElement;
  const style = root.style;
  if (appearance.accent === "default") for (const name of accentVariables) style.removeProperty(name);
  else {
    const color = accentColor(appearance.accent);
    const [h, s, l] = hexToHsl(color);
    if (theme === "dark") {
      style.setProperty("--primary", hsl(h, Math.min(s, 85), 76));
      style.setProperty("--primary-hover", hsl(h, Math.min(s, 85), 84));
      style.setProperty("--on-primary", "#132747");
      style.setProperty("--selected", hsl(h, Math.min(s, 45), 25));
    } else {
      const dark = luminance(color) < 0.4;
      style.setProperty("--primary", color);
      style.setProperty("--primary-hover", hsl(h, s, Math.max(12, l - 7)));
      style.setProperty("--on-primary", dark ? "#ffffff" : "#132747");
      style.setProperty("--selected", hsl(h, Math.min(s, 60), 94));
    }
  }
  style.setProperty("--bg-blur", appearance.blur + "px");
  style.setProperty("--bg-veil", String(appearance.veil));
  style.setProperty("--glass-alpha", String(appearance.opacity));
  root.dataset.bg = hasBackground ? "on" : "off";
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}

function snapshot() {
  try { return localStorage.getItem(backgroundKey); } catch { return null; }
}

/** 背景图只保存在这台设备上，不随账户同步。 */
export function useBackground() {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

export function saveBackground(dataUrl: string | null) {
  if (dataUrl) localStorage.setItem(backgroundKey, dataUrl);
  else localStorage.removeItem(backgroundKey);
  window.dispatchEvent(new Event(changed));
}

/** 压缩成最长边 1920 的 JPEG，避免占满浏览器存储。 */
export async function fileToBackground(file: File) {
  if (!file.type.startsWith("image/") || file.size > 25 * 1024 * 1024) throw new Error("请选择 25 MB 以内的图片文件。");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("无法读取这张图片。"); });
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let quality = 0.82;
  let result = canvas.toDataURL("image/jpeg", quality);
  while (result.length > 3_000_000 && quality > 0.4) {
    quality -= 0.14;
    result = canvas.toDataURL("image/jpeg", quality);
  }
  return result;
}
