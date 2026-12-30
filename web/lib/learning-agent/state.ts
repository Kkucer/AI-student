import { readStudyFocus, type StudyDetail, type StudyFocus } from "../knowledge-atlas/study-focus";
import { movedDetail } from "../knowledge-atlas/study-options";
import type { AtlasEdit } from "../knowledge-atlas/reorganize";
import { readAtlasPlacement, type AtlasPlacement } from "../knowledge-atlas/placement";
import { readTopicDetails, type TopicDetail } from "../knowledge-atlas/topic-details";
import { getTopic, otherSubject, standardSubject, type AtlasMode, type AtlasSource, type AtlasStatus } from "../knowledge-atlas/topics";

import { retentionAt, reviewAt, updateMemory, type MemoryEstimate, type MemoryEvidence } from "./forgetting";

export type LearningKind = "reading" | "imported" | "opened" | "learned" | "mistake" | "question" | "hint" | "solution" | "step-pass" | "review-pass" | "review-retry" | "review-self-complete" | "exam-mistake" | "exam-corrected";
export type HintAction = "method" | "path" | "peek";
export type RecallQuality = "partial" | "basic" | "strong";
export interface LearningInput {
  topicId: string;
  title: string;
  kind: LearningKind;
  source: AtlasSource;
  id?: string;
  detail?: string;
  summary?: string;
  materialName?: string;
  topicDetails?: TopicDetail[];
  studyFocus?: StudyFocus;
  evidence?: string;
  sessionId?: string;
  stepId?: string;
  stepTitle?: string;
  stepNumber?: number;
  hintAction?: HintAction;
  assessment?: "read" | "recall";
  attemptId?: string;
  reviewOf?: string;
  assisted?: boolean;
  quality?: RecallQuality;
  reviewPrompt?: string;
  reviewAnswer?: string;
  parentIds?: string[];
  atlas?: AtlasPlacement;
  mode?: AtlasMode;
  question?: string;
  subject?: string;
}
export interface LearningEvent extends Omit<LearningInput, "id" | "kind"> {
  id: string;
  at: number;
  kind: LearningKind;
  legacy?: boolean;
}
export interface TopicMemory {
  topicId: string;
  title: string;
  source: AtlasSource;
  parentIds: string[];
  dependentIds?: string[];
  relatedIds?: string[];
  aliasIds?: string[];
  mode?: AtlasMode;
  question?: string;
  subject?: string;
  status: AtlasStatus;
  dueAt: number | null;
  lastAt: number;
  memory: MemoryEstimate | null;
  retention: number | null;
  summary?: string;
  events: LearningEvent[];
  movedDetails?: StudyDetail[];
  tracks?: { id: string; status: AtlasStatus; retention: number | null; dueAt: number | null }[];
}

export const statusLabel: Record<AtlasStatus,string> = {unlearned:"未学", learned:"学过", weak:"薄弱", due:"到期", mastered:"已掌握"};
export const kindLabel: Record<LearningEvent["kind"],string> = {
  reading:"伴读讲解", imported:"资料导入", opened:"已打开", learned:"学过", mistake:"曾写错", question:"曾追问",
  hint:"使用提示", solution:"查看完整答案", "step-pass":"通过一步",
  "exam-mistake":"考卷错因","exam-corrected":"错题已订正",
  "review-pass":"复习通过","review-retry":"复习待巩固","review-self-complete":"自行完成复习",
};
export const DAY = 86_400_000;
export function readerOnly(row:TopicMemory){
  return row.events.length>0 && row.events.every(event=>event.kind==="reading") && !row.movedDetails?.length;
}
const kinds = new Set(Object.keys(kindLabel));
export const record = (value: unknown): value is Record<string,unknown> => !!value && typeof value === "object" && !Array.isArray(value);
export const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0,max) : "";
const safeTime = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 && value < 8e15;

