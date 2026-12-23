"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, GitFork, Plus } from "lucide-react";
import { TopicCheck } from "./topic-check";
import { InlineMath } from "@/components/inline-math";
import { labelText } from "@/lib/markdown-math";
import { statusNames } from "@/lib/knowledge-atlas/graph";
import type { AtlasNode } from "@/lib/knowledge-atlas/topics";

const headings = { before: "前置知识", after: "后续知识", related: "相关知识" };
type Kind = keyof typeof headings;
type Group = { kind: Kind; ids: string[] };
type Props = {
  topic: AtlasNode;
  byId: ReadonlyMap<string, AtlasNode>;
  next: string[];
  retention?: number | null;
  onSelect: (id: string) => void;
  onHub: () => void;
  showRelated: boolean;
  checkedIds?: ReadonlySet<string>;
  onClear?: () => void;
  onConnect?: () => void;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function TopicHub({ topic, retention, onHub, checkedIds, showRelated, size, x, y }: Pick<Props, "topic" | "retention" | "onHub" | "checkedIds" | "showRelated"> & {
  size: number; x: number; y: number;
}) {
  const value = retention == null ? null : Math.round(retention * 100);
  const name = labelText(topic.title);
  return <button type="button" className="ka-hub" data-topic={topic.id} data-status={topic.status}
    title={name} aria-label={`${name}，${topic.subject}，${statusNames[topic.status]}`} aria-controls={checkedIds ? "exam-actions" : "ka-topic-details"}
    role={checkedIds ? "checkbox" : undefined} aria-checked={checkedIds?.has(topic.id)} aria-pressed={checkedIds ? undefined : showRelated}
    style={{ left: x, top: y, width: size, height: size }} onClick={onHub}>
    <svg viewBox="0 0 200 200" className="ka-halo" aria-hidden="true">
      <circle cx="100" cy="100" r="98" stroke="currentColor" strokeOpacity=".24" strokeWidth="2"/>
      {value !== null && <circle cx="100" cy="100" r="98" stroke="currentColor" strokeWidth="3"
        pathLength="100" strokeDasharray={`${value} 100`} strokeLinecap="round" transform="rotate(-90 100 100)"/>}
      <circle cx="100" cy="100" r="90" stroke="currentColor" strokeOpacity=".48"/>
    </svg>
    {checkedIds && <TopicCheck checked={checkedIds.has(topic.id)}/>}
    <span className="ka-hub-subject">{topic.subject}</span>
    <strong data-long={name.length > 7}><InlineMath text={topic.title}/></strong>
    <span className="ka-hub-status"><i className="ka-dot"/>{value === null ? statusNames[topic.status] : `保留 ${value}%`}</span>
  </button>;
}

function Neighbor({ node, onSelect, checkedIds }: { node: AtlasNode } & Pick<Props, "onSelect" | "checkedIds">) {
  const title = labelText(node.title);
  return <button type="button" className="ka-neighbor" data-topic={node.id} data-status={node.status}
    title={`${title} · ${node.subject} · ${statusNames[node.status]}`} aria-label={`${title}，${node.subject}，${statusNames[node.status]}`}
    role={checkedIds ? "checkbox" : undefined} aria-checked={checkedIds?.has(node.id)}
    onClick={() => onSelect(node.id)}>
    <span className="ka-node-title"><InlineMath text={node.title} compact/></span>
    <span className="ka-node-state"><i className="ka-dot"/>{statusNames[node.status]}</span>
    {checkedIds ? <TopicCheck checked={checkedIds.has(node.id)}/> : <ChevronRight size={14} aria-hidden="true"/>}
  </button>;
}

// Keep each branch in the same vertical order at both ends. The small arc
// between attachment points keeps arrows distinct on a many-to-one diagram.
function branchPath(x: number, y: number, cx: number, cy: number, radius: number, sign: number, incoming: boolean) {
  const dy = clamp((y - cy) * .32, -radius * .8, radius * .8);
  const hx = cx + sign * Math.sqrt(radius ** 2 - dy ** 2);
  const hy = cy + dy;
  const mid = (x + hx) / 2;
  return incoming
    ? `M${x} ${y} C${mid} ${y} ${mid} ${hy} ${hx} ${hy}`
    : `M${hx} ${hy} C${mid} ${hy} ${mid} ${y} ${x} ${y}`;
}

function Branches({ groups, width, height, cx, cy, diameter, sign, marker, byId, onSelect, checkedIds }: {
  groups: Group[]; width: number; height: number; cx: number; cy: number; diameter: number;
  sign: number; marker: string;
} & Pick<Props, "byId" | "onSelect" | "checkedIds">) {
  const [pages, setPages] = useState({ before: 0, after: 0, related: 0 });
  const padding = clamp(width * .045, 14, 52);
  const space = (sign === -1 ? cx : width - cx) - diameter / 2 - padding;
  const cardWidth = Math.floor(Math.min(space * .73, 208));
  const left = sign === -1 ? padding : width - padding - cardWidth;
  const cardHeight = 62;
  const header = 38;
  const gap = 18;
  const available = Math.max(groups.length, Math.floor((height - 34 - (header + gap) * groups.length) / (cardHeight + 12)));
  const counts = groups.map(({ids}, index) => {
    const sibling = groups[1 - index]?.ids.length ?? 0;
    const share = sibling ? Math.max(Math.floor(available / 2) + (index === 0 ? available % 2 : 0), available - sibling) : available;
    return Math.min(ids.length, share);
  });
  const count = counts.reduce((a, b) => a + b, 0);
  const rowGap = count > groups.length
    ? clamp((height * .68 - groups.length * (header + gap) - count * cardHeight) / (count - groups.length), 12, 44) : 0;
  const total = count * cardHeight + (count - groups.length) * rowGap + groups.length * header + (groups.length - 1) * gap;
  const top = Math.max(6, Math.min(height - total - 6, cy - (total + header) / 2));
  return groups.map(({ kind, ids }, index) => {
    const limit = counts[index];
    const lastPage = Math.ceil(ids.length / limit) - 1;
    const page = Math.min(pages[kind], lastPage);
    const idsShown = ids.slice(page * limit, page * limit + limit);
    const groupY = top + counts.slice(0, index).reduce((offset, n) =>
      offset + header + n * cardHeight + (n - 1) * rowGap + gap, 0);
    const changePage = (delta: number) => setPages({ ...pages, [kind]: page + delta });
    const name = headings[kind];
    return <div className="ka-branch" data-kind={kind} key={kind} role="group" aria-label={name}>
      <div className="ka-branch-title" style={{left, top: groupY, width: cardWidth}}>
        <h3>{name}</h3><small>{ids.length}</small>
        {lastPage > 0 && <span className="ka-pages">
          <button type="button" aria-label={`上一组${name}`} disabled={page === 0} onClick={() => changePage(-1)}><ChevronLeft size={14}/></button>
          <button type="button" aria-label={`下一组${name}`} disabled={page === lastPage} onClick={() => changePage(1)}><ChevronRight size={14}/></button>
        </span>}
      </div>
      {idsShown.map((id, i) => {
        const y = groupY + header + i * (cardHeight + rowGap);
        const x = sign === -1 ? left + cardWidth + 1 : left - 2;
        const d = branchPath(x, y + cardHeight / 2, cx, cy, diameter / 2 + 2, sign, kind === "before");
        return <div className="ka-branch-item" key={id}>
          <svg className="ka-branch-line" aria-hidden="true" width="100%" height="100%">
            <path d={d} markerEnd={kind === "related" ? undefined : `url(#${marker})`}/>
          </svg>
          <div className="ka-branch-card" style={{left, top: y, width: cardWidth, height: cardHeight}}>
            <Neighbor node={byId.get(id)!} onSelect={onSelect} checkedIds={checkedIds}/>
          </div>
        </div>;
      })}
    </div>;
  });
}

export function FocusMap({topic, byId, next, retention, onSelect, onHub, showRelated, checkedIds, onConnect, onClear}: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [{width, height}, setSize] = useState({width: 0, height: 0});
  const marker = useId().replace(/:/g, "");
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const {width, height} = entry.contentRect;
      setSize({width, height});
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  const before: Group[] = topic.parentIds.length ? [{kind:"before", ids:topic.parentIds}] : [];
  const after: Group[] = next.length ? [{kind:"after", ids:next}] : [];
  if (showRelated && topic.relatedIds.length) {
    const side = topic.parentIds.length < next.length ? before : after;
    side.push({kind:"related", ids:topic.relatedIds});
  }
  const both = Boolean(before.length && after.length);
  const alone = !before.length && !after.length;
  const compact = width < 500;
  const diameter = compact ? 144 : clamp(width * (both ? .24 : .29), 136, 202);
  const cx = width * (both || alone || compact ? .5 : before.length ? .69 : .31);
  const cy = alone ? height * .4 : height / 2;
  const layout = {width, height, cx, cy, diameter, marker, byId, onSelect, checkedIds};
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const keys = ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-topic]"));
    const index = nodes.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const target = event.key === "Home" ? 0 : event.key === "End" ? nodes.length - 1 : index + delta;
    nodes[clamp(target, 0, nodes.length - 1)].focus();
  }
  return <div ref={frame} className="ka-focus-map" data-compact={compact} data-alone={alone}
    id="ka-map-canvas" role="group" aria-label="当前知识点的关系图" onKeyDown={navigate}
    onClick={event => { if (event.target === event.currentTarget) onClear?.(); }}>
    {width > 0 && <>
      <svg className="ka-markers" width="0" height="0" aria-hidden="true">
        <defs><marker id={marker} markerWidth="9" markerHeight="9" refX="7.5" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M1 1 7 4.5 1 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
        </marker></defs>
      </svg>
      {!compact && <Branches key={topic.id + ":left"} groups={before} sign={-1} {...layout}/>}
      <TopicHub topic={topic} retention={retention} onHub={onHub} showRelated={showRelated} checkedIds={checkedIds} x={cx} y={cy} size={diameter}/>
      {!compact && <Branches key={topic.id + ":right"} groups={after} sign={1} {...layout}/>}
      {compact && [...before, ...after].map(group => <section key={group.kind} className="ka-small-group">
        <h3>{headings[group.kind]} <small>{group.ids.length}</small></h3>
        {group.ids.map(id => <Neighbor key={id} node={byId.get(id)!} onSelect={onSelect} checkedIds={checkedIds}/>)}
      </section>)}
      {alone && <div className="ka-alone">
        {topic.relatedIds.length > 0 ? <p>{checkedIds ? "勾选这个知识点后查看关联。" : "选中这个知识点后查看关联。"}</p>
          : <><strong>还没有建立关联</strong>
            {byId.size > 1 && onConnect ? <button type="button" onClick={onConnect}><Plus size={15}/>关联已有知识点</button>
              : !checkedIds && <p>继续学习或导入资料后，新的知识联系会显示在这里。</p>}</>}
      </div>}
    </>}
  </div>;
}

export function MapLegend({overview, related}: {overview: boolean; related: boolean}) {
  return <div className="ka-legend" aria-label="连线图例">
    <span><ArrowRight size={22} strokeWidth={1.5} aria-hidden="true"/>先修关系</span>
    {related && <span><i aria-hidden="true"/>相关知识</span>}
    {overview && <span><GitFork size={14} aria-hidden="true"/>按学科分区</span>}
  </div>;
}
