"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useMemo, useRef } from "react";
import { MathPreview } from "./math";
import { MaterialDiagnosisLinks } from "./material-diagnosis-links";
import { MaterialReviewAction } from "./material-review-action";
import { PrerequisiteGuide } from "./prerequisite-guide";
import { useMaterialDiagnosticView } from "@/lib/diagnostics";
import { usePublishedMaterials } from "@/lib/material-store";
import { locationLabel, materialExcerpt, type MaterialConnection, type PublishedMaterial } from "@/lib/material-types";
import { currentMaterialConnections } from "@/lib/material-connections";
import { materialEvidenceMatches } from "@/lib/material-outline";
import { materialPrerequisiteGuide } from "@/lib/prerequisite-guide";
import { layoutMaterialGraph, materialMapHref, materialNodeSize, materialRouteIds, materialSourceHref, normalizeMaterialSearch, type MaterialReference } from "@/lib/material-graph";
import { concepts, getConcept, mapHref, statusLabel, type MapStatus } from "@/lib/knowledge";
import { materialPointKey, materialPracticeHref, materialPracticeStatus, materialReviewSchedule } from "@/lib/material-practice";
import { useReviewClock, useReviewRecords } from "@/lib/review-store";
import { useStudy } from "@/lib/study";
import { materialPortfolioGroup, portfolioCourseName, portfolioRadarHref } from "@/lib/portfolio-learning";
import "./material-source.css";

export function MaterialCourseLinks() {
  const materials = usePublishedMaterials();
  return <section className="imported-course-list" id="imported-materials" aria-labelledby="imported-title">
    <div className="course-heading"><h2 id="imported-title">我的讲义</h2><Link className="secondary-button" href="/courses/import">导入学习材料</Link></div>
    {materials.length ? <ul>{materials.map(material => <li key={material.id} className="course-card">
      <div><h3>{material.title}</h3><p>{portfolioCourseName(materialPortfolioGroup(material))} · {material.points.length} 个已校对概念 · {material.blocks.length} 处原文</p>
        <div className="portfolio-actions">
          <Link className="text-button" href={materialMapHref(material.id)}>打开讲义图谱</Link>
          <Link className="text-button" href={materialSourceHref(material.id)}>查看讲义原文</Link>
          <Link className="text-button" href={portfolioRadarHref(materialPortfolioGroup(material), "personal")}>课程画像</Link>
        </div>
      </div>
    </li>)}</ul> : <p>导入 Markdown、PDF 或 PowerPoint，校对概念和关系后即可加入知识地图。</p>}
  </section>;
}

function neighbours(material: PublishedMaterial, id: string, upstream: boolean) {
  return material.links.filter(link => upstream ? link.to === id : link.from === id)
    .flatMap(link => material.points.filter(point => point.id === (upstream ? link.from : link.to)));
}

export function MaterialReferenceList({ matches, status }: { matches: MaterialReference[]; status?: (reference: MaterialReference) => MapStatus }) {
  return <ul className="material-reference-list">
    {matches.map(({ material, point, block, connection }) => <li key={material.id + ":" + point.id}>
      <div>
        <Link href={materialMapHref(material.id, point.id, [], connection?.conceptId)}><strong>{point.title}</strong></Link>
        <small>{material.title}{block && " · " + locationLabel(block.location)}
          {status && " · " + statusLabel[status({ material, point, block })]}</small>
        {connection && <small className="material-reference-quote">已校对 · {connection.quote}</small>}
      </div>
      {block && <Link className="text-button" href={materialSourceHref(material.id, block.id, point.id)}>查看原文</Link>}
    </li>)}
  </ul>;
}