export function normalizeEvent(value: unknown): LearningEvent | null {
  if (!record(value) || !kinds.has(value.kind as LearningKind) || (value.source !== "local" && value.source !== "model") || !safeTime(value.at)) return null;
  const id = clean(value.id,240), topicId = clean(value.topicId,200), title = clean(value.title,180);
  if (!id || !topicId || !title) return null;
  const event: LearningEvent = {id, topicId, title, at:value.at as number, source:value.source, kind:value.kind as LearningKind};
  for (const field of ["detail", "evidence", "sessionId", "reviewPrompt", "reviewAnswer", "subject", "question"] as const) {
    const text = clean(value[field], field === "sessionId" ? 160 : field === "subject" ? 80 : 1600);
    if (text) event[field] = text;
  }
  const summary = clean(value.summary, 180), materialName = clean(value.materialName, 160);
  if (summary) event.summary = summary;
  if (materialName) event.materialName = materialName;
  const details = readTopicDetails(value.topicDetails);
  if (details.length && event.kind === "imported") event.topicDetails = details;
  const studyFocus = readStudyFocus(value.studyFocus);
  if (studyFocus) event.studyFocus = studyFocus;
  for (const field of ["stepId", "stepTitle", "attemptId", "reviewOf"] as const) {
    const text = clean(value[field], 240);
    if (text) event[field] = text;
  }
  if (typeof value.stepNumber === "number" && Number.isSafeInteger(value.stepNumber) && value.stepNumber > 0) event.stepNumber = value.stepNumber;
  if (value.hintAction === "method" || value.hintAction === "path" || value.hintAction === "peek") event.hintAction = value.hintAction;
  if (value.assessment === "read" || value.assessment === "recall") event.assessment = value.assessment;
  if (value.assisted === true) event.assisted = true;
  if (value.quality === "partial" || value.quality === "basic" || value.quality === "strong") event.quality = value.quality;
  if (value.mode === "concept" || value.mode === "derivation") event.mode = value.mode;
  if (Array.isArray(value.parentIds)) event.parentIds = [...new Set(value.parentIds.map(id=>clean(id,200)).filter(Boolean))].slice(0,25);
  const atlas = readAtlasPlacement(value.atlas);
  if (atlas) event.atlas = atlas;
  return event;
}

/** Legacy progress stays readable at its original URL. A visit alone keeps the node white. */
export function legacyEvents(sessions: unknown, mode: AtlasMode = "derivation"): LearningEvent[] {
  if (!Array.isArray(sessions)) return [];
  const result: LearningEvent[] = [];
  for (const entry of sessions) {
    if (!record(entry) || !record(entry.plan) || !safeTime(entry.updated)) continue;
    if (mode === "derivation" && (!Number.isInteger(entry.completed) || !Number.isInteger(entry.total))) continue;
    const plan = entry.plan;
    if (mode === "concept" && !Array.isArray(plan.sections)) continue;
    const atlas = readAtlasPlacement(plan.atlas);
    // A pending lesson holds the requested target in mergedIds. Treating it as a
    // completed merge would hide that target from the atlas request itself.
    if (atlas?.topicId.startsWith("pending-")) continue;
    const planId = clean(plan.id,200), sessionId = clean(entry.sessionId,160), title = atlas?.title ?? clean(plan.title,180);
    const topicId = atlas?.studyFocus?.originalTopicId ?? atlas?.topicId ?? getTopic(planId)?.id ?? getTopic(title)?.id ?? (plan.source === "model" ? title : planId);
    if (!topicId || !sessionId || !title || (plan.source !== "local" && plan.source !== "model")) continue;
    const count = mode === "derivation" ? Math.max(0, Math.min(Number(entry.completed), Number(entry.total))) : 0;
    const parents = mode === "concept" && !atlas && Array.isArray(plan.prerequisites)
      ? plan.prerequisites.map(name => clean(name, 200)).filter(Boolean) : undefined;
    result.push({id:`legacy-${mode === "concept" ? "concept" : "session"}:${sessionId}`,topicId,title,sessionId,source:plan.source,
      kind:count > 0 && count === Number(entry.total) ? "learned" : "opened",legacy:true,at:entry.updated as number,
      mode,question:clean(plan.question,1400), subject:clean(plan.subject,80),
      detail:count ? `原推导已完成 ${count} / ${entry.total} 步` : mode === "concept" ? "已打开概念" : "已打开推导",
      ...(atlas?.studyFocus && {studyFocus: atlas.studyFocus}),
      ...(atlas && !atlas.studyFocus?.originalTopicId && {atlas}), ...(parents?.length && {parentIds: parents})});
  }
  return result;
}

