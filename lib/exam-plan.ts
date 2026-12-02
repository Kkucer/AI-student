import { fsrs, State } from "ts-fsrs";
import { concepts, links, mapStatus, type Concept, type ConceptLink, type MapStatus } from "./knowledge";
import type { LessonId } from "./lessons";
import { materialExcerpt, type PublishedMaterial } from "./material-types";
import type { Session } from "./study";
import type { ReviewRecord } from "./review-store";

// 示例课的考频权重和时长都由课程内容配置。
const examFrequency: Record<string, number> = {
  work: 3, "kinetic-energy": 3, "kinetic-energy-theorem": 5, "mechanical-energy": 5, substitution: 4, integration: 4,
};
const costs: Record<string, number> = {
  force: 8, work: 12, "kinetic-energy": 10, "kinetic-energy-theorem": 22,
  "mechanical-energy": 18, potential: 10, substitution: 15, integration: 12,
  "chain-rule": 12, "definite-integral": 12,
};
type PlanNode = { id: string };
type Candidate<Node extends PlanNode> = {
  node: Node; status: MapStatus; due: boolean; minutes: number; reason: string; value: number;
  retention?: number; frequency?: number; downstream: number;
};
export type ScheduledExamStep<Node extends PlanNode> = Candidate<Node> & { start: number; end: number; prerequisites: Node[]; target?: Node };
type Edge = { from: string; to: string };
const exactSearchLimit = 14;
const retentionThreshold = 0.9;
const recallScheduler = fsrs({ enable_fuzz: false });

export function examRecallProbability(record: ReviewRecord | undefined, now: number) {
  if (!record?.card || record.card.state === State.New || !record.history?.length || !Number.isFinite(now) || now <= 0) return undefined;
  try {
    const probability = recallScheduler.get_retrievability(record.card, new Date(now), false);
    return usableRetention(probability);
  } catch { return undefined; }
}

function usableRetention(value?: number) {
  return typeof value === "number" && value >= 0 && value <= 1 ? value : undefined;
}

function budgetFor(hours: number) {
  return Number.isFinite(hours) ? Math.max(1, Math.floor(hours * 60)) : 1;
}

function optimalSelection<Node extends PlanNode>(candidates: Candidate<Node>[], budget: number,
  prerequisites: Map<string, Candidate<Node>[]>) {
  if (candidates.length > exactSearchLimit) return undefined;
  const bits = new Map(candidates.map((item, index) => [item.node.id, 1 << index]));
  const requirements = candidates.map(item => (prerequisites.get(item.node.id) ?? [])
    .reduce((mask, parent) => mask | (bits.get(parent.node.id) ?? 0), 0));
  let bestMask = 0;
  let bestValue = 0;
  let bestMinutes = 0;
  for (let mask = 1; mask < 1 << candidates.length; mask++) {
    let minutes = 0;
    let value = 0;
    let valid = true;
    for (const [index, candidate] of candidates.entries()) {
      if (!(mask & (1 << index))) continue;
      minutes += candidate.minutes;
      if (minutes > budget || (mask & requirements[index]) !== requirements[index]) {
        valid = false;
        break;
      }
      value += candidate.value;
    }
    if (valid && (value > bestValue || (value === bestValue && minutes < bestMinutes))) {
      bestValue = value;
      bestMinutes = minutes;
      bestMask = mask;
    }
  }
  return new Set(candidates.filter((_, index) => bestMask & (1 << index)).map(item => item.node.id));
}

