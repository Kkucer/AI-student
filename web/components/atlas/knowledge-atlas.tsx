"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Search, X } from "lucide-react";
import { useLearningMemory } from "@/lib/learning-agent/memory";
import { buildAtlas, placeAtlas, statusNames, type Atlas } from "@/lib/knowledge-atlas/graph";
import { atlasSubjects, getAtlasTopic, type AtlasStatus } from "@/lib/knowledge-atlas/topics";
import { AtlasDiagram } from "./diagram";
import { Details } from "./details";
import { AtlasReorganizePanel } from "./reorganize-panel";
import { studyDetails } from "@/lib/knowledge-atlas/study-options";
import { AtlasImportPanel } from "./import-panel";
import "./atlas.css";

const states = Object.keys(statusNames) as AtlasStatus[];

type Filter = AtlasStatus | "all";
function searchGraph(atlas: Atlas, detailText: ReadonlyMap<string, string>, query: string, filter: Filter) {
  const search = query.trim().toLocaleLowerCase();
  const matches = new Set(atlas.nodes.filter(node => (filter === "all" || node.status === filter) &&
    (!search || `${node.title} ${node.subject} ${node.id} ${detailText.get(node.id) ?? ""}`.toLocaleLowerCase().includes(search))).map(node => node.id));
  const shown = new Set(matches);
  if (matches.size < atlas.nodes.length) {
    const byId = new Map(atlas.nodes.map(node => [node.id, node]));
    const todo = [...matches];
    while (todo.length) {
      for (const parent of byId.get(todo.pop()!)!.parentIds) {
        if (!shown.has(parent)) { shown.add(parent); todo.push(parent); }
      }
    }
  }
  const graph = placeAtlas({ nodes: atlas.nodes.filter(node => shown.has(node.id)), edges: atlas.edges.filter(edge => shown.has(edge.from) && shown.has(edge.to)) });
  return { matches, graph, includesContext: shown.size > matches.size };
}

