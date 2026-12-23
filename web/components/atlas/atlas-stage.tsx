"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, Expand, Network, Orbit, Search, Shrink } from "lucide-react";
import { AtlasDiagram } from "./diagram";
import { Details } from "./details";
import { Directory, noFilters } from "./directory";
import { FocusMap, MapLegend } from "./focus-map";
import type { AtlasExplorer } from "./use-explorer";
import "./atlas.css";
import "./library.css";

type Props = { view: AtlasExplorer } & (
  | { onEdit: (action: "remove" | "relations") => void; exam?: undefined }
  | { exam: { setScope: (ids: ReadonlySet<string>, include: boolean) => void; actions: ReactNode }; onEdit?: undefined }
);

export function AtlasStage({view, exam, onEdit}: Props) {
  const {atlas, subjects, byId, topic, selected, next, current, matches, graph, checkedIds, showRelated, overview,
    setOverview, expanded, setExpanded, historyStep, pick, collapse} = view;
  const detail = useRef<HTMLElement>(null);
  const center = useRef<HTMLDivElement>(null);
  const showLegend = graph ? graph.edges.some(edge => edge.kind === "related") : showRelated && Boolean(topic?.relatedIds.length);

  useEffect(() => {
    if (!expanded) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setExpanded(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expanded, setExpanded]);

  function focusNode() {
    requestAnimationFrame(() => center.current?.querySelector<HTMLButtonElement>('.ka-hub, .ka-node[tabindex="0"]')?.focus());
  }
  function inspect() {
    setExpanded(false);
    requestAnimationFrame(() => {
      detail.current?.focus({preventScroll:true});
      detail.current?.scrollIntoView({block:"nearest"});
    });
  }
  function activate(id: string, showDetails = false) {
    pick(id, true);
    if (exam && checkedIds) exam.setScope(new Set([id]), !checkedIds.has(id));
    else if (showDetails && window.matchMedia("(max-width: 780px)").matches) inspect();
  }
  function locate() {
    if (!selected) return;
    pick(selected);
    focusNode();
  }

  return <div className="ka-stage" data-expanded={expanded} data-empty={!topic} data-exam={Boolean(exam)}>
    <Directory nodes={atlas.nodes} subjects={subjects} filters={view.filters} matches={matches} selected={selected}
      active={showRelated} checkedIds={checkedIds} onBulk={include => exam?.setScope(matches, include)}
      onFilter={view.filter} onSelect={id => activate(id, true)} onLocate={locate}/>
    {!topic ? <div className="ka-empty" role="status">
      <Search size={28} strokeWidth={1.5}/><h2>没有找到匹配的知识点</h2>
      <button type="button" onClick={() => { setExpanded(false); view.filter(noFilters); }}>查看全部知识点<ChevronRight size={15}/></button>
    </div> : <div ref={center} className="ka-center"
      onKeyDown={event => { if (event.key === "Escape" && !expanded && !exam) collapse(); }}>
      <div className="ka-view-tools">
        <div className="ka-views" role="group" aria-label="图谱视图">
          <button type="button" aria-pressed={!overview} onClick={() => setOverview(false)}><Orbit size={15}/>关系图</button>
          <button type="button" aria-pressed={overview} onClick={() => setOverview(true)}><Network size={15}/>全图</button>
        </div>
        <div className="ka-nav-tools">
          <button type="button" aria-label="上一个知识点" title="上一个知识点" onClick={() => historyStep(true)} disabled={!view.canBack}><ArrowLeft size={17}/></button>
          <button type="button" aria-label="下一个知识点" title="下一个知识点" onClick={() => historyStep(false)} disabled={!view.canForward}><ArrowRight size={17}/></button>
          <button type="button" aria-label={expanded ? "收起画布" : "展开画布"} title={expanded ? "收起画布 (Esc)" : "展开画布"}
            aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? <Shrink size={17}/> : <Expand size={17}/>}</button>
        </div>
      </div>
      {graph ? <AtlasDiagram graph={graph} selectedId={topic.id} active={view.active} checkedIds={checkedIds}
        matches={matches} onSelect={activate} onMove={id => pick(id)} onClear={exam ? undefined : collapse}/>
        : <FocusMap topic={topic} byId={byId} next={next} retention={current?.retention} showRelated={showRelated}
          checkedIds={checkedIds} onSelect={id => { activate(id); focusNode(); }}
          onHub={() => activate(topic.id, true)} onClear={exam ? undefined : collapse}
          onConnect={onEdit && (() => onEdit("relations"))}/>}
      <footer className="ka-map-footer">
        <MapLegend overview={overview} related={showLegend}/>
        {graph && graph.nodes.length > matches.size && <small>含前置知识</small>}
        {expanded && <button type="button" onClick={inspect}>{exam ? "考试范围" : "知识点详情"}<ChevronRight size={14}/></button>}
      </footer>
    </div>}
    {exam ? <aside className="ka-details ex-actions" id="exam-actions" ref={detail} tabIndex={-1} aria-label="考试操作">
      {exam.actions}
    </aside> : topic && <aside className="ka-details" key={topic.id} ref={detail} id="ka-topic-details" tabIndex={-1} aria-labelledby="ka-topic-title">
      <Details topic={topic} memory={current} next={next} byId={byId} showRelated={showRelated}
        onLocate={id => { pick(id); focusNode(); }} onReturn={focusNode} onEdit={onEdit}/>
    </aside>}
  </div>;
}
