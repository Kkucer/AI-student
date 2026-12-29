"use client";

import { InlineMath } from "@/components/inline-math";
import { memo, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, Minus, Plus, Scaling } from "lucide-react";
import { TopicCheck } from "./topic-check";
import { labelText } from "@/lib/markdown-math";
import { nodeSize, statusNames, type PlacedAtlas, type PlacedNode } from "@/lib/knowledge-atlas/graph";

function spatialNeighbor(nodes: PlacedNode[], node: PlacedNode, key: string) {
  if (key === "Home") return nodes[0];
  if (key === "End") return nodes[nodes.length - 1];
  const horizontal = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  let best: PlacedNode | undefined;
  let min = Infinity;
  for (const candidate of nodes) {
    const dx = candidate.x - node.x;
    const dy = candidate.y - node.y;
    const lead = horizontal ? dx : dy;
    if (lead * sign <= 0) continue;
    const score = Math.abs(lead) + Math.abs(horizontal ? dy : dx) * 2;
    if (score < min) { best = candidate; min = score; }
  }
  return best;
}

type DiagramProps = {
  graph: PlacedAtlas;
  selectedId: string;
  active: ReadonlySet<string>;
  matches: ReadonlySet<string>;
  checkedIds?: ReadonlySet<string>;
  onSelect: (id: string, showDetails?: boolean) => void;
  onMove: (id: string) => void;
  onClear?: () => void;
};

const AtlasWire = memo(function AtlasWire({ edge, active, arrowId }: {
  edge: PlacedAtlas["edges"][number];
  active: boolean;
  arrowId: string;
}) {
  return <path d={edge.path} data-kind={edge.kind} data-from={edge.from} data-to={edge.to}
    data-cross-subject={edge.crossSubject} data-selected={active} className="ka-wire"
    markerEnd={edge.kind === "prerequisite" ? `url(#${arrowId}-${active ? "selected" : "ordinary"})` : undefined}/>;
});

