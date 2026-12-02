"use client";

import { Activity, Atom, BookOpen, Check, ChevronDown, FileText, Circle, Compass, Focus, GitMerge, Layers2, Link2, MoveUpRight, Maximize, Minus, Plus, Route, Search, Sigma, Sparkles, Timer, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSearchParams } from "next/navigation";
import { forceLayout, neighborhood, type EdgeKind, type LayoutOptions } from "@/lib/graph-layout";
import { activeConceptLinks, conceptIncludes, conceptLessonHref, conceptLinkId, courseNames, crossRelations, currentEvidenceTurn, mapHref, concepts, evidenceFor, getConcept,
  historyHref, isCrossSubject, links, neighbors, relationEdit, statusLabel, stepNeedsExplanation,
  type Concept, type ConceptLink, type MapStatus, type RelationEdits } from "@/lib/knowledge";
import { lessons, type Lesson } from "@/lib/lessons";
import { useStudy } from "@/lib/study";
import { useKnowledgeView } from "@/lib/knowledge-view";
import { useMaterialDiagnosticView } from "@/lib/diagnostics";
import { moduleLocation } from "@/lib/module-location";
import {
  indexMaterials, linkedMaterialReferences, materialAtlasPage, materialAtlasReturn, materialMapHref, materialSourceHref, normalizeMaterialSearch, searchMaterials,
  type MaterialAtlasEdge, type MaterialAtlasNode, type MaterialReference,
} from "@/lib/material-graph";
import { materialPointKey, materialPracticeHref, materialPracticeStatus, materialReviewSchedule } from "@/lib/material-practice";
import { locationLabel } from "@/lib/material-types";
import { listeningUserMessage } from "@/lib/notebook";
import { conceptPrerequisiteGuide, materialPrerequisiteGuide } from "@/lib/prerequisite-guide";
import { usePublishedMaterials } from "@/lib/material-store";
import { materialPortfolioGroup, portfolioCourseName, portfolioCourseScope, portfolioFilterGroup, portfolioMapFilter, type PortfolioGroup } from "@/lib/portfolio-learning";
import { addReviews, reviewHref } from "@/lib/review-store";
import { MaterialMap, MaterialReferenceList } from "./material-map";
import { MaterialDiagnosisLinks, type MaterialDiagnosticLinks } from "./material-diagnosis-links";
import { MaterialReviewAction } from "./material-review-action";
import { PrerequisiteGuide } from "./prerequisite-guide";
import { CourseRadar } from "./course-portfolio";
import { CrossRelationDetails, relationKindLabel } from "./cross-relation-details";
import "./knowledge-map.css";

const iconFor = (id: string) => {
  switch (id) {
    case "kinetic-energy-theorem": return Atom;
    case "force": return MoveUpRight;
    case "work": return Route;
    case "kinetic-energy": return Activity;
    case "mechanical-energy": return Layers2;
    case "potential": return TriangleAlert;
    case "substitution": return GitMerge;
    case "integration":
    case "definite-integral": return Sigma;
    default: return Link2;
  }
};

const statusIcons = { untested: Circle, gap: TriangleAlert, verified: Check, due: Timer };
export function Status({ value }: { value: MapStatus }) {
  const Icon = statusIcons[value];
  return <span className={'atlas-status status-' + value}><Icon size={13} aria-hidden="true" />{statusLabel[value]}</span>;
}

type Position = { x: number; y: number; mobileX: number; mobileY: number };
type ChartNode = { node: Concept; point: Position; status: MapStatus };
type Dimensions = { width: number; height: number };
type MaterialLayer = {
  items: MaterialAtlasNode[];
  edges: MaterialAtlasEdge[];
  selected?: string;
  status: (reference: MaterialReference) => MapStatus;
  onSelect: (item: MaterialAtlasNode, conceptId?: string) => void;
};

const materialNodeId = (key: string) => "map-material-" + encodeURIComponent(key);

function edgeKind(edge: ConceptLink, edits?: RelationEdits): EdgeKind {
  if (relationEdit(edits, edge)?.kind === "related") return "related";
  const from = getConcept(edge.from);
  const to = getConcept(edge.to);
  return from && to && isCrossSubject(from, to) ? "cross" : "prerequisite";
}

/**
 * 用分层力导向算法排布节点：不同关系有不同引力，节点之间有斥力。
 * 桌面和手机各算一次，图的高度随层数增长。
 */
function arrangeConcepts(nodes: readonly Concept[], edges: readonly ConceptLink[], edits: RelationEdits | undefined,
  desktopOptions: LayoutOptions, mobileOptions?: LayoutOptions) {
  const ids = nodes.map(node => ({ id: node.id }));
  const known = new Set(nodes.map(node => node.id));
  const layoutEdges = edges.filter(edge => known.has(edge.from) && known.has(edge.to))
    .map(edge => ({ from: edge.from, to: edge.to, kind: edgeKind(edge, edits) }));
  const desktop = forceLayout(ids, layoutEdges, desktopOptions);
  const mobile = mobileOptions ? forceLayout(ids, layoutEdges, mobileOptions) : desktop;
  const points = new Map(nodes.map(node => {
    const a = desktop.points.get(node.id)!;
    const b = mobile.points.get(node.id)!;
    return [node.id, { x: a.x, y: a.y, mobileX: b.x, mobileY: b.y }] as const;
  }));
  return { points, desktop, mobile };
}

function revealNode(board: HTMLDivElement, id: string) {
  const item = document.getElementById(id);
  if (!item) return;
  const frame = board.getBoundingClientRect();
  const node = item.getBoundingClientRect();
  const x = Math.max(0, node.right + 8 - frame.right) || Math.min(0, node.left - 8 - frame.left);
  const y = Math.max(0, node.bottom + 12 - frame.bottom) || Math.min(0, node.top - 12 - frame.top);
  if (x || y) board.scrollBy(x, y);
}

function chartPositionStyle(point: Position, desktop: Dimensions, mobile: Dimensions) {
  return {
    "--node-x": point.x / desktop.width * 100 + "%", "--node-y": point.y / desktop.height * 100 + "%",
    "--mobile-x": point.mobileX / mobile.width * 100 + "%", "--mobile-y": point.mobileY / mobile.height * 100 + "%",
  } as CSSProperties;
}

