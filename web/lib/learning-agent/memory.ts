"use client";

import { useSyncExternalStore } from "react";
import { atlasReorganizationsKey, compatibleAtlasEdits, readAtlasReorganizations, type AtlasEdit } from "../knowledge-atlas/reorganize";
import { buildAtlas } from "../knowledge-atlas/graph";
import { atlasAdjustments } from "../knowledge-atlas/adjustment-store";
import type { AtlasCandidate } from "../knowledge-atlas/placement";
import { getTopic, type AtlasNode } from "../knowledge-atlas/topics";
import { readPrerequisiteMistakes } from "../whyboard/prerequisite-mistakes";
import { buildContext, clean, foldMemory, legacyEvents, normalizeEvent, record, type LearningEvent, type LearningInput, type TopicMemory } from "./state";
export type { LearningKind, LearningEvent, LearningInput, TopicMemory } from "./state";
export { statusLabel } from "./state";

export const learningEventPrefix = "whyboard:memory:v1:event:";
const sessionsKey = "whyboard:sessions:v1";
const conceptSessionsKey = "whyboard:concept:sessions:v1";
const change = "whyboard-learning-changed";
const empty: readonly TopicMemory[] = [];
const transient = new Map<string,LearningEvent>();
let cached: readonly TopicMemory[] = empty;
let invalidated = true;
let nextExpiry = Infinity;
let transientOnly = false;
let lastStamp = 0;
const parse = (text: string | null): unknown => {try {return text ? JSON.parse(text) : null;} catch {return null;}};

/** Separate keys make concurrent events from different tabs independent atomic writes. */
export function readEvents(storage: Storage | null): LearningEvent[] {
  const events = new Map<string,LearningEvent>();
  if (storage) {
    for (let i=0; i<storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(learningEventPrefix)) continue;
      const event = normalizeEvent(parse(storage.getItem(key)));
      if (event) events.set(key,event);
    }
    for (const event of legacyEvents(parse(storage.getItem(sessionsKey)))) {
      events.set(event.id,event);
      const desk = parse(storage.getItem(`whyboard:desk:v1:${event.sessionId}`));
      if (!record(desk) || !Array.isArray(desk.messages)) continue;
      const messages = desk.messages;
      for (let index=0; index<messages.length; index++) {
        const question = messages[index], answer = messages[index+1];
        if (!record(question) || question.role!=="user" || !record(answer) || answer.role!=="assistant") continue;
        const detail = clean(question.content,600), evidence = clean(answer.content,650);
        if (!detail || !evidence) continue;
        // New learning records supersede the projected copy of the older chat transcript.
        if ([...events.values()].some(e=>!e.legacy && e.kind==="question" && e.sessionId===event.sessionId && (e.detail || "").includes(detail))) continue;
        const id = `legacy-chat:${event.sessionId}:${index}`;
        events.set(id,{...event,id,kind:"question",detail,evidence,at:event.at-1});
      }
    }
    for (const event of legacyEvents(parse(storage.getItem(conceptSessionsKey)), "concept")) events.set(event.id,event);
  }
  for (const [key,event] of transient) events.set(key,event);
  return [...events.values()];
}
function snapshot(): readonly TopicMemory[] {
  if (typeof window==="undefined") return empty;
  if (!invalidated && Date.now()<nextExpiry) return cached;
  let rows: LearningEvent[];
  try { rows=readEvents(window.localStorage); }
  catch { rows=readEvents(null); }
  const now=Date.now();
  cached=foldMemory(rows,now,atlasReorganizations().flat());
  nextExpiry=cached.reduce((earliest,topic)=>topic.dueAt && topic.dueAt>now ? Math.min(earliest,topic.dueAt) : earliest,Infinity);
  if (cached.some(topic=>topic.memory || topic.tracks?.some(track=>track.retention!==null))) nextExpiry=Math.min(nextExpiry,now+60_000);
  invalidated=false;
  return cached;
}
function subscribe(notify:()=>void) {
  const refresh = () => { invalidated=true; notify(); };
  const storageChanged = (event:StorageEvent) => {
    if (!event.key || event.key.startsWith(learningEventPrefix) || event.key===atlasReorganizationsKey || event.key===sessionsKey || event.key===conceptSessionsKey || event.key.startsWith("whyboard:desk:v1:")) refresh();
  };
  const clock = window.setInterval(()=>{ if (Date.now()>=nextExpiry) refresh(); },15_000);
  window.addEventListener("storage",storageChanged);
  window.addEventListener(change,refresh);
  window.addEventListener("whyboard-saved",refresh);
  window.addEventListener("focus",refresh);
  // Re-entering the atlas after a different tab saved a record must rescan local storage.
  refresh();
  return ()=>{clearInterval(clock);window.removeEventListener("storage",storageChanged);window.removeEventListener(change,refresh);
    window.removeEventListener("whyboard-saved",refresh);window.removeEventListener("focus",refresh);};
}
export function useLearningMemory(): readonly TopicMemory[] { return useSyncExternalStore(subscribe,snapshot,()=>empty); }
export function readLearningMemory(){invalidated=true;return snapshot();}
function atlasReorganizations() {
  try { return readAtlasReorganizations(parse(window.localStorage.getItem(atlasReorganizationsKey))); }
  catch { return []; }
}
const reorganizationCount = () => atlasReorganizations().length;
export function useAtlasReorganizationCount() { return useSyncExternalStore(subscribe,reorganizationCount,()=>0); }
function saveReorganizations(history: AtlasEdit[][]) {
  window.localStorage.setItem(atlasReorganizationsKey, JSON.stringify(history));
  invalidated = true;
  window.dispatchEvent(new Event(change));
}
export function applyAtlasReorganization(edits: AtlasEdit[]) {
  if (!edits.length || !compatibleAtlasEdits(edits) || edits.some(edit => !edit.to)) throw new Error("Invalid atlas edits");
  saveReorganizations([...atlasReorganizations(), edits]);
}
export function undoAtlasReorganization() {
  saveReorganizations(atlasReorganizations().slice(0,-1));
}
export function memoryIsTemporary() { return transientOnly; }
export function canonicalTopicId(id: string, title?: string):string {
  const known = getTopic(id);
  if (known) return known.id;
  const rows = snapshot();
  const direct = rows.find(item=>item.topicId===id || item.aliasIds?.includes(id));
  if (direct || id.startsWith("atlas-")) return direct?.topicId ?? id;
  return getTopic(title)?.id || rows.find(item=>title && item.title===title)?.topicId || clean(id,200) || clean(title,180);
}
function storeLearning(input:LearningInput):boolean {
  if (typeof window==="undefined") return false;
  invalidated=true;
  const at=Math.max(Date.now(),lastStamp+1);
  const id=input.id || globalThis.crypto.randomUUID();
  const event=normalizeEvent({...input,topicId:input.studyFocus?.originalTopicId ?? input.atlas?.topicId ?? (input.sessionId ? input.topicId : canonicalTopicId(input.topicId,input.title)),id,at});
  if (!event) return false;
  const key=learningEventPrefix+JSON.stringify([event.topicId,event.id]);
  let prior = transient.get(key);
  let next = event;
  const enrich = (previous: LearningEvent) => {
    if (previous.kind !== "question" || previous.reviewAnswer || event.kind !== "question" || !event.reviewAnswer) return false;
    next = {...previous, reviewAnswer:event.reviewAnswer, evidence:event.evidence || previous.evidence};
    return true;
  };
  try {
    const storage=window.localStorage;
    prior ??= normalizeEvent(parse(storage.getItem(key))) ?? undefined;
    if (prior && !enrich(prior)) return false;
    storage.setItem(key,JSON.stringify(next));
    transient.delete(key);
  } catch {
    if (prior && !enrich(prior)) return false;
    transient.set(key,next); transientOnly=true;
  }
  lastStamp=at;
  invalidated=true;
  return true;
}
export function recordLearning(input:LearningInput):void {
  if (storeLearning(input)) window.dispatchEvent(new Event(change));
}
export function recordLearningBatch(inputs:readonly LearningInput[]):void {
  let changed = false;
  for (const input of inputs) if (storeLearning(input)) changed = true;
  if (changed) window.dispatchEvent(new Event(change));
}
function atlasCandidate(node: AtlasNode): AtlasCandidate {
  return {id:clean(node.id,200),title:clean(node.title,180),subject:clean(node.subject,80),
    summary:clean(node.summary,180).replace(/\p{Cc}/gu," ").trim()};
}

