"use client";

import { ImagePlus, Moon, Sun, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { accentColor, accentPresets, defaultAppearance, fileToBackground, normalizeAppearance, saveBackground, useBackground, type Appearance } from "@/lib/appearance";
import { updateStudy, useStudy } from "@/lib/study";

export function ThemeSettings() {
  const { data } = useStudy();
  const background = useBackground();
  const file = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const appearance = normalizeAppearance(data.appearance);
  const change = (patch: Partial<Appearance>) => updateStudy(study => ({ ...study, appearance: normalizeAppearance({ ...study.appearance, ...patch }) }));
  const custom = !accentPresets.some(item => item.id === appearance.accent);

  async function choose(selected: File | undefined) {
    if (!selected) return;
    try {
      saveBackground(await fileToBackground(selected));
      setMessage("背景已更换。图片只保存在这台设备上。");
    } catch (error) {
      setMessage(error instanceof DOMException && error.name === "QuotaExceededError" ? "浏览器存储空间不足，请换一张较小的图片。"
        : error instanceof Error ? error.message : "无法设置这张图片。");
    } finally {
      if (file.current) file.current.value = "";
    }
  }

  return <section className="settings-card" aria-labelledby="appearance-heading">
    <h2 id="appearance-heading">外观</h2>
    <p>为课程、讲解和图谱选择主题、主色和背景。</p>
    <div className="settings-options" role="group" aria-label="主题">
      <button type="button" className="secondary-button" aria-pressed={data.theme === "light"} onClick={() => updateStudy((study) => ({ ...study, theme: "light" }))}><Sun size={17} aria-hidden="true" />浅色</button>
      <button type="button" className="secondary-button" aria-pressed={data.theme === "dark"} onClick={() => updateStudy((study) => ({ ...study, theme: "dark" }))}><Moon size={17} aria-hidden="true" />深色</button>
    </div>

    <div className="appearance-group" role="group" aria-label="主色">
      <h3>主色</h3>
      <div className="accent-swatches">
        {accentPresets.map(item => <button key={item.id} type="button" className="accent-swatch" style={{ background: item.color }}
          aria-label={item.label} title={item.label} aria-pressed={appearance.accent === item.id} onClick={() => change({ accent: item.id })} />)}
        <label className={"accent-custom" + (custom ? " is-active" : "")} title="自定义颜色">
          <input type="color" value={accentColor(appearance.accent)} aria-label="自定义主色" onChange={event => change({ accent: event.target.value })} />
          <span>自定义</span>
        </label>
      </div>
    </div>

    <div className="appearance-group">
      <h3>背景图片</h3>
      <div className="settings-options">
        <input ref={file} type="file" accept="image/*" hidden onChange={event => void choose(event.target.files?.[0])} />
        <button type="button" className="secondary-button" onClick={() => file.current?.click()}><ImagePlus size={16} aria-hidden="true" />{background ? "更换背景" : "导入背景"}</button>
        {background && <button type="button" className="secondary-button" onClick={() => { saveBackground(null); setMessage("已移除背景。"); }}><Trash2 size={16} aria-hidden="true" />移除</button>}
      </div>
      {background && <div className="background-preview" style={{ backgroundImage: `url("${background}")` }} role="img" aria-label="当前背景预览" />}
      {message && <p role="status" className="appearance-note">{message}</p>}
      <div className="appearance-sliders" aria-disabled={!background}>
        <label>背景虚化 <output>{Math.round(appearance.blur)} px</output>
          <input type="range" min={0} max={30} step={1} value={appearance.blur} disabled={!background} onChange={event => change({ blur: Number(event.target.value) })} /></label>
        <label>背景遮罩 <output>{Math.round(appearance.veil * 100)}%</output>
          <input type="range" min={0} max={90} step={5} value={Math.round(appearance.veil * 100)} disabled={!background} onChange={event => change({ veil: Number(event.target.value) / 100 })} /></label>
        <label>组件不透明度 <output>{Math.round(appearance.opacity * 100)}%</output>
          <input type="range" min={30} max={95} step={5} value={Math.round(appearance.opacity * 100)} disabled={!background} onChange={event => change({ opacity: Number(event.target.value) / 100 })} /></label>
      </div>
      <button type="button" className="text-button" onClick={() => change({ ...defaultAppearance })}>恢复默认外观</button>
    </div>
  </section>;
}