export function Diagram({ items, selected, onSelect, compact = false, route = [], labels = statusLabel,
  edges = links, edits, relation, onRelation, materials, desktopHeight, mobileHeight, compactHeight }: {
  items: ChartNode[];
  selected: string;
  onSelect: (node: Concept) => void;
  compact?: boolean;
  route?: string[];
  labels?: Record<MapStatus, string>;
  edges?: readonly ConceptLink[];
  edits?: RelationEdits;
  relation?: string;
  onRelation?: (edge: ConceptLink) => void;
  materials?: MaterialLayer;
  /** 布局算出的画布高度（与 840 / 300 宽度同一单位）。 */
  desktopHeight?: number;
  mobileHeight?: number;
  compactHeight?: number;
}) {
  const marker = useId().replace(/[^a-zA-Z0-9]/g, "");
  const desktopBase = items.length ? desktopHeight ?? 550 : 0;
  const mobileBase = items.length ? mobileHeight ?? 584 : 0;
  const materialCount = materials?.items.length ?? 0;
  const desktopExtra = materialCount ? 50 + Math.ceil(materialCount / 4) * 88 : 0;
  const mobileExtra = materialCount ? 46 + Math.ceil(materialCount / 2) * 78 : 0;
  const desktop = compact ? { width: 240, height: compactHeight ?? 250 } : { width: 840, height: desktopBase + desktopExtra };
  const mobile = compact ? desktop : { width: 300, height: mobileBase + mobileExtra };
  const nodeById = new Map(items.map(item => [item.node.id, item]));
  const materialNodes = materials?.items.map((item, index) => ({
    item,
    status: materials.status(item),
    point: { x: 105 + (index % 4) * 210, y: desktopBase + 62 + Math.floor(index / 4) * 88,
      mobileX: 75 + (index % 2) * 150, mobileY: mobileBase + 56 + Math.floor(index / 2) * 78 },
  })) ?? [];
  const materialById = new Map(materialNodes.map(item => [item.item.key, item]));

  const drawEdges = (isMobile: boolean, size: Dimensions) => {
    const markerId = marker + (isMobile ? "-mobile" : "-desktop");
    return (
      <svg className={'atlas-edges ' + (isMobile ? 'mobile-edges' : 'wide-edges')} aria-hidden="true" viewBox={'0 0 ' + size.width + ' ' + size.height} preserveAspectRatio="none">
        <defs><marker id={markerId} viewBox="0 0 8 8" markerWidth="6" markerHeight="6" refX="7" refY="4" orient="auto-start-reverse"><path d="M0 1 L7 4 L0 7" fill="none" stroke="context-stroke" strokeWidth="1.4" /></marker></defs>
        {edges.map(edge => {
          const { from, to } = edge;
          const start = nodeById.get(from);
          const end = nodeById.get(to);
          if (!start || !end) return null;
          const ax = isMobile ? start.point.mobileX : start.point.x;
          const ay = isMobile ? start.point.mobileY : start.point.y;
          const bx = isMobile ? end.point.mobileX : end.point.x;
          const by = isMobile ? end.point.mobileY : end.point.y;
          const distance = Math.hypot(bx - ax, by - ay);
          if (!distance) return null;
          const ux = (bx - ax) / distance;
          const uy = (by - ay) / distance;
          const margin = compact ? 12 : isMobile ? 16 : 25;
          const cross = isCrossSubject(start.node, end.node);
          const id = conceptLinkId(edge);
          const coords = { x1: ax + ux * margin, y1: ay + uy * margin, x2: bx - ux * margin, y2: by - uy * margin };
          const optional = relationEdit(edits, edge)?.kind === "related";
          return <g key={id}>
            <line {...coords}
              className={['atlas-edge', cross ? 'cross-edge' : '', optional ? 'optional-edge' : '', start.status === 'verified' ? 'verified-edge' : '',
                selected === from || selected === to ? 'active-edge' : '', relation === id ? 'chosen-edge' : '',
                !optional && route.includes(from) && route.includes(to) ? 'route-edge' : ''].join(' ')}
              markerEnd={optional ? undefined : 'url(#' + markerId + ')'} vectorEffect="non-scaling-stroke" />
            {cross && onRelation && <line {...coords} className="atlas-edge-target" data-cross-edge={id}
              vectorEffect="non-scaling-stroke" onClick={() => onRelation(edge)} />}
          </g>;
        })}
        {materials?.edges.map(edge => {
          const start = edge.association ? nodeById.get(edge.from) : materialById.get(edge.from);
          const end = materialById.get(edge.to);
          if (!start || !end) return null;
          const ax = isMobile ? start.point.mobileX : start.point.x;
          const ay = isMobile ? start.point.mobileY : start.point.y;
          const bx = isMobile ? end.point.mobileX : end.point.x;
          const by = isMobile ? end.point.mobileY : end.point.y;
          const distance = Math.hypot(bx - ax, by - ay);
          if (!distance) return null;
          const margin = isMobile ? 18 : 24;
          const offsetX = (bx - ax) * margin / distance;
          const offsetY = (by - ay) * margin / distance;
          const sameRow = ay === by;
          const curveX = (ax + bx) / 2;
          const curveY = sameRow ? ay - 48 : (ay + by) / 2;
          const shape = `M ${ax + offsetX} ${ay + offsetY} Q ${curveX} ${curveY} ${bx - offsetX} ${by - offsetY}`;
          const active = materials.selected === edge.to || materials.selected === edge.from || selected === edge.from;
          return <g key={JSON.stringify([edge.from, edge.to])}>
            <path d={shape} fill="none" vectorEffect="non-scaling-stroke"
              className={["atlas-edge", edge.association ? "cross-edge atlas-import-edge" : "",
                !edge.association && start.status === "verified" ? "verified-edge" : "", active ? "active-edge" : ""].join(" ")}
              markerEnd={edge.association ? undefined : "url(#" + markerId + ")"} />
            {edge.association && <path d={shape} className="atlas-edge-target" data-cross-edge="" fill="none"
              vectorEffect="non-scaling-stroke" onClick={() => materials.onSelect(end.item, edge.from)} />}
          </g>;
        })}
      </svg>
    );
  };
  return (
    <div className={compact ? "atlas-diagram atlas-mini" : "atlas-diagram atlas-full" + (materialCount ? " atlas-has-materials" : "")}
      style={compact ? { height: "auto", aspectRatio: desktop.width + " / " + desktop.height } as CSSProperties : {
        "--atlas-height-scale": desktopBase / 550, "--atlas-mobile-height-scale": mobileBase / 584,
        ...(materialCount ? { "--atlas-base": items.length ? 1 : 0, "--atlas-extra": desktopExtra + "px",
          "--atlas-mobile-extra": mobileExtra + "px", "--atlas-band-start": desktopBase / desktop.height * 100 + "%",
          "--atlas-mobile-band-start": mobileBase / mobile.height * 100 + "%" } : {}),
      } as CSSProperties}
      role="group" aria-label={compact ? "本节关联节点" : "知识图谱节点"}>
      {!!materialCount && <div className="atlas-material-band">导入讲义</div>}
      {drawEdges(false, desktop)}
      {!compact && drawEdges(true, mobile)}
      {items.map(({ node, point, status }) => {
        const Icon = iconFor(node.id);
        const routeNumber = route.indexOf(node.id) + 1;
        const style = chartPositionStyle(point, desktop, mobile);
        return <button type="button" key={node.id} id={compact ? undefined : "map-node-" + node.id} aria-pressed={node.id === selected}
          aria-label={node.name + "，" + labels[status] + (routeNumber ? "，复习第 " + routeNumber + " 项" : "")}
          className={'atlas-node status-' + status + (node.subject === "高等数学" ? " math-node" : "") + (route.includes(node.id) ? " route-node" : "")} style={style} onClick={() => onSelect(node)}>
          <span className="atlas-orb"><Icon size={compact ? 13 : 21} aria-hidden="true" />{status !== 'untested' && <i />}
            {routeNumber > 0 && <b className="atlas-route-index" aria-hidden="true">{routeNumber}</b>}</span>
          <span className="atlas-node-name">{node.name}</span>
        </button>;
      })}
      {materialNodes.map(({ item, point, status }) => <button type="button" key={item.key} id={materialNodeId(item.key)}
        className={"atlas-node atlas-import-node status-" + status} aria-pressed={item.key === materials?.selected}
        aria-label={item.point.title + "，" + item.material.title + "，" + labels[status]}
        title={item.point.title + " · " + item.material.title}
        style={chartPositionStyle(point, desktop, mobile)} onClick={() => materials?.onSelect(item)}>
        <span className="atlas-orb"><FileText size={18} aria-hidden="true" />{status !== "untested" && <i />}</span>
        <span className="atlas-node-name">{item.point.title}</span>
      </button>)}
    </div>
  );
}

