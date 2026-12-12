"use client";

import { memo, useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ArrowLeft, ArrowRight, Check, MoveHorizontal } from "lucide-react";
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

type DiagramProps = { graph: PlacedAtlas; scrollId?:string; scrollRef?:RefObject<HTMLDivElement|null> } & (
  | { selectedId:string; matches:Set<string>; onSelect:(id:string,showDetails?:boolean)=>void }
  | { checkedIds:ReadonlySet<string>; onToggle:(id:string)=>void }
);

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
  const picker="checkedIds" in props;
  const [cursor,setCursor]=useState("");
  const selectedId = picker
    ? (graph.nodes.some(node=>node.id===cursor) ? cursor : graph.nodes[0]?.id ?? "")
    : props.selectedId;
  const internalScroll = useRef<HTMLDivElement>(null);
  const scroll = props.scrollRef ?? internalScroll;
  const selectedNode=graph.nodes.find(node=>node.id===selectedId);
  const selectedX=selectedNode?.x;
  const selectedY=selectedNode?.y;
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [canPan, setCanPan] = useState({ left: false, right: false });
  const arrowId = useId().replace(/:/g, "");
  useEffect(() => {
    const frame = scroll.current;
    if (!frame) return;
    const update = () => {
      const left = frame.scrollLeft > 2;
      const right = frame.scrollLeft + frame.clientWidth < frame.scrollWidth - 2;
      setCanPan(old => old.left === left && old.right === right ? old : { left, right });
    };
    const resize = new ResizeObserver(update);
    resize.observe(frame);
    update();
    frame.addEventListener("scroll", update, { passive: true });
    return () => { resize.disconnect(); frame.removeEventListener("scroll", update); };
  }, [graph.width,scroll]);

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
  }, [selectedId, selectedX, selectedY, scroll]);

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, node: PlacedNode) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = spatialNeighbor(graph.nodes, node, event.key);
    if (next) {
      if (picker) setCursor(next.id);
      else props.onSelect(next.id);
      buttons.current.get(next.id)?.focus({ preventScroll: true });
    }
  };
  function pan(direction: number) {
    scroll.current?.scrollBy({ left: direction * 220, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  return <div className="ka-plot-column">
    <div className="ka-plot-heading"><span><MoveHorizontal size={16} aria-hidden="true"/>先修顺序</span><div className="ka-edge-legend" aria-label="连线图例"><span><i/>先修关系</span><span><i className="ka-dashed"/>相关知识</span><span><i className="ka-cross-subject"/>跨学科</span></div></div>
    <div className="ka-scroll" id={props.scrollId} ref={scroll} role="group" aria-label="知识图谱画布，方向键可在节点之间移动">
      <div className="ka-plane" style={{ width: graph.width, height: graph.height }}>
        {graph.bands.map(band => <div key={band.subject} className="ka-band" style={{top:band.top,height:band.bottom-band.top}} data-subject={band.subject}>
          <h2>{band.subject}</h2>
        </div>)}
        <svg width={graph.width} height={graph.height} className="ka-lines" aria-hidden="true" focusable="false">
          <defs>{["ordinary", "selected"].map(kind => <marker id={`${arrowId}-${kind}`} key={kind} markerWidth="7" markerHeight="7" refX="6.5" refY="3.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 1 L 5.5 3.5 L 1 6" fill="none" stroke={kind === "selected" ? "var(--ka-accent)" : "var(--ka-wire)"} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></marker>)}</defs>
          {graph.edges.map(edge => <AtlasWire key={JSON.stringify([edge.from, edge.to])}
            edge={edge} active={edge.from === selectedId || edge.to === selectedId} arrowId={arrowId}/>)}
        </svg>
        {graph.nodes.map(node => <button type="button" key={node.id} ref={el => { if (el) buttons.current.set(node.id, el); else buttons.current.delete(node.id); }}
          className="ka-node" data-topic={node.id} data-subject={node.subject} data-status={node.status}
          data-picker={picker} data-context={!picker && !props.matches.has(node.id)}
          style={{ left: node.x, top: node.y, width: nodeSize.width, height: nodeSize.height }}
          aria-label={node.title+"，"+node.subject+"，"+statusNames[node.status]}
          role={picker ? "checkbox" : undefined} aria-checked={picker ? props.checkedIds.has(node.id) : undefined}
          aria-controls={picker ? undefined : "ka-topic-details"} aria-pressed={picker ? undefined : selectedId===node.id}
          tabIndex={selectedId === node.id ? 0 : -1} title={`${node.title} · ${statusNames[node.status]}`}
          onClick={()=>{
            if (picker) {setCursor(node.id);props.onToggle(node.id);}
            else props.onSelect(node.id,true);
          }} onKeyDown={event=>navigate(event,node)}>
            <span className="ka-node-title">{node.title}</span><span className="ka-node-state"><i className="ka-dot" aria-hidden="true"/>{statusNames[node.status]}</span>
            {picker && <span className="ka-tick" aria-hidden="true">{props.checkedIds.has(node.id) && <Check size={12} strokeWidth={3}/>}</span>}
        </button>)}
      </div>
    </div>
    {(canPan.left || canPan.right) && <div className="ka-pan"><span>可左右移动图谱</span><button type="button" onClick={() => pan(-1)} disabled={!canPan.left} aria-label="向左移动图谱"><ArrowLeft size={17}/></button><button type="button" onClick={() => pan(1)} disabled={!canPan.right} aria-label="向右移动图谱"><ArrowRight size={17}/></button></div>}
  </div>;
}