function PublishedMaterialGraph({ material, selected, onSelect, status, routeOrder, connections, selectedBridge, onBridge }: {
  material: PublishedMaterial; selected: string; onSelect: (id: string) => void;
  status: (point: PublishedMaterial["points"][number]) => MapStatus;
  routeOrder: ReadonlyMap<string, number>;
  connections: MaterialConnection[]; selectedBridge: string; onBridge: (id: string) => void;
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const viewport = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => layoutMaterialGraph(material.points, material.links), [material.points, material.links]);
  const points = new Map(layout.nodes.map(item => [item.point.id, item]));
  const active = points.get(selected);
  const { width, height } = materialNodeSize;
  const bridgeX = layout.width + 34;
  const bridgeY = 25;
  const bridgeSpacing = 70;
  const canvasWidth = connections.length ? bridgeX + width + 24 : layout.width;
  const canvasHeight = Math.max(layout.height, connections.length ? bridgeY * 2 + height + (connections.length - 1) * bridgeSpacing : 0);
  const bridgeIndex = connections.findIndex(item => item.conceptId === selectedBridge);
  const focusX = bridgeIndex >= 0 ? bridgeX : active?.x;
  const focusY = bridgeIndex >= 0 ? bridgeY + bridgeIndex * bridgeSpacing : active?.y;

  useEffect(() => {
    const container = viewport.current;
    if (!container || focusX === undefined || focusY === undefined) return;
    const x = Math.max(focusX + width + 16 - container.clientWidth, 0);
    const y = Math.max(focusY + height + 10 - container.clientHeight, 0);
    const comfortableX = focusX >= container.scrollLeft + 8 && container.scrollLeft >= x;
    const comfortableY = focusY >= container.scrollTop + 8 && container.scrollTop >= y;
    if (!comfortableX || !comfortableY) container.scrollTo(comfortableX ? container.scrollLeft : x, comfortableY ? container.scrollTop : y);
  }, [focusX, focusY, height, width]);

  return <div className="material-graph-viewport" ref={viewport} tabIndex={0} role="group" aria-label="讲义图谱画布。箭头由前置概念指向后续概念">
    <div className="material-graph" style={{ width: canvasWidth, height: canvasHeight }}>
      <svg viewBox={"0 0 " + canvasWidth + " " + canvasHeight} aria-hidden="true">
        <defs>
          <marker id={id} viewBox="0 0 8 8" markerWidth="7" markerHeight="7" refX="6.5" refY="4" orient="auto">
            <path d="M1 1 6.5 4 1 7" fill="none" stroke="context-stroke" strokeWidth="1.3"/>
          </marker>
        </defs>
        {layout.edges.map(({ from, to }) => {
          const start = points.get(from), end = points.get(to);
          if (!start || !end) return null;
          const x1 = start.x + width + 4, x2 = end.x - 6;
          const y1 = start.y + height / 2, y2 = end.y + height / 2;
          const middle = (x1 + x2) / 2;
          const startOrder = routeOrder.get(from), endOrder = routeOrder.get(to);
          return <path key={from + ">" + to} d={`M${x1} ${y1} C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`}
            className={from === selected || to === selected ? "material-edge-current" : undefined}
            data-verified={status(start.point) === "verified"}
            data-routed={startOrder !== undefined && endOrder !== undefined && startOrder < endOrder}
            fill="none" markerEnd={"url(#" + id + ")"}/>;
        })}
        {active && connections.map(({ conceptId }, index) => {
          const x1 = active.x + width + 5, x2 = bridgeX - 5, y1 = active.y + height / 2, y2 = bridgeY + index * bridgeSpacing + height / 2;
          const midpoint = (x1 + x2) / 2;
          return <path key={conceptId} d={`M${x1} ${y1} C${midpoint} ${y1} ${midpoint} ${y2} ${x2} ${y2}`}
            className="material-bridge-line" data-active={conceptId === selectedBridge} fill="none" />;
        })}
      </svg>
      {layout.nodes.map(({ point, x, y }) => {
        const order = routeOrder.get(point.id);
        return <button type="button" key={point.id} className={"material-graph-node status-" + status(point)}
          style={{ left: x, top: y, width, height }} aria-pressed={point.id === selected} data-routed={order !== undefined || undefined}
          aria-label={point.title + "，" + statusLabel[status(point)] + (order === undefined ? "" : "，复习第 " + order + " 项")}
          title={point.title} onClick={() => onSelect(point.id)}>
          <i aria-hidden="true"/><span>{point.title}</span>
          {order !== undefined && <b className="material-route-index" aria-hidden="true">{order}</b>}
        </button>;
      })}
      {connections.map(({ conceptId }, index) => {
        const concept = getConcept(conceptId)!;
        return <button type="button" className="material-graph-node material-bridge-node" key={conceptId}
          style={{ left: bridgeX, top: bridgeY + index * bridgeSpacing, width, height }}
          aria-pressed={conceptId === selectedBridge} aria-label={concept.subject + " · " + concept.name + "，查看跨课程关联"}
          onClick={() => onBridge(conceptId)}><span>{concept.subject} · {concept.name}</span></button>;
      })}
    </div>
  </div>;
}