function replayMemory(records: LearningEvent[], now: number, edits: readonly AtlasEdit[] = []): TopicMemory[] {
  const byId = new Map<string,TopicMemory>();
  const byTitle = new Map<string,string>();
  const seen = new Set<string>();
  const ordered = [...records].sort((a,b)=>a.at-b.at || Number(!!b.legacy)-Number(!!a.legacy) || a.id.localeCompare(b.id));
  const aliases = new Map<string,string>();
  const hintsByStep = new Map<string, { count: number; conclusion: boolean }>();
  const seenSolutions = new Set<string>();
  const gradedSessions = new Set<string>();
  const failedAttempts = new Set<string>();
  const correctedAttempts = new Set<string>();
  const examMistakes = new Map<string,Set<string>>();
  const completedSessions = new Set(ordered.filter(event => event.kind === "learned" && !event.legacy &&
    event.mode === "derivation").map(event => event.sessionId));
  function resolve(value: string) {
    let id = getTopic(value)?.id ?? value;
    while (aliases.has(id)) id = aliases.get(id)!;
    return id;
  }
  for (const {atlas} of ordered) {
    if (!atlas) continue;
    const root = resolve(atlas.topicId);
    for (const alias of atlas.mergedIds) {
      const child = resolve(alias);
      if (child !== root && !getTopic(child)) aliases.set(child, root);
    }
  }
  for (const edit of edits) if (edit.kind === "merge") {
    const from = resolve(edit.from), to = resolve(edit.to);
    if (from !== to) aliases.set(from, to);
  }
  const labels = new Map<string,string>();
  for (const {atlas} of ordered) if (atlas && resolve(atlas.topicId) === atlas.topicId) labels.set(atlas.topicId, atlas.title);
  const subjects = new Map<string,string>();
  for (const edit of edits) if (edit.kind === "merge" && resolve(edit.to) === edit.to) {
    labels.set(edit.to, edit.title);
    subjects.set(edit.to, edit.subject);
  }
  const addIds = (existing: string[], added: string[], owner: string) =>
    [...new Set([...existing, ...added.map(resolve)])].filter(id => id !== owner);
  for (const event of ordered) {
    const resolved = resolve(event.studyFocus?.originalTopicId ?? event.atlas?.topicId ?? event.topicId);
    const key = JSON.stringify([resolved,event.id]);
    if (seen.has(key)) continue;
    seen.add(key);
    const assigned = labels.has(resolved) || resolved !== event.topicId || resolved.startsWith("atlas-");
    const topic = getTopic(resolved) ?? (!assigned ? getTopic(event.title) : undefined);
    const id = topic?.id ?? (assigned ? resolved : byTitle.get(event.title) ?? resolved);
    if (!assigned) byTitle.set(event.title,id);
    const state = byId.get(id) ?? {topicId:id,title:topic?.title ?? labels.get(id) ?? event.title,source:event.source,parentIds:[],lastAt:0,dueAt:null,status:"unlearned",memory:null,retention:null,events:[]} as TopicMemory;
    state.events.push(event);
    state.parentIds = addIds(state.parentIds, [...(topic?.parentIds ?? []), ...(event.parentIds ?? []), ...(event.atlas?.parentIds ?? [])], id);
    if (event.atlas) {
      state.dependentIds = addIds(state.dependentIds ?? [], event.atlas.dependentIds, id);
      state.relatedIds = addIds(state.relatedIds ?? [], event.atlas.relatedIds, id);
    }
    if (!event.studyFocus || event.studyFocus.originalTopicId) {
      state.mode = event.kind === "imported" ? state.mode ?? topic?.mode ?? event.mode : event.mode ?? state.mode ?? topic?.mode;
      state.question = (event.kind === "imported" && state.question) || event.question || state.question || topic?.question;
    }
    state.summary ??= event.summary;
    const subject = topic?.subject ?? subjects.get(id) ?? standardSubject(event.subject);
    if (subject!==otherSubject || !state.subject) state.subject = subject;
    state.lastAt = event.at;
    const session = event.sessionId ? JSON.stringify([id,event.sessionId]) : undefined;
    const step = session && event.stepId ? JSON.stringify([session,event.stepId]) : undefined;
    let observation: MemoryEvidence | undefined;
    switch (event.kind) {
      case "reading":
        // Exposure is not a graded attempt and creates no review schedule.
        if (state.status === "unlearned") state.status = "learned";
        break;
      case "hint": {
        if (!step) break;
        const help = hintsByStep.get(step) ?? {count:0,conclusion:false};
        help.count++;
        help.conclusion ||= event.hintAction === "path" || event.hintAction === "peek";
        hintsByStep.set(step,help);
        break;
      }
      case "solution":
        if (session && step) seenSolutions.add(session);
        break;
      case "step-pass": {
        if (session) gradedSessions.add(session);
        const help = step ? hintsByStep.get(step) : undefined;
        if ((session && seenSolutions.has(session)) || help?.conclusion || (help?.count ?? 0) > 1) observation = "shown-step";
        else observation = help || event.assisted ? "assisted-step" : "independent-step";
        break;
      }
      case "learned": {
        if (event.legacy && event.sessionId && completedSessions.has(event.sessionId)) break;
        const recalled = event.assessment === "recall" || event.id.startsWith("concept-recall:");
        const read = event.assessment === "read" || event.id.startsWith("concept-read:");
        if (!session || !gradedSessions.has(session) || recalled) observation = recalled ? "recall" : read ? "read" : "learned";
        if (state.status === "unlearned" || (recalled && state.status === "weak")) state.status = "learned";
        break;
      }
      case "exam-mistake":
      case "mistake": {
        const attempt = event.attemptId ? JSON.stringify([id,event.attemptId]) : undefined;
        if (!attempt || !failedAttempts.has(attempt)) observation = "mistake";
        if (attempt) failedAttempts.add(attempt);
        if (event.kind === "exam-mistake") {
          const pending = examMistakes.get(id) ?? new Set<string>();
          pending.add(event.id);
          examMistakes.set(id,pending);
          if (state.status === "unlearned") state.status = "learned";
        } else state.status = "weak";
        break;
      }
      case "exam-corrected": {
        if (!event.reviewOf || !examMistakes.get(id)?.delete(event.reviewOf)) break;
        const attempt = JSON.stringify([id,event.attemptId ?? event.id]);
        if (!correctedAttempts.has(attempt)) observation = "independent-step";
        correctedAttempts.add(attempt);
        break;
      }
      case "review-retry":
        observation = event.quality === "partial" ? "partial-review" : "failed-review";
        state.status = "weak";
        break;
      case "review-self-complete":
        observation = "self-completed-review";
        if (state.status==="unlearned") state.status = "learned";
        break;
      case "review-pass":
        observation = event.assisted ? "assisted-review" : event.quality === "strong" ? "strong-review" : "review-pass";
        state.status = event.assisted && state.status !== "mastered" ? "learned" : "mastered";
        break;
    }
    if (observation) state.memory = updateMemory(state.memory, observation, event.at);
    byId.set(id,state);
  }
  for (const edit of edits) if (edit.kind === "merge") {
    const id = resolve(edit.to);
    if (!byId.has(id)) byId.set(id, emptyTopic(id, labels.get(id) ?? edit.title, subjects.get(id) ?? edit.subject));
  }
  for (const alias of aliases.keys()) {
    const topic = byId.get(resolve(alias));
    if (topic) (topic.aliasIds ??= []).push(alias);
  }
  for (const topic of byId.values()) {
    if (examMistakes.get(topic.topicId)?.size) topic.status = "weak";
    if (!topic.memory) continue;
    topic.retention = retentionAt(topic.memory, now);
    topic.dueAt = reviewAt(topic.memory);
    if (topic.status !== "weak" && topic.dueAt <= now) topic.status = "due";
  }
  return [...byId.values()];
}

