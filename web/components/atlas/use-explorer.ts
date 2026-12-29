"use client";

import { useMemo, useState } from "react";
import { useHydrated } from "@/components/why/library";
import { useLearningMemory } from "@/lib/learning-agent/memory";
import { buildAtlas, placeAtlas } from "@/lib/knowledge-atlas/graph";
import { useAtlasAdjustments } from "@/lib/knowledge-atlas/adjustment-store";
import { atlasMatches, overviewAtlas, overviewScope, startingPoint } from "@/lib/knowledge-atlas/explore";
import { atlasSubjects, getAtlasTopic } from "@/lib/knowledge-atlas/topics";
import { studyDetails } from "@/lib/knowledge-atlas/study-options";
import { noFilters, type Filters } from "./directory";

type Options = { initialTopic?: string; checkedIds?: ReadonlySet<string> };
const emptyTrail = {back: [] as string[], forward: [] as string[]};

export function useAtlasExplorer({initialTopic, checkedIds}: Options) {
  const ready = useHydrated();
  const memory = useLearningMemory();
  const {settings, save} = useAtlasAdjustments();
  const atlas = useMemo(() => buildAtlas(memory, settings), [memory, settings]);
  const byId = useMemo(() => new Map(atlas.nodes.map(topic => [topic.id, topic])), [atlas]);
  const subjects = useMemo(() => atlasSubjects(atlas.nodes), [atlas]);
  const first = useMemo(() => startingPoint(atlas), [atlas]);
  const detailText = useMemo(() => new Map(memory.map(topic => [topic.topicId,
    [...new Set(topic.events.map(event => event.title)), ...studyDetails(topic).map(item => item.label + " " + item.body)].join(" ")])), [memory]);

  // Centering a suggested topic, typing a search or moving the exam cursor
  // does not count as a selection. Only explicit selections reveal related topics.
  const [choice, setChoice] = useState({id: initialTopic ?? "", active: Boolean(initialTopic)});
  const [filters, setFilters] = useState(noFilters);
  const [overview, setOverview] = useState(checkedIds !== undefined);
  const [expanded, setExpanded] = useState(false);
  const [trail, setTrail] = useState(emptyTrail);
  const {query, subject, status} = filters;
  const filtering = Boolean(query.trim() || subject || status !== "all");
  const {matches, best} = useMemo(() => atlasMatches(atlas, detailText, query, subject, status),
    [atlas, detailText, query, subject, status]);
  const resolved = choice.id && (byId.has(choice.id) ? choice.id : getAtlasTopic(choice.id, memory)?.id);
  const selected = resolved && matches.has(resolved) ? resolved : filtering ? best : first;
  const topic = selected ? byId.get(selected) : undefined;
  const current = memory.find(item => item.topicId === selected);
  const next = useMemo(() => atlas.nodes.filter(node => selected && node.parentIds.includes(selected)).map(node => node.id), [atlas, selected]);
  const active = useMemo(() => checkedIds ?? new Set(choice.active && resolved && resolved === selected ? [resolved] : []),
    [checkedIds, choice.active, resolved, selected]);
  const exam = checkedIds !== undefined;
  const scope = useMemo(() => overview ? overviewScope(atlas, matches, exam) : null, [overview, atlas, matches, exam]);
  const graph = useMemo(() => scope ? placeAtlas(overviewAtlas(scope, active), {packIsolated:true}) : null, [scope, active]);
  const showRelated = Boolean(selected && active.has(selected));

  function available(ids: string[]) {
    const visible = ids.filter(id => byId.has(id));
    while (visible.length && visible.at(-1) === selected) visible.pop();
    return visible;
  }
  const back = available(trail.back);
  const forward = available(trail.forward);

  function choose(id: string, reveal = true) {
    if (!matches.has(id)) setFilters(noFilters);
    setChoice({id, active:reveal});
  }
  function pick(id: string, toggle = false) {
    if (id !== selected && selected) setTrail({back:[...trail.back, selected].slice(-80), forward:[]});
    choose(id, !(toggle && active.has(id)));
  }
  function collapse() {
    setChoice(previous => ({...previous, active:false}));
  }
  function historyStep(reverse: boolean) {
    const id = (reverse ? back : forward).at(-1);
    if (!selected || !id) return;
    setTrail(reverse
      ? {back:back.slice(0,-1), forward:[...trail.forward, selected]}
      : {back:[...trail.back, selected], forward:forward.slice(0,-1)});
    choose(id);
  }
  function filter(value: Filters) {
    const reset = !value.query.trim() && !value.subject && value.status === "all";
    setChoice({id:reset ? selected ?? "" : "", active:false});
    setFilters(value);
  }
  function reset(id = "") {
    setChoice({id, active:Boolean(id)});
    setFilters(noFilters);
    setTrail(emptyTrail);
  }
  function afterRemoval(id: string) {
    const removed = byId.get(id);
    const nearby = removed && [...removed.parentIds, ...next, ...removed.relatedIds].find(other => matches.has(other));
    const fallback = nearby ?? [...matches].find(other => other !== id);
    if (!fallback) setFilters(noFilters);
    setChoice({id:fallback ?? "", active:false});
    setTrail({back:back.filter(other => other !== id), forward:forward.filter(other => other !== id)});
  }

  return {
    ready, atlas, byId, subjects, memory, settings, save, matches, filters, filtering, filter, reset,
    choice:choice.id, resolved, selected, topic, current, next, active, showRelated, checkedIds, graph,
    overview, setOverview, expanded, setExpanded, pick, collapse, afterRemoval,
    canBack:back.length > 0, canForward:forward.length > 0, historyStep,
  };
}

export type AtlasExplorer = ReturnType<typeof useAtlasExplorer>;