export function MaterialMap() {
  const materials = usePublishedMaterials();
  const { data } = useStudy();
  const reviews = useReviewRecords();
  const diagnoses = useMaterialDiagnosticView();
  const now = useReviewClock();
  const params = useSearchParams();
  const addressedMaterial = materials.find(item => item.id === params.get("material"));
  const material = addressedMaterial ?? materials[0];
  const route = materialRouteIds(addressedMaterial, params.getAll("route"));
  const routeOrder = new Map(route.map((id, order) => [id, order + 1]));
  const current = addressedMaterial?.points.find(point => point.id === (params.get("point") ?? route[0])) ?? material?.points[0];
  const reviewId = material && current ? materialPointKey(material, current) : "";
  const hasReview = !!(reviewId && materialReviewSchedule(data.materialPractice?.[reviewId], reviews[reviewId]));
  const blocks = material?.blocks.filter(block => current?.blockIds.includes(block.id)) ?? [];
  const connections = material && current ? currentMaterialConnections(material.blocks, [current], material.connections) : [];
  const selectedBridge = connections.find(connection => connection.conceptId === params.get("bridge"))?.conceptId ?? "";
  const upstream = material && current ? neighbours(material, current.id, true) : [];
  const downstream = material && current ? neighbours(material, current.id, false) : [];
  const bridge = current ? concepts.filter(node => {
    const term = normalizeMaterialSearch(node.name);
    const heading = normalizeMaterialSearch(current.title);
    return heading === term || term.length >= 2 && (heading.includes(term) ||
      blocks.some(block => normalizeMaterialSearch(block.title + " " + materialExcerpt(block)).includes(term)));
  }).slice(0, 4) : [];

  function select(materialId: string, pointId = "") {
    window.history.replaceState(null, "", materialMapHref(materialId, pointId, material?.id === materialId ? route : []));
  }
  function status(point: PublishedMaterial["points"][number]) {
    if (!material) return "untested";
    const key = materialPointKey(material, point);
    const record = data.materialPractice?.[key];
    return materialPracticeStatus(record, materialReviewSchedule(record, reviews[key])?.dueAt, now,
      diagnoses.gaps.has(key));
  }

  return <main id="main-content" className="atlas-page">
    <div className="atlas-heading portfolio-heading">
      <div><h1>导入讲义图谱</h1><p>查看校对后发布的概念、先修关系与原文出处。</p></div>
      <div className="portfolio-actions">
        <Link className="secondary-button" href="/map">总知识地图</Link>
        <Link className="secondary-button" href="/courses/import">导入学习材料</Link>
      </div>
    </div>
    {material && current ? <div className="atlas-layout">
      <section className="atlas-panel material-map-controls" aria-label="讲义概念图谱">
        <label>讲义<select value={material.id} onChange={event => select(event.target.value)}>
          {materials.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {route.length > 0 && <nav className="atlas-route material-route-summary" aria-label="考前路线">
          <strong>考前复习顺序</strong>
          <ol className="material-route-stops">{route.map((id, order) => <li key={id}>
            <button type="button" aria-current={current.id === id ? "step" : undefined}
              onClick={() => select(material.id, id)}>{order + 1} · {material.points.find(point => point.id === id)?.title}</button>
          </li>)}</ol>
        </nav>}
        <PublishedMaterialGraph key={material.id} material={material} selected={current.id}
          onSelect={point => select(material.id, point)} status={status} routeOrder={routeOrder}
          connections={connections} selectedBridge={selectedBridge}
          onBridge={concept => window.history.replaceState(null, "", materialMapHref(material.id, current.id, route, concept))} />
        <div className="material-graph-caption"><span>{material.points.length} 个概念 · {material.links.length} 条先修关系</span>
          {material.links.length > 0 && <span>箭头指向后续概念</span>}
          {connections.length > 0 && <span>金色虚线表示已校对的跨课程关联</span>}
          <Link className="text-button" href={"/exam?" + new URLSearchParams({ course: material.id })}>规划考前复习</Link>
        </div>
        <details className="atlas-list"><summary>知识点文字列表</summary>
          <ul>{material.points.map(point => <li key={point.id}><button type="button"
            aria-pressed={point.id === current.id} onClick={() => select(material.id, point.id)}>{point.title}</button></li>)}</ul>
        </details>
      </section>
      <aside className="atlas-inspector">
        <p className="atlas-inspector-kicker">{material.title}</p>
        <div className="atlas-detail-title"><h2>{current.title}</h2></div>
        <p className={"atlas-status status-" + status(current)}>{statusLabel[status(current)]}</p>
        <Link className="primary-button atlas-learn" href={materialPracticeHref(material.id, current.id, route)}>去讲解</Link>
        <MaterialReviewAction key={reviewId} id={reviewId} hasCard={hasReview} className="secondary-button atlas-learn" />
        <MaterialDiagnosisLinks items={diagnoses.findings.filter(item => item.target.edition === reviewId)} route={route} />
        <PrerequisiteGuide items={materialPrerequisiteGuide(material, current, status, route)} />
        {current.formulas.map((formula, index) => <MathPreview key={index} source={formula} />)}
        {([[upstream, "前置概念"], [downstream, "后续概念"]] as const).map(([items, label]) => items.length > 0 && <section key={label}>
          <h3>{label}</h3>
          <div className="atlas-related">{items.map(item => <button key={item.id} type="button"
            onClick={() => select(material.id, item.id)}>{item.title}</button>)}</div>
        </section>)}
        <h3>原文出处</h3>
        <ul className="atlas-evidence">
          {blocks.map(block => <li key={block.id}><Link href={materialSourceHref(material.id, block.id, current.id)}>
            <strong>查看{locationLabel(block.location)}</strong>
            <span>{materialEvidenceMatches(current.evidence, [{ id: block.id, text: materialExcerpt(block) }]) ?
              current.evidence?.quote : block.title}</span>
          </Link></li>)}
        </ul>
        {upstream.map(item => {
          const evidence = material.links.find(link => link.from === item.id && link.to === current.id)?.evidence;
          const block = blocks.find(block => materialEvidenceMatches(evidence, [{ id: block.id, text: materialExcerpt(block) }]));
          return evidence && block && <details key={item.id} className="material-bridge-evidence">
            <summary>{item.title}的先修依据</summary>
            <blockquote>{evidence.quote}</blockquote>
            <Link className="text-button" href={materialSourceHref(material.id, block.id, current.id)}>查看{locationLabel(block.location)}</Link>
          </details>;
        })}
        {connections.length > 0 && <section aria-label="已校对跨课程关联">
          <h3>已校对关联</h3>
          {connections.map(connection => {
            const node = getConcept(connection.conceptId)!;
            const block = blocks.find(item => item.id === connection.blockId);
            return <details key={connection.conceptId} open={connection.conceptId === selectedBridge || undefined} className="material-bridge-evidence">
              <summary>{node.subject} · {node.name}</summary>
              <p>{connection.reason}</p>
              <blockquote>{connection.quote}</blockquote>
              {block && <Link className="text-button" href={materialSourceHref(material.id, block.id, current.id)}>查看{locationLabel(block.location)}</Link>}
              <Link className="text-button" href={mapHref(node)}>查看关联知识点</Link>
            </details>;
          })}
        </section>}
        {bridge.length > 0 && <>
          <h3>原文里提到的内置知识点</h3>
          <ul className="atlas-evidence">{bridge.map(node => <li key={node.id}><Link href={mapHref(node)}>{node.subject} · {node.name}</Link></li>)}</ul>
        </>}
      </aside>
    </div> : <div className="material-source-card"><p>当前没有已发布的讲义图谱。导入后可先校对草稿，再发布。</p></div>}
  </main>;
}