export function LessonGraph({ lesson, nodeId, returnMap, knowledge, onJump, onSelectNode }: {
  lesson: Lesson;
  nodeId?: string;
  returnMap?: string;
  knowledge: ReturnType<typeof useKnowledgeView>;
  onJump: (stepId: string, showQuestion: boolean, trigger: HTMLElement) => void;
  onSelectNode?: (id: string) => void;
}) {
  const { data, findings, status, cards, records, now } = knowledge;
  const materials = usePublishedMaterials();
  const materialIndex = useMemo(() => indexMaterials(materials), [materials]);
  const root = getConcept(lesson.id)!;
  const edges = activeConceptLinks(data.crossRelationEdits);
  const requested = nodeId ? getConcept(nodeId) : undefined;
  const [choice, setChoice] = useState<string>();
  const selected = (choice ? getConcept(choice) : undefined) ?? requested ?? root;
  // 显示与选中知识点相连的整张图，图会随层数向下延伸。
  // 若想只看附近几级，把深度从 concepts.length 改成对应层数即可。
  const shown = neighborhood(selected.id, edges, concepts.length);
  const shownNodes = concepts.filter(node => shown.has(node.id));
  const arrangement = arrangeConcepts(shownNodes, edges, data.crossRelationEdits,
    { width: 240, layerGap: 78, nodeGap: 76, padding: 34, minHeight: 190, focus: selected.id });
  const selectedStatus = status(selected);
  const sources = linkedMaterialReferences(materialIndex, selected.name, 2, selected.id);
  const prerequisites = conceptPrerequisiteGuide(selected, status, data.crossRelationEdits);
  const steps = evidenceFor(selected, data.sessions);
  const destination = conceptLessonHref(selected, steps.at(-1));
  const historical = historyHref(selected);
  const originalMap = returnMap && moduleLocation(returnMap);
  const mapLink = originalMap && originalMap.area === "/map" ? new URL(originalMap.href, "https://local.invalid") : undefined;
  return <section className="atlas-side" aria-label="本节知识图谱">
    <Diagram compact selected={selected.id} onSelect={node => onSelectNode ? onSelectNode(node.id) : setChoice(node.id)} edges={edges} edits={data.crossRelationEdits}
      compactHeight={arrangement.desktop.height} items={shownNodes.map(node => ({ node, point: arrangement.points.get(node.id)!, status: status(node) }))} />
    <div className="atlas-side-detail" aria-live="polite">
      <strong>{selected.name}</strong><Status value={selectedStatus} />
      <p>{selected.description}</p>
    </div>
    <AtlasReviewTiming dueAt={cards.find(card => card.node.id === selected.id)?.dueAt}
      reviewedAt={records[selected.id]?.history.at(-1)?.reviewedAt} now={now} />
    <PrerequisiteGuide items={prerequisites} />
    {sources.length > 0 && <details className="atlas-local-sources">
      <summary>相关讲义原文</summary>
      <MaterialReferenceList matches={sources} />
    </details>}
    {findings.filter(item => conceptIncludes(selected, item.conceptId)).map(item => <Link className="atlas-map-link" key={item.href} href={item.href}>查看诊断第 {item.line} 行</Link>)}
    {selected.lessonId === lesson.id && steps.map(step => {
      const index = data.sessions[lesson.id]?.steps.findIndex(item => item.id === step.id) ?? -1;
      const question = stepNeedsExplanation(selected, step);
      return <button type="button" className="atlas-map-link" key={step.id} onClick={event => onJump(step.id, question, event.currentTarget)}>
        <FileText size={15} aria-hidden="true" />第 {index + 1} 步{question ? "的追问" : "的推导"}
      </button>;
    })}
    {selected.lessonId !== lesson.id && destination && <Link className="atlas-map-link" href={withAtlasOrigin(destination, originalMap ? originalMap.href : undefined)}><BookOpen size={15} aria-hidden="true" />打开相关讲义</Link>}
    {mapLink && <Link className="atlas-map-link" href={mapLink.pathname + mapLink.search}><Compass size={15} aria-hidden="true" />
      {mapLink.searchParams.has("route") ? "返回考前路线图" : "返回总图"}</Link>}
    {(!mapLink || mapLink.searchParams.get("node") !== selected.id) && <Link className="atlas-map-link" href={mapHref(selected)}>
      <Compass size={15} aria-hidden="true" />在总图中查看</Link>}
    {historical && <Link className="atlas-map-link" href={withAtlasOrigin(historical, originalMap ? originalMap.href : undefined)}>为什么发明它？</Link>}
  </section>;
}

