"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getConcept, mapHref } from "@/lib/knowledge";
import { connectionContext, connectionKey, validatedConnections } from "@/lib/material-connections";
import { locationLabel, type MaterialConnection, type MaterialJob, type MaterialPoint } from "@/lib/material-types";
import { useStudy } from "@/lib/study";
import { modelProviders } from "@/lib/tutor-provider";
import { workspaceOwner } from "@/lib/workspace-storage";

export function MaterialConnectionsEditor({ job, point, onChange, onSource }: {
  job: MaterialJob; point: MaterialPoint; onChange: (job: MaterialJob) => void; onSource: (blockId: string) => void;
}) {
  const { data } = useStudy();
  const provider = data.tutorProvider ?? "openai";
  const enabled = data.tutorMode === "model";
  const context = connectionContext(job.blocks, point);
  const snapshot = JSON.stringify(context);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState<{ snapshot: string; connections: MaterialConnection[] }>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  const proposals = result?.snapshot === snapshot ? result.connections : undefined;
  const approved = validatedConnections(context, job.connections?.filter(item => item.pointId === point.id));
  const saved = new Set(approved.map(connectionKey));

  async function suggest() {
    if (!enabled || !context.title || !context.sources.length || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const owner = workspaceOwner();
    const requestId = crypto.randomUUID();
    setPending(true);
    setProblem("");
    try {
      const reply = await fetch("/api/material/connections", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...context, provider, expectedOwner: owner, requestId }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]),
      });
      const value = await reply.json().catch(() => null);
      if (!reply.ok || value?.requestId !== requestId || !Array.isArray(value?.reply?.connections)) {
        throw new Error(value?.message || "识别未完成，可以重试。");
      }
      if (!controller.signal.aborted && workspaceOwner() === owner) {
        setResult({ snapshot, connections: validatedConnections(context, value.reply.connections) });
      }
    } catch (error) {
      if (!controller.signal.aborted && workspaceOwner() === owner) setProblem(error instanceof Error ? error.message : "识别未完成，可以重试。");
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function change(connection: MaterialConnection, add: boolean) {
    const id = connectionKey(connection);
    const other = (job.connections ?? []).filter(item => connectionKey(item) !== id);
    onChange({ ...job, connections: add ? [...other, connection] : other });
  }

  return <details className="material-import-section material-connections">
    <summary>跨课程关联 · {approved.length} 条</summary>
    <p className="material-muted">当前概念 · {point.title.trim() || "未命名概念"}</p>
    {enabled && context.sources.length ? <>
      <p className="material-muted">发送当前概念标题和下列摘录给 {modelProviders[provider].label}。</p>
      <details className="material-connection-excerpts">
        <summary>查看将发送的摘录</summary>
        {context.sources.map(source => <pre key={source.id}>{source.text}</pre>)}
      </details>
      <button type="button" className="secondary-button" disabled={pending || !context.title} onClick={() => void suggest()}>
        {pending ? "正在查找…" : "用 AI 查找关联"}</button>
    </> : !context.sources.length ? <p className="material-muted">关联识别需要一段可引用的原文。</p> :
      <Link className="text-button" href="/settings">在设置中启用联网评估</Link>}
    {problem && <p className="validation" role="alert">{problem}</p>}
    {proposals?.length === 0 && <p className="material-muted" role="status">这次没有找到有原文依据的候选关系。</p>}
    {result && !proposals && <p className="material-muted">当前摘录已修改，可以重新识别。</p>}
    {[...approved, ...(proposals ?? []).filter(item => !saved.has(connectionKey(item)))].map(connection => {
      const node = getConcept(connection.conceptId)!;
      const source = job.blocks.find(block => block.id === connection.blockId);
      const accepted = saved.has(connectionKey(connection));
      return <article className="material-connection-card" key={connectionKey(connection)}>
        <strong><Link href={mapHref(node)}>{node.subject} · {node.name}</Link></strong>
        <p>{connection.reason}</p>
        <blockquote>{connection.quote}</blockquote>
        <div className="material-source-actions">
          {source && <button type="button" className="text-button" onClick={() => onSource(source.id)}>{locationLabel(source.location)}</button>}
          <button type="button" className="secondary-button" disabled={!accepted && approved.length >= 4}
            onClick={() => change(connection, !accepted)}>{accepted ? "移除关联" : "采纳到草稿"}</button>
        </div>
      </article>;
    })}
  </details>;
}
