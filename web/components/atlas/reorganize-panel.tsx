"use client";

import { InlineMath } from "@/components/inline-math";
import { atlasAdjustments } from "@/lib/knowledge-atlas/adjustment-store";
import { removedMatcher } from "@/lib/knowledge-atlas/adjustments";
import Link from "next/link";
import { ListRestart, LoaderCircle, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useConnection } from "@/components/why/connection";
import { atlasContext, applyAtlasReorganization, undoAtlasReorganization, useAtlasReorganizationCount } from "@/lib/learning-agent/memory";
import { atlasReorganizeBatch, atlasTitleKey, compatibleAtlasEdits, readAtlasEdit, type AtlasEdit } from "@/lib/knowledge-atlas/reorganize";
import { topicDetailLabels } from "@/lib/knowledge-atlas/topic-details";
import type { AtlasCandidate } from "@/lib/knowledge-atlas/placement";

const signature = (nodes: AtlasCandidate[]) => JSON.stringify(nodes.map(node => [node.id, node.title, node.subject, node.summary]).sort());

export function AtlasReorganizePanel({ count, onApply, open, onToggle }: {
  count: number; onApply: () => void; open: boolean; onToggle: () => void;
}) {
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ snapshot: string; edits: AtlasEdit[]; titles: Map<string, string> }>();
  const [selected, setSelected] = useState<number[]>([]);
  const request = useRef<AbortController | null>(null);
  const { connection } = useConnection();
  const historyCount = useAtlasReorganizationCount();

  useEffect(() => () => request.current?.abort(), []);

  async function analyze() {
    if (request.current) return;
    const nodes = atlasContext();
    const isRemoved = removedMatcher(atlasAdjustments());
    if (!nodes.length) return;
    setError(""); setMessage(""); setPreview(undefined); setSelected([]);
    const controller = new AbortController();
    request.current = controller;
    const groups: AtlasCandidate[][] = [];
    for (let offset = 0; offset < nodes.length; offset += atlasReorganizeBatch) groups.push(nodes.slice(offset, offset + atlasReorganizeBatch));
    const total = groups.length * (groups.length + 1) / 2;
    const proposals = new Map<string, AtlasEdit>();
    const titles = new Map(nodes.map(node => [node.id, node.title]));
    const byName = new Map(nodes.map(node => [atlasTitleKey(node.title, node.subject), node]));
    try {
      let batch = 0;
      for (let left = 0; left < groups.length; left++) for (let right = left; right < groups.length; right++) {
        setProgress(`正在分析图谱（${++batch} / ${total}）…`);
        const candidates = left === right ? groups[left] : [...groups[left], ...groups[right]];
        const response = await fetch("/api/atlas/import", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reorganize", candidates }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(70_000)]),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.edits)) throw new Error(data?.message || "模型未返回整理方案，请重试。");
        for (const value of data.edits) {
          const edit = readAtlasEdit(value);
          if (!edit || !titles.has(edit.from)) continue;
          edit.fromTitle = titles.get(edit.from);
          const existing = byName.get(atlasTitleKey(edit.title, edit.subject));
          if (!existing && !edit.to && isRemoved({id:"", title:edit.title, subject:edit.subject})) continue;
          if (!edit.to && existing) edit.to = existing.id;
          if (edit.from === edit.to || (edit.to && !titles.has(edit.to))) continue;
          const id = JSON.stringify([edit.from, edit.to || atlasTitleKey(edit.title, edit.subject), edit.kind]);
          if (!proposals.has(id)) proposals.set(id, edit);
        }
      }
      const edits = [...proposals.values()];
      const suggested: number[] = [];
      edits.forEach((edit, index) => {
        if (compatibleAtlasEdits([...suggested.map(i => edits[i]), edit])) suggested.push(index);
      });
      setPreview(edits.length ? { snapshot: signature(nodes), edits, titles } : undefined);
      setSelected(suggested);
      if (!edits.length) setMessage("没有找到需要合并或归入详情的知识点。");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "图谱整理分析中断，请重试。");
    } finally {
      if (request.current === controller) { request.current = null; setProgress(""); }
    }
  }

  const edits = preview ? selected.map(index => preview.edits[index]) : [];
  const compatible = compatibleAtlasEdits(edits);
  function apply() {
    if (!preview || !edits.length || !compatible) return;
    if (signature(atlasContext()) !== preview.snapshot) {
      setError("图谱已更新，请重新分析后再应用。");
      return;
    }
    const created = new Map<string, string>();
    const resolved = edits.map(edit => {
      if (edit.to) return edit;
      const name = atlasTitleKey(edit.title, edit.subject);
      let to = created.get(name);
      if (!to) { to = "atlas-" + crypto.randomUUID(); created.set(name, to); }
      return { ...edit, to };
    });
    try {
      applyAtlasReorganization(resolved);
      setPreview(undefined); setSelected([]); setError("");
      setMessage(`已整理 ${resolved.length} 个知识点。`);
      onApply();
    } catch { setError("当前浏览器无法保存整理结果。"); }
  }

  function undo() {
    try {
      undoAtlasReorganization();
      setPreview(undefined); setSelected([]); setError("");
      setMessage("已撤销上一次整理。");
      onApply();
    } catch { setError("当前浏览器无法撤销整理。"); }
  }

  return <div className="ka-reorganize">
    <button type="button" className="wb-button" aria-expanded={open} onClick={onToggle}>
      <ListRestart size={16} aria-hidden="true"/>重新整理
    </button>
    {open && <section className="ka-import-panel" aria-label="重新整理知识图谱">
      <p>模型会根据知识点名称和简介提出合并、归入详情的建议。应用后可撤销。</p>
      <div className="ka-import-choices">
        <button type="button" disabled={!count || !connection?.configured || !!progress} onClick={analyze}>分析现有图谱</button>
        {progress && <button type="button" onClick={() => request.current?.abort()}>停止分析</button>}
        {historyCount > 0 && <button type="button" disabled={!!progress} onClick={undo}><Undo2 size={14} aria-hidden="true"/>撤销上次整理</button>}
      </div>
      {count > 0 && connection && !connection.configured && <p><Link href="/settings">连接模型</Link>后可分析图谱。</p>}
      {progress && <div className="ka-import-status" role="status"><LoaderCircle size={15} className="wb-spin" aria-hidden="true"/>{progress}</div>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {preview && <div className="ka-reorganize-preview">
        <ul aria-label="整理建议">{preview.edits.map((edit, index) => <li key={index}>
          <label><input type="checkbox" checked={selected.includes(index)} onChange={event =>
            setSelected(event.target.checked ? [...selected, index] : selected.filter(item => item !== index))}/>
            <span><strong><InlineMath text={preview.titles.get(edit.from) ?? edit.from}/> → <InlineMath text={edit.title}/></strong>
              <small>{edit.kind === "merge" ? "合并同义知识点" : "归入" + topicDetailLabels[edit.kind]} · <InlineMath text={edit.reason}/></small></span>
          </label></li>)}</ul>
        {!compatible && <p role="alert">选中的建议互有冲突，请为每个知识点保留一种处理方式。</p>}
        <div className="ka-import-choices"><button type="button" disabled={!selected.length || !compatible} onClick={apply}>应用选中的整理</button></div>
      </div>}
    </section>}
  </div>;
}