const atlasReviewDate = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function AtlasReviewTiming({ dueAt, reviewedAt, now }: { dueAt?: string; reviewedAt?: string; now: number }) {
  const due = Date.parse(dueAt ?? "");
  if (!Number.isFinite(due) || due > now) return null;
  const last = Date.parse(reviewedAt ?? "");
  const reviewed = Number.isFinite(last);
  return <p className="atlas-review-timing">
    {reviewed && <span>上次复习 <time dateTime={reviewedAt}>{atlasReviewDate.format(last)}</time></span>}
    <span>{reviewed ? "复习已到期" : "可开始首次重讲"} <time dateTime={dueAt}>{atlasReviewDate.format(due)}</time></span>
  </p>;
}

function withAtlasOrigin(target: string, origin?: string) {
  if (!origin) return target;
  const url = new URL(target, "https://local.invalid");
  url.searchParams.set("fromMap", origin);
  return url.pathname + url.search + url.hash;
}

const scopes = [
  { id: "", name: "全部知识点" },
  { id: "work-energy", name: "功与能" },
  { id: "calculus", name: "微积分基础" },
  { id: "cross", name: "跨学科关联" },
  { id: "imported", name: "已导入讲义" },
];
const zoomLevels = [1, 1.25, 1.5, 2];
const conceptCourseGroups: Record<Concept["course"], PortfolioGroup> = { "work-energy": "phy1", calculus: "math1" };

function atlasCourseGroup(course: string): PortfolioGroup | undefined {
  return course === "work-energy" || course === "calculus" ? conceptCourseGroups[course] : portfolioFilterGroup(course);
}

function foldedCourses(value: string | null) {
  return new Set((value ?? "").split(",").flatMap(id => {
    const group = portfolioFilterGroup("group-" + id);
    return group ? [group] : [];
  }));
}

function AtlasMaterialInspector({ item, statusFor, bridge, returnMap, diagnoses, hasReview, onConcept, onPoint, onClose }: {
  item: MaterialAtlasNode; statusFor: (reference: MaterialReference) => MapStatus; bridge: string; returnMap?: string;
  diagnoses: MaterialDiagnosticLinks;
  hasReview: boolean;
  onConcept: (concept: Concept) => void; onPoint: (materialId: string, pointId: string) => void;
  onClose: () => void;
}) {
  const { material, point, connections, block } = item;
  const upstream = material.links.filter(link => link.to === point.id);
  return <aside className="atlas-inspector atlas-import-inspector" aria-label="选中讲义知识点">
    <div className="atlas-inspector-header">
      <p className="atlas-inspector-kicker"><FileText size={15} aria-hidden="true" />{material.title}</p>
      <button className="text-button" type="button" onClick={onClose}>收起详情</button>
    </div>
    <div className="atlas-detail-title"><h2>{point.title}</h2><Status value={statusFor(item)} /></div>
    {block && <Link className="text-button atlas-diagnostic-link" href={materialSourceHref(material.id, block.id, point.id, returnMap)}>
      查看{locationLabel(block.location)}
    </Link>}
    <PrerequisiteGuide items={materialPrerequisiteGuide(material, point, candidate => statusFor({ material, point: candidate }))} />
    {upstream.length > 0 && <section>
      <h3>先修概念</h3>
      <div className="atlas-related">{upstream.flatMap(link => {
        const parent = material.points.find(candidate => candidate.id === link.from);
        return parent ? [<button type="button" key={parent.id} onClick={() => onPoint(material.id, parent.id)}>{parent.title}</button>] : [];
      })}</div>
    </section>}
    {connections.length > 0 && <section>
      <h3>已校对跨课程关联</h3>
      {connections.map(connection => {
        const concept = getConcept(connection.conceptId);
        const source = material.blocks.find(candidate => candidate.id === connection.blockId);
        return !concept ? null : <details className="material-bridge-evidence" key={connection.conceptId}
          open={bridge === connection.conceptId || undefined}>
          <summary>{concept.subject} · {concept.name}</summary>
          <p>{connection.reason}</p><blockquote>{connection.quote}</blockquote>
          {source && <Link className="text-button" href={materialSourceHref(material.id, source.id, point.id, returnMap)}>查看{locationLabel(source.location)}</Link>}
          <button className="text-button" type="button" onClick={() => onConcept(concept)}>定位课程知识点</button>
        </details>;
      })}
    </section>}
    <MaterialDiagnosisLinks items={diagnoses} />
    <Link className="primary-button atlas-learn" href={materialPracticeHref(material.id, point.id, [], returnMap)}><BookOpen size={16} aria-hidden="true" />去讲解</Link>
    <Link className="secondary-button atlas-learn" href={materialMapHref(material.id, point.id, [], bridge)}>打开讲义图谱</Link>
    <MaterialReviewAction key={item.key} id={materialPointKey(material, point)} hasCard={hasReview} className="secondary-button atlas-learn" />
  </aside>;
}

export function KnowledgeMap() {
  const params = useSearchParams();
  if (params.get("view") === "subjects") return <CourseRadar />;
  if (params.get("view") === "materials") return <MaterialMap />;
  return <ConceptMap />;
}