function selectPlan<Node extends PlanNode>(budget: number, candidates: Candidate<Node>[], edges: readonly Edge[]) {
  const known = new Set(candidates.filter(candidate => candidate.status === "verified" && !candidate.due &&
    (candidate.retention === undefined || candidate.retention >= retentionThreshold)).map(candidate => candidate.node.id));
  const remaining = candidates.filter(candidate => !known.has(candidate.node.id));
  const byId = new Map(remaining.map(candidate => [candidate.node.id, candidate]));
  const prerequisites = new Map<string, Candidate<Node>[]>();
  for (const { from, to } of edges) {
    const parent = byId.get(from);
    if (parent && byId.has(to)) {
      const list = prerequisites.get(to) ?? [];
      if (!list.includes(parent)) list.push(parent);
      prerequisites.set(to, list);
    }
  }
  const chosen: ScheduledExamStep<Node>[] = [];
  const finished = new Set(known);
  let minutesLeft = budget;
  // Compare whole prerequisite paths so a useful target can pull in its prerequisites.
  function prerequisitePath(candidate: Candidate<Node>) {
    const path: Candidate<Node>[] = [];
    const visited = new Set(finished);
    const visiting = new Set<string>();
    function add(item: Candidate<Node>): boolean {
      if (visiting.has(item.node.id)) return false;
      if (visited.has(item.node.id)) return true;
      visiting.add(item.node.id);
      for (const parent of prerequisites.get(item.node.id) ?? []) {
        if (!add(parent)) return false;
      }
      visiting.delete(item.node.id);
      visited.add(item.node.id);
      path.push(item);
      return true;
    }
    return add(candidate) ? path : null;
  }

  const blockedByCycle = remaining.filter(candidate => !prerequisitePath(candidate)).map(candidate => candidate.node.id);
  const blocked = new Set(blockedByCycle);
  const available = remaining.filter(candidate => !blocked.has(candidate.node.id));
  const best = optimalSelection(available, budget, prerequisites);
  while (minutesLeft > 0) {
    const options = available.flatMap(candidate => {
      if (finished.has(candidate.node.id) || (best && !best.has(candidate.node.id))) return [];
      const path = prerequisitePath(candidate);
      if (!path?.length) return [];
      const minutes = path.reduce((sum, item) => sum + item.minutes, 0);
      const rank = candidate.value + path.reduce((sum, item) => sum + item.value, 0) / minutes;
      return minutes <= minutesLeft ? [{ candidate, path, minutes, rank }] : [];
    }).sort((a, b) => b.rank - a.rank || a.minutes - b.minutes);
    if (!options.length) break;
    const option = options[0];
    for (const item of option.path) {
      const start = budget - minutesLeft;
      minutesLeft -= item.minutes;
      chosen.push({ ...item, start, end: budget - minutesLeft,
        prerequisites: (prerequisites.get(item.node.id) ?? []).map(parent => parent.node),
        ...(item.node.id !== option.candidate.node.id ? { target: option.candidate.node } : {}),
      });
      finished.add(item.node.id);
    }
  }
  const omitted = remaining.filter(item => !finished.has(item.node.id)).map(item => {
    const path = prerequisitePath(item);
    return { ...item, minimumMinutes: path?.reduce((sum, part) => sum + part.minutes, 0),
      unmetPrerequisites: path?.filter(part => part !== item).map(part => part.node) ?? [] };
  });
  return { budget, used: budget - minutesLeft, remainingMinutes: minutesLeft, steps: chosen, omitted, blockedByCycle };
}

function goalPriority(target: number, advanced: boolean) {
  const emphasis = Math.round(Math.max(0, Math.min(1, (target - 65) / 20)) * 7);
  return advanced ? 1 + emphasis : 8 - emphasis;
}

function memoryPriority(retention?: number) {
  return retention === undefined ? 0 : Math.round((1 - retention) * 18);
}