export function atlasContext(): AtlasCandidate[] {
  invalidated=true;
  return buildAtlas(snapshot(), atlasAdjustments()).nodes.map(atlasCandidate).filter(node=>!node.id.startsWith("pending-"));
}

function prerequisiteNodes(topicId:string): AtlasNode[] {
  invalidated=true;
  const rows=snapshot();
  const current=canonicalTopicId(topicId);
  const nodes=new Map(buildAtlas(rows, atlasAdjustments()).nodes.map(node=>[node.id,node]));
  const queue=[...(nodes.get(current)?.parentIds ?? [])];
  const seen=new Set([current]);
  const prerequisites:AtlasNode[]=[];
  for (const id of queue) {
    const node=nodes.get(id);
    if (!node || seen.has(id)) continue;
    seen.add(id);
    prerequisites.push(node);
    queue.push(...node.parentIds);
  }
  return prerequisites;
}

export function prerequisiteContext(topicId:string): AtlasCandidate[] {
  return prerequisiteNodes(topicId).map(atlasCandidate);
}

export function recordPrerequisiteMistakes(
  value:unknown, submitted:string,
  origin:Pick<LearningInput,"topicId"|"title"|"sessionId"|"stepId"|"stepTitle"|"stepNumber"> & {attemptId:string},
):void {
  if (!Array.isArray(value) || !value.length) return;
  const nodes=new Map(prerequisiteNodes(origin.topicId).map(node=>[node.id,node]));
  const issues=readPrerequisiteMistakes(value,submitted,[...nodes.values()]);
  for (const issue of issues) {
    const node=nodes.get(issue.topicId)!;
    recordLearning({
      topicId:node.id,title:node.title,subject:node.subject,source:node.source,mode:node.mode,kind:"mistake",
      id:"prerequisite:"+origin.attemptId,attemptId:origin.attemptId,sessionId:origin.sessionId,
      stepId:origin.stepId,stepTitle:origin.stepTitle,stepNumber:origin.stepNumber,
      detail:"在「"+origin.title+"」中用到「"+node.title+"」时写错了。"+issue.feedback,
      evidence:issue.quote,reviewPrompt:issue.prompt,reviewAnswer:issue.reference,
    });
  }
}

export function memoryContext(topicId?:string,title?:string):string {
  invalidated=true;
  return buildContext(snapshot(),topicId,title);
}