function ConceptMap() {
  const { data } = useStudy();
  const { findings, cards, status, records, now } = useKnowledgeView();
  const materialDiagnosis = useMaterialDiagnosticView();
  const materials = usePublishedMaterials();
  const materialIndex = useMemo(() => indexMaterials(materials), [materials]);
  const [reviewNotice, setReviewNotice] = useState("");
  const params = useSearchParams();
  const scroll = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const pointer = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const initialScroll = useRef(false);
  const lastRevealed = useRef("");
  const zoom = Math.max(0, Math.min(zoomLevels.length - 1, Number(params.get("zoom")) || 0)) | 0;
  const personalGroup = portfolioFilterGroup(params.get("course"));
  const personalScopes = new Set(materials.map(materialPortfolioGroup));
  if (personalGroup) personalScopes.add(personalGroup);
  const scope = personalGroup ? portfolioMapFilter(personalGroup) : scopes.find(item => item.id === params.get("course"))?.id ?? "";
  const statusFilter = params.get("status") ?? "";
  const query = (params.get("q") ?? "").slice(0, 100);
  const keyword = normalizeMaterialSearch(query);
  const route = [...new Set((params.get("route") ?? "").split(",").filter(id => getConcept(id)))];
  const edges = activeConceptLinks(data.crossRelationEdits);
  const crossIds = new Set(crossRelations.filter(link => relationEdit(data.crossRelationEdits, link)?.kind !== "hidden").flatMap(link => [link.from, link.to]));
  for (const entry of materialIndex) for (const connection of entry.connections) crossIds.add(connection.conceptId);
  const selectedRelation = crossRelations.find(link => conceptLinkId(link) === params.get("relation"));
  const matchingConcepts = concepts.filter(node =>
    (!scope || (personalGroup ? node.course === portfolioCourseScope(personalGroup) :
      scope === "cross" ? crossIds.has(node.id) : node.course === scope)) &&
    (!statusFilter || status(node) === statusFilter) &&
    (!keyword || [node.name, node.subject, node.description].some(value => normalizeMaterialSearch(value).includes(keyword)))
  );
  const linkedScope = scope === "cross" || scope === "work-energy" || scope === "calculus";
  const relevant = linkedScope ? new Map(materialIndex.map(entry => [entry.point, entry.connections.some(connection =>
    scope === "cross" || getConcept(connection.conceptId)?.course === scope)])) : undefined;
  function importedStatus({ point, material }: MaterialReference) {
    const id = materialPointKey(material, point);
    const record = data.materialPractice?.[id];
    return materialPracticeStatus(record, materialReviewSchedule(record, records[id])?.dueAt, now,
      materialDiagnosis.gaps.has(id));
  }
  const matchingMaterials = searchMaterials(materialIndex, keyword, materialIndex.length,
    reference => (!personalGroup || materialPortfolioGroup(reference.material) === personalGroup) &&
      (!relevant || relevant.get(reference.point) === true) && (!statusFilter || importedStatus(reference) === statusFilter));
  const collapsed = foldedCourses(params.get("fold"));
  const hidden = new Set(keyword ? [] : collapsed);
  const revealed = [params.get("node"), params.get("bridge"), selectedRelation?.from, selectedRelation?.to];
  for (const id of revealed) {
    const node = id && getConcept(id);
    if (node) hidden.delete(conceptCourseGroups[node.course]);
  }
  const explicitMaterial = matchingMaterials.find(({ material, point }) => material.id === params.get("material") && point.id === params.get("point"));
  if (explicitMaterial) hidden.delete(materialPortfolioGroup(explicitMaterial.material));
  const groups = new Map<PortfolioGroup, number>();
  for (const node of matchingConcepts) {
    const group = conceptCourseGroups[node.course];
    groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  for (const { material } of matchingMaterials) {
    const group = materialPortfolioGroup(material);
    groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  const visible = matchingConcepts.filter(node => !hidden.has(conceptCourseGroups[node.course]));
  const materialMatches = matchingMaterials.filter(({ material }) => !hidden.has(materialPortfolioGroup(material)));
  const selected = visible.find(node => node.id === params.get("node"));
  const atlasMaterials = materialAtlasPage(materialIndex, materialMatches, params.get("material"), params.get("point"), Number(params.get("page")));
  const arrangement = arrangeConcepts(visible, edges, data.crossRelationEdits,
    { width: 840, layerGap: 124, nodeGap: 124, padding: 62, minHeight: 360 },
    { width: 300, layerGap: 104, nodeGap: 88, padding: 44, minHeight: 380 });
  const visibleConcepts = new Map(visible.map(node => [node.id, node]));
  const visibleAssociations = atlasMaterials.items.flatMap(item => item.connections.flatMap(connection => {
    const node = visibleConcepts.get(connection.conceptId);
    return node ? [{ item, node }] : [];
  }));
  const activeMaterial = atlasMaterials.selected;
  const bridge = params.get("bridge") ?? "";
  const requestedPoint = activeMaterial?.key;
  const graphReady = visible.length > 0 || atlasMaterials.items.length > 0;
  const inspectorOpen = !!(selectedRelation || selected || activeMaterial);
  const searchConcept = keyword ? visible.find(node => normalizeMaterialSearch(node.name) === keyword) : undefined;
  const searchMaterial = keyword ? atlasMaterials.items[0] : undefined;
  const searchNode = searchConcept ? "map-node-" + searchConcept.id : searchMaterial ? materialNodeId(searchMaterial.key) :
    keyword && visible[0] ? "map-node-" + visible[0].id : "";
  const selectedNode = requestedPoint ? materialNodeId(requestedPoint) : selected ? "map-node-" + selected.id : "";
  const targetNode = selectedNode || searchNode;
  const revealKey = inspectorOpen ? "selected:" + targetNode : targetNode;
  const activeReviewId = activeMaterial ? materialPointKey(activeMaterial.material, activeMaterial.point) : "";
  const origin = "/map?" + params;
  const returnMap = activeMaterial ? materialAtlasReturn(origin, activeMaterial.material.id, activeMaterial.point.id) : undefined;
  const relatedMaterials = selected ? linkedMaterialReferences(materialIndex, selected.name, 4, selected.id) : [];
  const lesson = selected?.lessonId && lessons.find(item => item.id === selected.lessonId);
  const related = selected ? neighbors(selected.id, edges) : [];
  const evidence = selected ? evidenceFor(selected, data.sessions) : [];
  const evidenceSession = lesson && data.sessions[lesson.id];
  function withMapReturn(target: string | null) {
    return target ? withAtlasOrigin(target, origin) : null;
  }
  function lessonLink(node: Concept, step?: Parameters<typeof conceptLessonHref>[1], turn?: string) {
    return withMapReturn(conceptLessonHref(node, step, turn));
  }
  const destination = selected ? lessonLink(selected, evidence.at(-1)) : null;
  const linkedLesson = !destination && related.find(item => item.node.lessonId)?.node;
  const relatedLesson = linkedLesson ? lessonLink(linkedLesson) : null;
  const historical = selected ? withMapReturn(historyHref(selected)) : null;

  useEffect(() => {
    if (search.current) search.current.value = query;
  }, [query]);

  useEffect(() => {
    const viewport = scroll.current;
    if (!viewport) return;
    if (!initialScroll.current) {
      if (params.has("material") && params.has("point") && !requestedPoint) return;
      initialScroll.current = true;
      viewport.scrollLeft = Number(params.get("x")) || 0;
      viewport.scrollTop = Number(params.get("y")) || 0;
      if (targetNode && !params.has("x") && !params.has("y")) revealNode(viewport, targetNode);
    } else if (targetNode && lastRevealed.current !== revealKey) {
      revealNode(viewport, targetNode);
    }
    lastRevealed.current = revealKey;
  }, [params, graphReady, requestedPoint, revealKey, targetNode]);

  function updateURL(values: Record<string, string>) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(values)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }

  function choose(node: Concept) {
    const next = { node: node.id, material: "", point: "", bridge: "", relation: "", fold: openCourses(conceptCourseGroups[node.course]) };
    if (!matchingConcepts.includes(node)) {
      if (search.current) search.current.value = "";
      updateURL({ ...next, course: "", status: "", q: "", page: "" });
    } else {
      updateURL(next);
    }
  }

  function chooseMaterial(materialId: string, pointId: string, conceptId = "") {
    const match = matchingMaterials.find(item => item.material.id === materialId && item.point.id === pointId);
    const material = match?.material ?? materials.find(item => item.id === materialId);
    const point = getConcept(conceptId);
    const next = { material: materialId, point: pointId, bridge: conceptId, node: "", relation: "", page: "",
      fold: openCourses(material && materialPortfolioGroup(material), point && conceptCourseGroups[point.course]) };
    if (match) updateURL(next);
    else {
      if (search.current) search.current.value = "";
      updateURL({ ...next, course: "imported", status: "", q: "" });
    }
  }

  function chooseRelation(edge: ConceptLink) {
    const from = getConcept(edge.from), to = getConcept(edge.to);
    const focus = { relation: conceptLinkId(edge), node: edge.to, material: "", point: "", bridge: "",
      fold: openCourses(from && conceptCourseGroups[from.course], to && conceptCourseGroups[to.course]) };
    if (matchingConcepts.some(node => node.id === edge.from) && matchingConcepts.some(node => node.id === edge.to)) {
      updateURL(focus);
    } else {
      if (search.current) search.current.value = "";
      updateURL({ ...focus, course: "", status: "", q: "" });
    }
  }

  const resetSelection = { node: "", material: "", point: "", bridge: "", relation: "", page: "" };

  function openCourses(...courses: (PortfolioGroup | undefined)[]) {
    return [...collapsed].filter(group => !courses.includes(group)).sort().join(",");
  }

  function applyFilters(values: Record<string, string>) {
    lastRevealed.current = "";
    scroll.current?.scrollTo(0, 0);
    updateURL({ ...resetSelection, x: "", y: "", ...values });
  }

  function closeInspector() {
    lastRevealed.current = searchNode;
    updateURL({ ...resetSelection, page: atlasMaterials.page ? String(atlasMaterials.page) : "" });
    requestAnimationFrame(() => (document.getElementById(selectedNode) ?? scroll.current)?.focus({ preventScroll: true }));
  }

  function toggleCourse(group: PortfolioGroup) {
    if (hidden.has(group)) {
      updateURL({ fold: openCourses(group), page: "" });
      return;
    }
    const next = new Set(collapsed);
    next.add(group);
    const clearsSelection = revealed.some(id => {
      const node = id && getConcept(id);
      return node && conceptCourseGroups[node.course] === group;
    }) || (activeMaterial && materialPortfolioGroup(activeMaterial.material) === group);
    updateURL({ ...(clearsSelection ? resetSelection : { page: "" }), fold: [...next].sort().join(",") });
  }

  return <main id="main-content" className="atlas-page">
    <div className="atlas-heading portfolio-heading"><div><h1>总知识地图</h1>
      <p>选中知识点，查看前置概念、跨学科联系和讲解记录。</p></div>
      <div className="portfolio-actions">
        <Link className="secondary-button" href="/map?view=materials">导入讲义图谱</Link>
        <Link className="secondary-button" href="/map?view=subjects">学科画像与灵感雷达</Link>
      </div>
    </div>
    <div className={"atlas-layout" + (inspectorOpen ? " has-atlas-inspector" : "")}>
      <section className="atlas-panel atlas-main-panel" aria-label="知识地图">
        <div className="atlas-controls">
          <form className="atlas-search" onSubmit={event => {
            event.preventDefault();
            const value = String(new FormData(event.currentTarget).get("query") ?? "").trim();
            applyFilters({ q: value });
          }}>
            <label><Search size={17} aria-hidden="true" /><input type="search" name="query" ref={search} defaultValue={query} maxLength={100} placeholder="搜索知识点或讲义" aria-label="搜索知识点"
              onChange={event => { if (!event.currentTarget.value) applyFilters({ q: "" }); }} /></label>
            <button type="submit">搜索</button>
          </form>
          <div className="atlas-filter-group" role="group" aria-label="筛选知识点">
            <label className="atlas-filter">课程<select aria-label="课程范围" value={scope} onChange={event => {
              const course = event.target.value;
              applyFilters({ course, fold: openCourses(atlasCourseGroup(course)) });
            }}>
              {scopes.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
              {personalScopes.size > 0 && <optgroup label="个人课程">
                {[...personalScopes].map(group => <option key={group} value={portfolioMapFilter(group)}>{portfolioCourseName(group)}</option>)}
              </optgroup>}
            </select></label>
            <label className="atlas-filter">状态<select aria-label="节点状态" value={statusFilter} onChange={event => applyFilters({ status: event.target.value })}>
              <option value="">全部状态</option>
              {Object.entries(statusLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          </div>
        </div>
        {!keyword && groups.size > 0 && <div className="atlas-course-groups" role="group" aria-label="展开或收拢课程">
          {[...groups].map(([group, count]) => <button type="button" key={group} aria-expanded={!hidden.has(group)} onClick={() => toggleCourse(group)}>
            <ChevronDown size={14} aria-hidden="true" /><span>{portfolioCourseName(group)}</span><small>{count} 个知识点</small>
          </button>)}
        </div>}
        {route.length > 0 && <div className="atlas-route"><strong><Route size={15} aria-hidden="true" />考前复习顺序</strong>{route.map((id, index) =>
          <button type="button" key={id} onClick={() => choose(getConcept(id)!)}>{index + 1} · {getConcept(id)!.name}</button>)}</div>}
        {graphReady ? <>
          <div className={"atlas-viewport" + (atlasMaterials.items.length ? " atlas-mixed-viewport" : "")} ref={scroll} tabIndex={0}
            aria-label="图谱画布。可拖动空白区域或滚动查看" onScroll={event => {
            updateURL({ x: String(Math.round(event.currentTarget.scrollLeft)), y: String(Math.round(event.currentTarget.scrollTop)) });
          }} onPointerDown={event => {
            if (event.pointerType !== "mouse" || event.button !== 0 || (event.target as Element).closest("button, [data-cross-edge]")) return;
            const { scrollLeft, scrollTop, clientWidth, scrollWidth, clientHeight, scrollHeight } = event.currentTarget;
            if (scrollWidth <= clientWidth && scrollHeight <= clientHeight) return;
            pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: scrollLeft, top: scrollTop };
            event.currentTarget.setPointerCapture(event.pointerId);
          }} onPointerMove={event => {
            const drag = pointer.current;
            if (drag?.id !== event.pointerId) return;
            event.currentTarget.scrollTo(drag.left + drag.x - event.clientX, drag.top + drag.y - event.clientY);
          }} onLostPointerCapture={() => { pointer.current = null; }}>
            <div className="atlas-zoom-layer" style={{ "--zoom": zoomLevels[zoom] } as CSSProperties}>
              <Diagram items={visible.map(node => ({ node, point: arrangement.points.get(node.id)!, status: status(node) }))} route={route}
                desktopHeight={arrangement.desktop.height} mobileHeight={arrangement.mobile.height}
                selected={activeMaterial ? "" : selected?.id ?? ""} onSelect={choose}
                edges={edges} edits={data.crossRelationEdits} relation={selectedRelation && conceptLinkId(selectedRelation)} onRelation={chooseRelation}
                materials={{ items: atlasMaterials.items, edges: atlasMaterials.edges, selected: activeMaterial?.key, status: importedStatus,
                  onSelect: (item, conceptId) => chooseMaterial(item.material.id, item.point.id, conceptId) }} />
            </div>
          </div>
          <div className="atlas-legend">
            <span><i />待验证先修</span><span><i className="verified-key" />已具备先修</span><span><i className="cross-key" />跨学科联系</span>
            <div className="atlas-zoom-controls" role="group" aria-label="画布缩放">
              <button type="button" aria-label="缩小" disabled={zoom === 0} onClick={() => updateURL({ zoom: String(zoom - 1) })}><Minus size={17} /></button>
              <button type="button" aria-label="适应画布" onClick={() => {
                scroll.current?.scrollTo(0, 0);
                updateURL({ zoom: "", x: "", y: "" });
              }}><Maximize size={16} /></button>
              <button type="button" aria-label="放大" disabled={zoom === zoomLevels.length - 1} onClick={() => updateURL({ zoom: String(zoom + 1) })}><Plus size={17} /></button>
            </div>
          </div>
          {atlasMaterials.items.length > 0 && <div className="atlas-material-pagination" aria-label="讲义节点分页">
            <button className="text-button" type="button" onClick={() => {
              const board = scroll.current;
              const id = materialNodeId(atlasMaterials.items[0].key);
              document.getElementById(id)?.focus({ preventScroll: true });
              if (board) revealNode(board, id);
            }}>定位讲义节点</button>
            <span>{materialMatches.length} 个{atlasMaterials.pageCount > 1 ? " · " + (atlasMaterials.page + 1) + "/" + atlasMaterials.pageCount : ""}</span>
            {atlasMaterials.pageCount > 1 && <div>
              <button className="secondary-button" type="button" disabled={atlasMaterials.page === 0}
                onClick={() => updateURL({ ...resetSelection, page: String(atlasMaterials.page - 1) })}>上一页</button>
              <button className="secondary-button" type="button" disabled={atlasMaterials.page + 1 >= atlasMaterials.pageCount}
                onClick={() => updateURL({ ...resetSelection, page: String(atlasMaterials.page + 1) })}>下一页</button>
            </div>}
          </div>}
          <details className="atlas-list"><summary>知识点文字列表 · {visible.length + atlasMaterials.items.length} 个</summary>
            <ul>{visible.map(node => <li key={node.id}>
              <button type="button" aria-pressed={!activeMaterial && node.id === selected?.id} onClick={() => choose(node)}>{node.name}<Status value={status(node)} /></button>
            </li>)}
            {atlasMaterials.items.map(item => <li key={item.key}>
              <button type="button" aria-pressed={item.key === activeMaterial?.key} onClick={() => chooseMaterial(item.material.id, item.point.id)}>
                {item.point.title}<Status value={importedStatus(item)} /></button>
            </li>)}</ul>
          </details>
        </> : <div className="atlas-no-results"><p>{scope === "imported" && !materials.length ? "还没有已发布的讲义。" : groups.size ? "匹配的课程均已收拢。" : "当前条件下没有知识点。"}</p>
          {scope === "imported" && !materials.length ? <Link className="secondary-button" href="/courses/import">导入学习材料</Link>
            : groups.size ? <button className="secondary-button" type="button" onClick={() => applyFilters({ fold: "" })}>展开全部</button>
            : <button className="secondary-button" type="button" onClick={() => applyFilters({ course: "", status: "", q: "", fold: "" })}>清除筛选</button>}</div>}
        {scope !== "imported" && <details className="atlas-list atlas-cross-list">
          <summary>跨学科关系 · {crossRelations.length + visibleAssociations.length} 条</summary>
          <ul>{crossRelations.map(link => <li key={conceptLinkId(link)}>
            <button type="button" aria-pressed={selectedRelation === link} onClick={() => chooseRelation(link)}>
              <span>{getConcept(link.from)!.name} → {getConcept(link.to)!.name}</span>
              <small>{relationKindLabel(relationEdit(data.crossRelationEdits, link)?.kind)}</small>
            </button>
          </li>)}
          {visibleAssociations.map(({ item, node }) => <li key={JSON.stringify([item.key, node.id])}>
            <button type="button" aria-pressed={activeMaterial?.key === item.key && bridge === node.id}
              onClick={() => chooseMaterial(item.material.id, item.point.id, node.id)}>
              <span>{node.name} ↔ {item.point.title}</span><small>已校对</small>
            </button>
          </li>)}</ul>
        </details>}
        {!!keyword && atlasMaterials.items.length > 0 && <details className="atlas-material-results" aria-label="讲义搜索结果">
          <summary>讲义搜索结果</summary>
          <MaterialReferenceList matches={atlasMaterials.items} status={importedStatus} />
          <Link className="text-button" href="/map?view=materials">浏览讲义图谱</Link>
        </details>}
      </section>
      {selectedRelation ? <CrossRelationDetails key={conceptLinkId(selectedRelation)} relation={selectedRelation}
        edit={relationEdit(data.crossRelationEdits, selectedRelation)}
        evidenceHref={lessonLink(getConcept(selectedRelation.to)!)}
        onSelect={choose} onClose={() => choose(getConcept(selectedRelation.to)!)} /> : activeMaterial ?
        <AtlasMaterialInspector item={activeMaterial} statusFor={importedStatus} bridge={bridge} returnMap={returnMap}
          diagnoses={materialDiagnosis.findings.filter(item => item.target.edition === activeReviewId)}
          hasReview={!!materialReviewSchedule(data.materialPractice?.[activeReviewId], records[activeReviewId])}
          onConcept={choose} onPoint={chooseMaterial} onClose={closeInspector} /> : selected && <aside className="atlas-inspector" aria-label="选中知识点">
        <div className="atlas-inspector-header">
          <p className="atlas-inspector-kicker"><Focus size={15} aria-hidden="true" />{selected.subject} · {courseNames[selected.course]}</p>
          <button className="text-button" type="button" onClick={closeInspector}>收起详情</button>
        </div>
        <div className="atlas-detail-title"><h2>{selected.name}</h2><Status value={status(selected)} /></div>
        <p className="atlas-description">{selected.description}</p>
        <AtlasReviewTiming dueAt={cards.find(card => card.node.id === selected.id)?.dueAt}
          reviewedAt={records[selected.id]?.history.at(-1)?.reviewedAt} now={now} />
        <div className="atlas-question"><p><Sparkles size={14} aria-hidden="true" />讲解问题</p>{selected.question}</div>
        <PrerequisiteGuide items={conceptPrerequisiteGuide(selected, status, data.crossRelationEdits)} />
        <h3>知识联系</h3>
        <div className="atlas-related">{related.map(({ node, upstream }) => {
          const cross = crossRelations.find(link => link.from === (upstream ? node.id : selected.id) && link.to === (upstream ? selected.id : node.id));
          return <button key={node.id} type="button" onClick={() => cross ? chooseRelation(cross) : choose(node)}>
            <span>{node.name}</span><small>{cross ? "跨学科" : upstream ? "前置" : "后续"}</small></button>;
        })}</div>
        <h3>讲义与证据</h3>
        <p className="atlas-empty">{lesson ? "大学物理 · " + lesson.number + " " + lesson.title : "高等数学 · 微积分基础 · 前置概念"}</p>
        {evidence.length ? <ul className="atlas-evidence">{evidence.map(step => {
          const index = evidenceSession?.steps.findIndex(item => item.id === step.id) ?? -1;
          const turn = evidenceSession && currentEvidenceTurn(selected, evidenceSession, step);
          const question = turn && stepNeedsExplanation(selected, step);
          const quote = turn && evidenceSession && (question ? turn.text :
            turn.assessment?.quote || listeningUserMessage(evidenceSession, turn, evidenceSession.messages.indexOf(turn))?.text);
          return <li key={step.id}><Link href={lessonLink(selected, step, turn?.id) ?? "/map"}>
            <strong>第 {index + 1} 步{question ? "的追问" : ""} · 版本 {step.revision}</strong>
            <span>{quote || step.text || step.formula}</span>
          </Link></li>;
        })}</ul> : <p className="atlas-empty">还没有与此节点对应的讲解记录。</p>}
        {findings.filter(item => conceptIncludes(selected, item.conceptId)).map(item => <Link key={item.href} className="text-button atlas-diagnostic-link" href={item.href}>
          {item.reportName} · 查看第 {item.line} 行
        </Link>)}
        {relatedMaterials.length > 0 && <section aria-label="相关导入讲义">
          <h3>相关导入讲义</h3>
          <MaterialReferenceList matches={relatedMaterials} />
        </section>}
        {status(selected) === "gap" && <Link className="text-button atlas-diagnostic-link"
          href={"/community?view=help&concept=" + encodeURIComponent(selected.id)}>在小组中求助</Link>}
        {destination && <Link className="primary-button atlas-learn" href={destination}><BookOpen size={16} aria-hidden="true" />去讲解</Link>}
        {historical && <Link className="secondary-button atlas-learn" href={historical}>为什么发明它？</Link>}
        {relatedLesson && <Link className="secondary-button atlas-learn" href={relatedLesson}>查看用到它的小节</Link>}
        {cards.some(card => card.node.id === selected.id) ? <Link className="secondary-button atlas-learn" href={reviewHref(selected.id)}>打开复习卡</Link> :
          <button type="button" className="secondary-button atlas-learn" onClick={() => {
            try { addReviews([selected]); setReviewNotice(""); }
            catch { setReviewNotice("复习卡保存失败，可以重试。"); }
          }}>加入复习</button>}
        {reviewNotice && <p className="atlas-empty" role="alert">{reviewNotice}</p>}
      </aside>}
    </div>
  </main>;
}