function emptyTopic(topicId: string, title: string, subject: string): TopicMemory {
  return { topicId, title, subject, source: "model", mode: "concept", parentIds: [], events: [],
    status: "unlearned", lastAt: 0, dueAt: null, retention: null, memory: null };
}

function hasUncheckedMistake(events: LearningEvent[]) {
  const solved = new Set<string>();
  for (const event of [...events].reverse()) {
    if (event.kind === "exam-corrected" || (event.kind === "review-pass" && !event.assisted)) {
      if (event.reviewOf) solved.add(event.reviewOf);
    }
    if (isMistakeEvent(event) && !solved.has(event.id) && !(event.reviewOf && solved.has(event.reviewOf))) return true;
  }
  return false;
}

export function foldMemory(records: LearningEvent[], now = Date.now(), edits: readonly AtlasEdit[] = []): TopicMemory[] {
  const rows = replayMemory(records, now, edits);
  const indexed = new Map(rows.map(row => [row.topicId, row]));
  const aliases = new Map(rows.flatMap(row => (row.aliasIds ?? []).map(alias => [alias, row.topicId] as const)));
  const canonical = (id: string) => aliases.get(id) ?? id;

  for (const row of rows) {
    const scopes = new Map<string, LearningEvent[]>();
    for (const event of row.events) {
      const id = event.studyFocus?.originalTopicId ? undefined : event.studyFocus?.id ??
        (event.kind === "imported" ? undefined : event.mode);
      if (!id) continue;
      const events = scopes.get(id) ?? [];
      events.push(event);
      scopes.set(id, events);
    }
    if (!scopes.size) continue;
    const replay = (events: LearningEvent[]) => replayMemory(events.map(event =>
      ({ ...event, topicId: row.topicId, atlas: undefined, studyFocus: undefined })), now)[0];
    if (row.events.some(event => event.studyFocus && !event.studyFocus.originalTopicId)) {
      const base = replay(row.events.filter(event => !event.studyFocus || event.studyFocus.originalTopicId));
      row.status = base?.status ?? "unlearned";
      row.memory = base?.memory ?? null;
      row.retention = base?.retention ?? null;
      row.dueAt = base?.dueAt ?? null;
    }
    row.tracks = [...scopes].map(([id, events]) => {
      const track = replay(events);
      return { id, status: hasUncheckedMistake(events) ? "weak" : track?.status ?? "unlearned",
        retention: track?.retention ?? null, dueAt: track?.dueAt ?? null };
    });
  }

  for (const edit of edits) {
    if (edit.kind === "merge") continue;
    const from = canonical(edit.from), to = canonical(edit.to);
    if (from === to) continue;
    const source = indexed.get(from) ?? (edit.fromTitle ? emptyTopic(from, edit.fromTitle, edit.subject) : undefined);
    if (!source) continue;
    const target = indexed.get(to) ?? emptyTopic(to, edit.title, edit.subject);
    const detail = movedDetail(from, source.title, edit.body || source.summary || source.title, edit.kind);
    target.movedDetails = [...(target.movedDetails ?? []), ...(source.movedDetails ?? []), detail];
    const knownTracks = source.tracks ?? [];
    const sourceStatus = hasUncheckedMistake(source.events) || source.status === "weak" || knownTracks.some(track => track.status === "weak") ? "weak"
      : source.status === "due" || knownTracks.some(track => track.status === "due") ? "due"
      : source.status === "unlearned" && knownTracks.some(track => track.status !== "unlearned") ? "learned" : source.status;
    const due = [source.dueAt, ...knownTracks.map(track => track.dueAt)].filter((date): date is number => date !== null);
    const retention = [source.retention, ...knownTracks.map(track => track.retention)].filter((value): value is number => value !== null);
    const nestedIds = new Set((source.movedDetails ?? []).map(item => item.id));
    target.tracks = [...(target.tracks ?? []), ...knownTracks.filter(track => nestedIds.has(track.id)), { id: detail.id,
      status: sourceStatus, retention: retention.length ? Math.min(...retention) : null, dueAt: due.length ? Math.min(...due) : null }];
    // Project the original records into the parent while leaving their stored IDs intact.
    target.events = [...target.events, ...source.events.map(event => event.kind === "imported" ? event : { ...event,
      studyFocus: { id: detail.id, label: detail.label, mode: detail.mode, originalTopicId: from } })].sort((a,b)=>a.at-b.at);
    target.aliasIds = [...new Set([...(target.aliasIds ?? []), from, ...(source.aliasIds ?? [])])];
    const joined = (a: string[] = [], b: string[] = []) => [...new Set([...a,...b])].filter(id=>id!==from && id!==to);
    target.parentIds = joined(target.parentIds, source.parentIds);
    target.dependentIds = joined(target.dependentIds, source.dependentIds);
    target.relatedIds = joined(target.relatedIds, source.relatedIds);
    target.lastAt = Math.max(target.lastAt, source.lastAt);
    indexed.set(to, target);
    indexed.delete(from);
  }

  for (const row of indexed.values()) {
    if (row.movedDetails?.length || row.events.some(event => event.studyFocus && !event.studyFocus.originalTopicId)) {
      if (row.tracks?.some(track => track.status === "weak")) row.status = "weak";
      else if (row.status !== "weak" && row.tracks?.some(track => track.status === "due")) row.status = "due";
      else if (row.status === "unlearned" && row.tracks?.some(track => track.status !== "unlearned")) row.status = "learned";
      for (const track of row.tracks ?? []) {
        if (track.dueAt !== null) row.dueAt = Math.min(row.dueAt ?? Infinity, track.dueAt);
        if (track.retention !== null) row.retention = Math.min(row.retention ?? Infinity, track.retention);
      }
    }
    if (edits.some(edit => edit.kind === "merge" && canonical(edit.to) === row.topicId) && hasUncheckedMistake(row.events)) row.status = "weak";
  }
  const rank = {weak:0,due:1,learned:2,unlearned:3,mastered:4};
  return [...indexed.values()].sort((a,b)=>rank[a.status]-rank[b.status] || (a.dueAt??Infinity)-(b.dueAt??Infinity) || b.lastAt-a.lastAt);
}