export function buildExamPlan(hours: number, target: number, sessions: Partial<Record<LessonId, Session>>, flagged: ReadonlySet<string>, dueNodes: ReadonlySet<string>,
  dependencies: readonly ConceptLink[] = links, retentionFor?: (node: Concept) => number | undefined) {
  const candidates = concepts.map((node): Candidate<Concept> => {
    const state = mapStatus(node, sessions);
    const due = dueNodes.has(node.id);
    const status = flagged.has(node.id) ? "gap" : state === "verified" && due ? "due" : state;
    const retention = usableRetention(retentionFor?.(node));
    const downstream = new Set(dependencies.filter(link => link.from === node.id).map(link => link.to)).size;
    const advanced = ["integration", "substitution", "kinetic-energy-theorem", "mechanical-energy"].includes(node.id);
    const frequency = examFrequency[node.id] ?? 1;
    const value = 7 + frequency * 3 + goalPriority(target, advanced) + downstream * 3 +
      (status === "gap" ? 23 : 0) + (due ? 13 : 0) + memoryPriority(retention);
    const reason = status === "gap" ? "有待补充的讲解或诊断记录" : due ? "个人复习卡已到期" :
      retention !== undefined && retention < retentionThreshold ? "预计记忆留存低于复习目标" :
      downstream ? "为后续知识点提供先修依据" : advanced ? "串联条件、推导与应用" : "巩固本章基本定义";
    const minutes = Math.ceil((costs[node.id] ?? 12) * (status === "verified" || status === "due" ? 0.5 : status === "gap" ? 1.2 : 1));
    return { node, status, due, minutes, reason, value, downstream, retention, frequency };
  });
  return selectPlan(budgetFor(hours), candidates, dependencies);
}

type MaterialPoint = PublishedMaterial["points"][number];
type MaterialProgress = { status: MapStatus; dueAt?: string; retention?: number };

export function buildMaterialExamPlan(hours: number, target: number, material: PublishedMaterial,
  progress: (point: MaterialPoint) => MaterialProgress, now: number) {
  const blockTextSizes = new Map(material.blocks.map(block => [block.id, materialExcerpt(block).length]));
  const ids = new Set(material.points.map(point => point.id));
  const edges = material.links.filter(edge => ids.has(edge.from) && ids.has(edge.to));
  const candidates = material.points.map((node): Candidate<MaterialPoint> => {
    const { status: state, dueAt, retention: predicted } = progress(node);
    const retention = usableRetention(predicted);
    const dueTime = dueAt ? Date.parse(dueAt) : NaN;
    const due = state === "due" || (now > 0 && Number.isFinite(dueTime) && dueTime <= now);
    const status = state === "verified" && due ? "due" : state;
    const lateDays = due && Number.isFinite(dueTime) ? Math.max(0, (now - dueTime) / 86400000) : 0;
    const parents = new Set(edges.filter(edge => edge.to === node.id).map(edge => edge.from)).size;
    const downstream = new Set(edges.filter(edge => edge.from === node.id).map(edge => edge.to)).size;
    const textSize = node.blockIds.reduce((sum, id) => sum + (blockTextSizes.get(id) ?? 0), 0);
    const advanced = parents > 0 || node.formulas.length > 1;
    const value = 10 + goalPriority(target, advanced) + Math.min(downstream, 6) * 3 + (status === "gap" ? 23 : 0) +
      (due ? 13 + Math.min(6, Math.floor(lateDays)) : 0) + memoryPriority(retention);
    const reason = status === "gap" ? "先补上讲解中缺少的依据" : due ? "复习卡已到期" :
      retention !== undefined && retention < retentionThreshold ? "预计记忆留存低于复习目标" :
      downstream ? "为后续知识点提供先修依据" : advanced ? "串联本讲义的条件、公式与应用" : "复习讲义中的基本概念";
    const base = 7 + Math.min(6, Math.ceil(textSize / 650)) + Math.min(node.formulas.length, 4) * 2 + Math.min(parents, 3);
    const minutes = Math.ceil(base * (status === "gap" ? 1.2 : status === "due" || status === "verified" ? 0.65 : 1));
    return { node, status, due, minutes, reason, value, downstream, retention };
  });
  return selectPlan(budgetFor(hours), candidates, edges);
}
