"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MathPreview } from "@/components/math";
import { integrateMaterialOutline, outlineSourceLimit, outlineSources, validatedMaterialOutline, type MaterialOutline } from "@/lib/material-outline";
import { locationLabel, materialExcerpt, type MaterialJob } from "@/lib/material-types";
import { useStudy } from "@/lib/study";
import { modelProviders } from "@/lib/tutor-provider";
import { workspaceOwner } from "@/lib/workspace-storage";

export function MaterialOutlineEditor({ job, activeSource, onAdopt, onSource }: {
  job: MaterialJob; activeSource: string; onAdopt: (next: MaterialJob, pointId?: string) => void; onSource: (id: string) => void;
}) {
  const { data } = useStudy();
  const provider = data.tutorProvider ?? "openai";
  const enabled = data.tutorMode === "model";
  const readable = job.blocks.filter(block => materialExcerpt(block).trim());
  const [choices, setChoices] = useState<string[]>();
  const ids = choices ?? [readable.find(block => block.id === activeSource)?.id ?? readable[0]?.id ?? ""];
  const sources = outlineSources(job.blocks, ids, job.format === "image" ? job.points : undefined);
  const snapshot = JSON.stringify([provider, sources]);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedLinks, setSelectedLinks] = useState<number[]>([]);
  const [result, setResult] = useState<{ owner: string | null; snapshot: string; outline: MaterialOutline }>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  const outline = result?.snapshot === snapshot ? result.outline : undefined;

  function showEvidence(id: string) {
    setChoices(ids);
    onSource(id);
  }

  async function suggest() {
    if (!enabled || !sources.length || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const owner = workspaceOwner();
    const requestId = crypto.randomUUID();
    setChoices(ids);
    setPending(true);
    setProblem("");
    setNotice("");
    setResult(undefined);
    try {
      const reply = await fetch("/api/material/outline", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sources, provider, expectedOwner: owner, requestId }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(26000)]),
      });
      const value = await reply.json().catch(() => null);
      if (!reply.ok || value?.requestId !== requestId || !Array.isArray(value?.reply?.points)) {
        throw new Error(value?.message || "AI 提炼未完成，可以重试。");
      }
      if (!controller.signal.aborted && workspaceOwner() === owner) {
        const next = validatedMaterialOutline(sources, value.reply);
        setResult({ snapshot, owner, outline: next });
        setSelected(next.points.map(point => point.id));
        setSelectedLinks([]);
      }
    } catch (error) {
      if (!controller.signal.aborted && workspaceOwner() === owner) {
        setProblem(error instanceof Error && error.name !== "TimeoutError" ? error.message : "AI 提炼超时，可以重试。");
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function apply() {
    if (!result || !outline || !enabled || workspaceOwner() !== result.owner) return;
    const next = integrateMaterialOutline(job, {
      points: outline.points, links: outline.links.filter((_, index) => selectedLinks.includes(index)),
    }, selected);
    if (!next.pointCount) {
      setProblem("没有可采纳的概念。请核对出处和草稿中的概念数量。");
      return;
    }
    onAdopt(next.job, next.firstPoint);
    setResult(undefined);
    setProblem("");
    setNotice("已写入草稿 · " + next.pointCount + " 个概念、" + next.linkCount + " 条先修关系。"
      + (next.skipped ? "已跳过超出容量或形成循环的项目。" : ""));
  }

  return <details className="material-import-section material-connections material-outline">
    <summary>AI 提炼概念与考察点</summary>
    {!enabled ? <p><Link className="text-button" href="/settings">在设置中启用联网评估</Link></p> : !readable.length ?
      <p className="material-muted">先识别页面，或在原文区手动转录。</p> : <>
        <p className="material-muted">选取最多 {outlineSourceLimit} 处原文。仅将下列摘录和公式发送给 {modelProviders[provider].label}。</p>
        <div className="material-outline-sources">
          {Array.from({ length: Math.min(readable.length, outlineSourceLimit) }, (_, index) =>
            <label className="material-field" key={index}>
              <span>{index === 0 ? "主要出处" : "补充出处 " + index}</span>
              <select value={ids[index] ?? ""} disabled={pending} onChange={event => {
                const next = [...ids];
                next[index] = event.target.value;
                setChoices(next);
                setProblem("");
                setNotice("");
              }}>
                <option value="">{index === 0 ? "选择原文" : "可选"}</option>
                {readable.map(block => <option key={block.id} value={block.id}
                  disabled={ids.some((id, position) => position !== index && id === block.id)}>
                  {locationLabel(block.location)} · {block.title}
                </option>)}
              </select>
            </label>
          )}
        </div>
        <details className="material-connection-excerpts">
          <summary>查看将发送的内容</summary>
          {sources.map(source => <div key={source.id}>
            <pre>{source.text}</pre>
            {source.formulas.length > 0 && <pre>{source.formulas.join("\n")}</pre>}
          </div>)}
        </details>
        <button className="secondary-button" type="button" disabled={pending || !sources.length} onClick={() => void suggest()}>
          {pending ? "正在提炼…" : "用 AI 提炼所选原文"}
        </button>
      </>}
    {problem && <p className="validation" role="alert">{problem}</p>}
    {notice && <p className="material-muted" role="status">{notice}</p>}
    {result && !outline && <p className="material-muted">摘录或服务商已改变，请重新提炼。</p>}
    {outline?.points.length === 0 && <p className="material-muted" role="status">这次没有找到有原文依据的概念。</p>}
    {!!outline?.points.length && <div className="material-outline-results">
      <p className="material-muted">核对引文和必要条件。已编辑的考察点会保留。采纳后仍可修改草稿。</p>
      {outline.points.map(point => {
        const block = job.blocks.find(item => item.id === point.evidence.blockId);
        return <article className="material-connection-card" key={point.id}>
          <label className="material-outline-choice">
            <input type="checkbox" checked={selected.includes(point.id)} onChange={event => setSelected(current =>
              event.target.checked ? [...current, point.id] : current.filter(id => id !== point.id))} />
            <strong>{point.title}</strong>
          </label>
          <blockquote>{point.evidence.quote}</blockquote>
          {block && <button className="text-button" type="button" onClick={() => showEvidence(block.id)}>{locationLabel(block.location)}</button>}
          {point.formulas.map(formula => <MathPreview key={formula} source={formula} />)}
          <p><strong>私有考察点</strong> · {point.criterion}</p>
        </article>;
      })}
      {!!outline.links.length && <div className="material-outline-links">
        <h4>候选先修关系</h4>
        {outline.links.map((link, index) => {
          const active = selected.includes(link.from) && selected.includes(link.to);
          return <article className="material-connection-card" key={JSON.stringify([link.from, link.to])}>
            <label className="material-outline-choice">
              <input type="checkbox" disabled={!active} checked={active && selectedLinks.includes(index)}
                onChange={event => setSelectedLinks(current => event.target.checked ? [...current, index] : current.filter(item => item !== index))} />
              <span>{outline.points.find(point => point.id === link.from)?.title} → {outline.points.find(point => point.id === link.to)?.title}</span>
            </label>
            <blockquote>{link.evidence.quote}</blockquote>
          </article>;
        })}
      </div>}
      <button className="secondary-button" type="button" onClick={apply} disabled={!enabled || !selected.length}>采纳所选到草稿</button>
    </div>}
  </details>;
}