export function isMistakeEvent(event?:LearningEvent):event is LearningEvent & {kind:"mistake"|"review-retry"|"exam-mistake"} {
  return event?.kind==="mistake" || event?.kind==="review-retry" || event?.kind==="exam-mistake";
}

export function latestMistake(newestFirst: LearningEvent[]):LearningEvent | undefined {
  const mistakes = newestFirst.filter(isMistakeEvent);
  const recent = mistakes[0];
  if (!recent || recent.evidence) return recent;
  // Missing elements and annotated quotations from the same submitted retelling share a session and timestamp.
  return mistakes.find(e=>e.sessionId===recent.sessionId && Math.abs(e.at-recent.at)<1500 && e.evidence) ?? recent;
}

export function eventStep(event: Pick<LearningEvent, "stepNumber" | "stepTitle">) {
  return [event.stepNumber ? `第 ${event.stepNumber} 步` : "", event.stepTitle].filter(Boolean).join(" · ");
}

export function buildContext(topics: readonly TopicMemory[], topicId?: string, title?: string): string {
  const raw = clean(title || topicId,1600);
  const compact = (text:string) => text.normalize("NFKC").replace(/[\s，。？?！!、]/g,"").toLowerCase();
  const subject = raw.replace(/^(?:我想|请)?(?:知道|学习|了解|复习|理解)?(?:一下)?(?:什么是|什么叫|如何理解|解释一下|推导一下|怎样推导|如何推导|推导|解释)?/u,"").replace(/(?:是什么|怎么理解|的定义|的概念)?[？?。！!\s]*$/u,"").trim();
  const canonical = getTopic(topicId)?.id ?? getTopic(title)?.id ?? getTopic(subject)?.id ?? topicId;
  const direct = topics.find(topic=>topic.topicId===canonical || topic.title===title || (topicId && topic.events.some(e=>e.topicId===topicId)))
    ?? [...topics].sort((a,b)=>b.title.length-a.title.length).find(topic=>compact(raw)===compact(topic.question || topic.title) || (topic.title.length>1 && compact(raw).includes(compact(topic.title))));
  // A topic-scoped prompt uses its own history plus relevant prerequisites.
  const parents = direct?.parentIds ?? getTopic(canonical)?.parentIds ?? [];
  const generalRecall = !direct && !topicId && /(?:上次|以前|历史|曾经|之前).*(?:错|薄弱|问题|学|复习)/.test(raw);
  const candidates = (topicId || title) && !generalRecall ? [...(direct ? [direct] : []), ...topics.filter(topic=>topic!==direct && parents.includes(topic.topicId))] : [...topics];
  const lines:string[]=[];
  for (const topic of candidates.slice(0,3)) {
    lines.push(`${topic.title}｜${statusLabel[topic.status]}`);
    const recent=[...topic.events].reverse().filter(e=>e.kind!=="opened" && e.kind!=="imported");
    const selected = [...new Set([
      latestMistake(recent), recent.find(e=>e.kind==="hint"), recent.find(e=>e.kind==="question"), ...recent,
    ])].filter((e):e is LearningEvent=>!!e);
    for (const e of selected.slice(0,4)) {
      const step = eventStep(e);
      lines.push(`${kindLabel[e.kind]}：${step ? `（${step}）` : ""}${(e.detail || e.reviewPrompt || e.title).slice(0,140)}${e.evidence ? `；记录：${e.evidence.slice(0,170)}`:""}`);
    }
  }
  return lines.join("\n").slice(0,1200);
}