export function AtlasDiagram(props:DiagramProps) {
  const {graph}=props;
  const picker = props.checkedIds !== undefined;
  const [manualZoom, setZoom] = useState<number | null>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  const fit = frameWidth ? Math.max(55, Math.min(100, Math.floor(100 * frameWidth / graph.width))) : 100;
  const zoom = manualZoom ?? fit;
  const selectedId = graph.nodes.some(node => node.id === props.selectedId) ? props.selectedId : graph.nodes[0]?.id;
  const scroll = useRef<HTMLDivElement>(null);
  const selectedNode=graph.nodes.find(node=>node.id===selectedId);
  const focused = props.active.size > 0 && graph.nodes.some(node => props.active.has(node.id));
  const selectedX=selectedNode?.x;
  const selectedY=selectedNode?.y;
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [canPan, setCanPan] = useState({ left: false, right: false });
  const arrowId = useId().replace(/:/g, "");
  useEffect(() => {
    const frame = scroll.current;
    if (!frame) return;
    const update = () => {
      setFrameWidth(frame.clientWidth);
      const left = frame.scrollLeft > 2;
      const right = frame.scrollLeft + frame.clientWidth < frame.scrollWidth - 2;
      setCanPan(old => old.left === left && old.right === right ? old : { left, right });
    };
    const resize = new ResizeObserver(update);
    resize.observe(frame);
    update();
    frame.addEventListener("scroll", update, { passive: true });
    return () => { resize.disconnect(); frame.removeEventListener("scroll", update); };
  }, [graph.width, zoom]);

  useEffect(() => {
    // Status updates leave the viewport where the user last scrolled.
    if (selectedX===undefined || selectedY===undefined) return;
    const frame = scroll.current;
    const button = buttons.current.get(selectedId);
    if (!frame || !button) return;
    const view = frame.getBoundingClientRect();
    const node = button.getBoundingClientRect();
    let left = 0;
    let top = 0;
    if (node.left < view.left + 10) left = node.left - view.left - 16;
    if (node.right > view.right - 10) left = node.right - view.right + 16;
    if (node.top < view.top + 10) top = node.top - view.top - 16;
    if (node.bottom > view.bottom - 10) top = node.bottom - view.bottom + 16;
    if (left || top) frame.scrollBy({ left, top, behavior: "instant" });
  }, [selectedId, selectedX, selectedY, zoom]);

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, node: PlacedNode) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = spatialNeighbor(graph.nodes, node, event.key);
    if (next) {
      props.onMove(next.id);
      buttons.current.get(next.id)?.focus({ preventScroll: true });
    }
  };
  function pan(direction: number) {
    scroll.current?.scrollBy({ left: direction * 220, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  const layers: Record<"secondary" | "primary" | "selectedSecondary" | "selectedPrimary", ReactElement[]> = {
    secondary: [], primary: [], selectedSecondary: [], selectedPrimary: [],
  };
  for (const edge of graph.edges) {
    const active = props.active.has(edge.from) || props.active.has(edge.to);
    const layer = active ? (edge.primary ? layers.selectedPrimary : layers.selectedSecondary)
      : (edge.primary ? layers.primary : layers.secondary);
    layer.push(<AtlasWire key={JSON.stringify([edge.from, edge.to])} edge={edge} active={active} arrowId={arrowId}/>);
  }
  return <div className="ka-plot-column">
    <div className="ka-overview-tools">
        <label><select aria-label="跳转到学科" value="" onChange={event => {
          const top = Number(event.target.value) * zoom / 100;
          scroll.current?.scrollTo({top, left:0, behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
        }}>
          <option value="" disabled>跳转到学科</option>
          <option value="0">图谱顶部</option>
          {graph.bands.map(band => <option key={band.subject} value={band.top}>{band.subject}</option>)}
        </select><ChevronDown size={13}/></label>
        <div className="ka-zoom">
          <button type="button" onClick={() => setZoom(null)} aria-label="适应宽度" title="适应宽度" aria-pressed={manualZoom === null}><Scaling size={15}/></button>
          <button type="button" onClick={() => setZoom(Math.max(55,zoom-15))} disabled={zoom <= 55} aria-label="缩小全图"><Minus size={15}/></button>
          <button type="button" onClick={() => setZoom(100)} title="还原缩放" aria-label="还原缩放">{zoom}%</button>
          <button type="button" onClick={() => setZoom(Math.min(145,zoom+15))} disabled={zoom >= 145} aria-label="放大全图"><Plus size={15}/></button>
        </div>
    </div>
    <div className="ka-scroll" id="ka-map-canvas" onClick={event => {
      if (!(event.target as Element).closest(".ka-node")) props.onClear?.();
    }} ref={scroll} role="group" aria-label="知识图谱画布，方向键可在节点之间移动">
      <div className="ka-plane" data-small={zoom < 83} style={{ width: graph.width, height: graph.height, zoom: zoom / 100 }}>
        {graph.bands.map(band => <div key={band.subject} className="ka-band" style={{top:band.top,height:band.bottom-band.top}} data-subject={band.subject}>
          <h2>{band.subject}</h2>
        </div>)}
        <svg width={graph.width} height={graph.height} className="ka-lines" data-focused={focused} aria-hidden="true" focusable="false">
          <defs>{["ordinary", "selected"].map(kind => <marker id={`${arrowId}-${kind}`} key={kind} markerWidth="7" markerHeight="7" refX="6.5" refY="3.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 1 L 5.5 3.5 L 1 6" fill="none" stroke={kind === "selected" ? "var(--ka-accent)" : "var(--ka-wire)"} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></marker>)}</defs>
          <g className="ka-wires-secondary">{layers.secondary}</g>
          <g className="ka-wires-primary">{layers.primary}</g>
          <g className="ka-wires-secondary" data-active="true">{layers.selectedSecondary}</g>
          <g className="ka-wires-primary" data-active="true">{layers.selectedPrimary}</g>
        </svg>
        {graph.nodes.map(node => <button type="button" key={node.id} ref={el => { if (el) buttons.current.set(node.id, el); else buttons.current.delete(node.id); }}
          className="ka-node" data-topic={node.id} data-subject={node.subject} data-status={node.status}
          data-picker={picker} data-context={!props.matches.has(node.id)} data-cursor={node.id === selectedId}
          style={{ left: node.x, top: node.y, width: nodeSize.width, height: nodeSize.height }}
          aria-label={labelText(node.title)+"，"+node.subject+"，"+statusNames[node.status]}
          role={picker ? "checkbox" : undefined} aria-checked={props.checkedIds?.has(node.id)}
          aria-controls={picker ? "exam-actions" : "ka-topic-details"} aria-pressed={picker ? undefined : props.active.has(node.id)}
          tabIndex={selectedId === node.id ? 0 : -1} title={`${labelText(node.title)} · ${statusNames[node.status]}`}
          onClick={() => props.onSelect(node.id, true)} onKeyDown={event=>navigate(event,node)}>
            <span className="ka-node-title"><InlineMath text={node.title} compact/></span><span className="ka-node-state"><i className="ka-dot" aria-hidden="true"/>{statusNames[node.status]}</span>
            {props.checkedIds && <TopicCheck checked={props.checkedIds.has(node.id)}/>}
        </button>)}
      </div>
    </div>
    {(canPan.left || canPan.right) && <div className="ka-pan"><span>可左右移动图谱</span><button type="button" onClick={() => pan(-1)} disabled={!canPan.left} aria-label="向左移动图谱"><ArrowLeft size={17}/></button><button type="button" onClick={() => pan(1)} disabled={!canPan.right} aria-label="向右移动图谱"><ArrowRight size={17}/></button></div>}
  </div>;
}