export function KnowledgeAtlas({ initialTopic }: { initialTopic?: string }) {
  const memory = useLearningMemory();
  const atlas = useMemo(() => buildAtlas(memory), [memory]);
  const byId = useMemo(() => new Map(atlas.nodes.map(topic => [topic.id, topic])), [atlas]);
  const detailText = useMemo(() => new Map(memory.map(topic => [topic.topicId,
    [...new Set(topic.events.map(event => event.title)), ...studyDetails(topic).map(item => item.label + " " + item.body)].join(" ")])), [memory]);
  const [choice, setChoice] = useState(initialTopic ?? "");
  const subjects = useMemo(() => atlasSubjects(atlas.nodes), [atlas]);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [showContext, setShowContext] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const detail = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const { matches, graph, includesContext } = useMemo(() => searchGraph(atlas, detailText, query, filter), [atlas, detailText, query, filter]);
  const bandTops = new Map(graph.bands.map(band => [band.subject, band.top]));
  const resolved = getAtlasTopic(choice, memory)?.id;
  const selected = resolved && (matches.has(resolved) || (resolved === showContext && graph.nodes.some(node => node.id === resolved))) ? resolved : matches.values().next().value;
  const topic = selected ? byId.get(selected) : undefined;
  const next = atlas.nodes.filter(node => topic && node.parentIds.includes(topic.id)).map(node => node.id);
  const filtering = query.trim() !== "" || filter !== "all";
  const reset = () => { setQuery(""); setFilter("all"); setShowContext(null); };
  function jumpTo(top: number | undefined) {
    if (top === undefined) return;
    canvas.current?.scrollTo({top,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  }

  function pick(id: string, showDetails = false) {
    setChoice(id);
    setShowContext(id);
    if (showDetails && window.matchMedia("(max-width: 780px)").matches) {
      requestAnimationFrame(() => {
        detail.current?.focus({ preventScroll: true });
        detail.current?.scrollIntoView({ block: "start" });
      });
    }
  }
  function focusNode(id: string) {
    document.querySelector<HTMLButtonElement>(`.ka-node[data-topic="${CSS.escape(id)}"]`)?.focus();
  }
  function locate(id: string) {
    reset();
    setChoice(id);
    requestAnimationFrame(() => focusNode(id));
  }

  const unresolvedLink = choice !== "" && !resolved && !filtering;
  function locateSearchResult() { if (selected) focusNode(selected); }

  return <section className="ka-page wb-wrap" aria-labelledby="ka-title">
    <div className="ka-intro"><div><h1 id="ka-title">知识图谱</h1>{atlas.nodes.length > 0 && <p>点击学科定位，从左往右看先修顺序。</p>}</div>
      <div className="ka-intro-tools"><form role="search" className="ka-search" onSubmit={event => { event.preventDefault(); if (selected) locateSearchResult(); }}>
        <Search size={17} aria-hidden="true"/><input ref={search} type="search" disabled={!atlas.nodes.length} value={query} aria-label="搜索知识点" placeholder="搜索知识点" onChange={event => { setQuery(event.target.value); setShowContext(null); }}/>
        {query && <button type="button" onClick={() => { setQuery(""); search.current?.focus(); }} aria-label="清除搜索"><X size={15}/></button>}
      </form>
      <AtlasImportPanel onFinish={id => { reset(); setChoice(id); }}/>
      <AtlasReorganizePanel count={atlas.nodes.length} onApply={reset}/></div>
    </div>
    {!atlas.nodes.length ? <div className="ka-board" data-empty="true"><div className="ka-empty">
      <h2>还没有知识点</h2><Link className="wb-quiet-button" href="/learn">开始学习</Link>
    </div></div> : <>
    {unresolvedLink && <p className="ka-count" role="status">当前浏览器的图谱尚未收录「{choice}」。可以搜索已收录的知识点。</p>}
    <div className="ka-toolbar ka-subjects ka-jump" role="group" aria-label="跳转到学科">
      <button type="button" className="ka-filter" aria-controls="ka-map-canvas" disabled={!topic} onClick={() => jumpTo(0)}>图谱顶部</button>
      {subjects.map(name => <button type="button" key={name} className="ka-filter" aria-controls="ka-map-canvas"
        disabled={!bandTops.has(name)} onClick={() => jumpTo(bandTops.get(name))}>{name}</button>)}
    </div>
    <div className="ka-toolbar" role="group" aria-label="按学习状态筛选">
      <button type="button" className="ka-filter" aria-pressed={filter === "all"} onClick={() => { setFilter("all"); setShowContext(null); }}>全部状态</button>
      {states.map(state => <button type="button" key={state} className="ka-filter" data-status={state} aria-pressed={filter === state} onClick={() => { setFilter(filter === state ? "all" : state); setShowContext(null); }}>
        <i className="ka-dot" aria-hidden="true"/>{statusNames[state]}
      </button>)}
    </div>
    <div className="ka-board" data-empty={!topic}>
      {topic && selected ? <><AtlasDiagram graph={graph} selectedId={selected} matches={matches} onSelect={pick} scrollRef={canvas} scrollId="ka-map-canvas"/>
        <aside className="ka-details" ref={detail} id="ka-topic-details" tabIndex={-1} aria-labelledby="ka-topic-title">
          <Details topic={topic} memory={memory.find(item=>item.topicId===topic.id)} next={next} byId={byId} onLocate={locate} onReturn={() => locate(selected)}/>
        </aside></> : <div className="ka-empty" role="status"><Search size={24} strokeWidth={1.6} aria-hidden="true"/><h2>{query.trim() || filter === "all" ? "没有找到匹配的知识点" : "还没有「"+statusNames[filter]+"」的知识点"}</h2><button onClick={reset} type="button">查看全部知识点<Chevron/></button></div>}
    </div>
    <p className="ka-count" aria-live="polite">{filtering ? `匹配 ${matches.size} 个知识点${includesContext ? "，同时显示它们的前置知识" : ""}` : `共 ${atlas.nodes.length} 个知识点`}</p>
    </>}
  </section>;
}

function Chevron() { return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M2.5 8h10m-4-4 4 4-4 4"/></svg>; }
