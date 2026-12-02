"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { materialAtlasKey } from "@/lib/material-graph";
import {
  diagnosticRows, diagnosticSample, materialDiagnosticContext, materialDiagnosticTarget, type DiagnosticLine, type MaterialDiagnosticContext,
  type MaterialDiagnosticTarget,
} from "@/lib/material-diagnosis";
import { locationLabel, type PublishedMaterial } from "@/lib/material-types";
import { modelProviders, type ModelProvider } from "@/lib/tutor-provider";

export type ComparisonInput = { context: MaterialDiagnosticContext; lines: DiagnosticLine[]; target: MaterialDiagnosticTarget };

export function MaterialDiagnosisControls({ text, materials, previous, provider, model, busy, onCompare, onSelection }: {
  text: string; materials: PublishedMaterial[]; previous?: MaterialDiagnosticTarget; provider: ModelProvider;
  model: boolean; busy: boolean; onCompare: (comparison: ComparisonInput) => void;
  onSelection?: (target?: MaterialDiagnosticTarget) => void;
}) {
  const previousKey = previous ? materialAtlasKey(previous.materialId, previous.pointId) : "";
  const [localSelection, setLocalSelection] = useState(previousKey);
  const [localStart, setLocalStart] = useState(previous?.start ?? 1);
  const selection = onSelection ? previousKey : localSelection;
  const start = onSelection && previous ? previous.start : localStart;
  const rows = useMemo(() => diagnosticRows(text), [text]);
  const boundedStart = Math.max(1, Math.min(rows.length, start));
  const lines = diagnosticSample(rows, boundedStart);
  const choices = useMemo(() => materials.map(material => ({
    material,
    points: material.points.map(point => ({ point, context: materialDiagnosticContext(material, point) }))
      .filter(item => item.context.sources.length),
  })).filter(entry => entry.points.length), [materials]);
  const entries = choices.flatMap(({ material, points }) => points.map(({ point, context }) =>
    ({ key: materialAtlasKey(material.id, point.id), material, point, context })));
  const selected = entries.find(entry => entry.key === selection);
  const chosen = selected ? { context: selected.context, lines, target: materialDiagnosticTarget(selected.material, selected.point, boundedStart) } : undefined;

  function choosePoint(key: string) {
    if (!onSelection) { setLocalSelection(key); return; }
    const entry = entries.find(item => item.key === key);
    setLocalStart(boundedStart);
    onSelection(entry ? materialDiagnosticTarget(entry.material, entry.point, boundedStart) : undefined);
  }

  function chooseStart(value: number) {
    if (onSelection && selected) {
      onSelection(materialDiagnosticTarget(selected.material, selected.point, Math.max(1, Math.min(rows.length, value))));
    } else setLocalStart(value);
  }

  return <details className="diagnostic-compare">
    <summary>AI 对照已发布讲义</summary>
    {!model ? <p><Link className="text-button" href="/settings">在设置中启用联网评估</Link></p> : !choices.length ?
      <p><Link className="text-button" href="/courses/import">先导入有可读摘录的讲义</Link></p> : <>
        <div className="diagnostic-compare-fields">
          <label className="tool-field">讲义知识点<select value={selected ? selection : ""} disabled={busy} onChange={event => choosePoint(event.target.value)}>
            <option value="">请选择</option>
            {choices.map(({ material, points }) => <optgroup label={material.title} key={material.id}>{points.map(({ point }) =>
              <option key={point.id} value={materialAtlasKey(material.id, point.id)}>{point.title}</option>)}</optgroup>)}
          </select></label>
          <label className="tool-field">从作业第几行开始<input type="number" min={1} max={rows.length} step={1} disabled={busy}
            value={boundedStart} onChange={event => chooseStart(Math.trunc(Number(event.target.value)) || 1)} /></label>
        </div>
        {previous && chosen && previous.edition !== chosen.target.edition &&
          <p className="tool-hint">讲义已更新。预览显示当前发布版的摘录。</p>}
        {selected && chosen && lines.length > 0 && <details className="diagnostic-compare-preview">
          <summary>查看将发送给 {modelProviders[provider].label} 的摘录</summary>
          <h3>作业原文</h3>
          <pre>{lines.map(({ line, text }) => line + "  " + text).join("\n")}</pre>
          <h3>讲义公开摘录</h3>
          {chosen.context.sources.map(source => {
            const block = selected.material.blocks.find(item => item.id === source.id);
            return <div key={source.id}>{block && <p>{locationLabel(block.location)}</p>}<pre>{source.text}</pre></div>;
          })}
        </details>}
        <p className="tool-hint">只比对一个讲义知识点和预览中的作业行。确认卡点后会标到知识地图。</p>
        <button className="secondary-button" type="button" disabled={!chosen || !lines.length || busy}
          onClick={() => { if (chosen) onCompare(chosen); }}>{busy ? "正在诊断…" : "开始讲义对照"}</button>
      </>}
  </details>;
}
