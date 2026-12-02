"use client";

import Link from "next/link";
import { Clock3, Map as MapIcon, Route, Target } from "lucide-react";
import { buildExamPlan, buildMaterialExamPlan, examRecallProbability, type ScheduledExamStep } from "@/lib/exam-plan";
import { useMaterialDiagnosticView } from "@/lib/diagnostics";
import { activeConceptLinks, conceptLessonHref, evidenceFor, statusLabel, type MapStatus } from "@/lib/knowledge";
import { useKnowledgeView } from "@/lib/knowledge-view";
import { materialMapHref } from "@/lib/material-graph";
import { materialDiagnosticPracticeHref } from "@/lib/material-diagnosis";
import { materialPointKey, materialPracticeHref, materialPracticeStatus, materialReviewSchedule } from "@/lib/material-practice";
import { usePublishedMaterials } from "@/lib/material-store";
import { useStudy } from "@/lib/study";
import "./study-tools.css";

type Step = {
  id: string; name: string; href: string; action: string; status: MapStatus; reason: string; start: number; end: number;
  retention?: number; frequency?: number; prerequisites: string[]; target?: string; downstream: number;
};
type OmittedStep = { id: string; name: string; minimumMinutes?: number; prerequisites: string[] };
type Plan = { steps: Step[]; omitted: OmittedStep[]; budget: number; used: number; remainingMinutes: number; href: string };
const defaultCourse = "work-energy";

function stepInfo<Node extends { id: string }>(item: ScheduledExamStep<Node>, label: (node: Node) => string) {
  const { node, status, reason, start, end, retention, frequency, prerequisites, target, downstream } = item;
  return { id: node.id, name: label(node), status, reason, start, end, retention, frequency,
    prerequisites: prerequisites.map(label), target: target && label(target), downstream };
}

function makeOmitted<Node extends { id: string }>(items: { node: Node; minimumMinutes?: number; unmetPrerequisites: Node[] }[],
  label: (node: Node) => string) {
  return items.map(({ node, minimumMinutes, unmetPrerequisites }) =>
    ({ id: node.id, name: label(node), minimumMinutes, prerequisites: unmetPrerequisites.map(label) }));
}

function StepBasis({ item }: { item: Step }) {
  const { prerequisites, target, frequency, retention, downstream } = item;
  if (!prerequisites.length && !target && !frequency && retention === undefined && !downstream) return null;
  return <details className="exam-step-basis"><summary>优先依据</summary>
    <ul>
      {target && <li>为「{target}」补齐先修</li>}
      {prerequisites.length > 0 && <li>本路线先复习 {prerequisites.join("、")}</li>}
      {downstream > 0 && <li>支撑 {downstream} 个直接后续知识点</li>}
      {frequency && <li>示例考频权重 {frequency} / 5</li>}
      {retention !== undefined && <li>FSRS 预计记忆留存 {Math.round(retention * 100)}%</li>}
    </ul>
  </details>;
}

export function ExamDesk({ hours, target, course, submitted }: { hours: number; target: number; course: string; submitted: boolean }) {
  const { data, ready } = useStudy();
  const { signals, records, now } = useKnowledgeView();
  const diagnoses = useMaterialDiagnosticView();
  const materials = usePublishedMaterials();
  const material = materials.find(item => item.id === course);
  const missingMaterial = course !== defaultCourse && !material;
  let result: Plan | null = null;

  if (submitted && material) {
    const computed = buildMaterialExamPlan(hours, target, material, point => {
      const id = materialPointKey(material, point);
      const practice = data.materialPractice?.[id];
      const record = records[id];
      const dueAt = materialReviewSchedule(practice, record)?.dueAt;
      return { status: materialPracticeStatus(practice, dueAt, now, diagnoses.gaps.has(id)), dueAt, retention: examRecallProbability(record, now) };
    }, now);
    const route = computed.steps.map(step => step.node.id);
    const steps = computed.steps.map(item => {
      const { node } = item;
      const diagnosis = diagnoses.findings.find(item => item.target.edition === materialPointKey(material, node));
      return {
        ...stepInfo(item, point => point.title), href: diagnosis ?
          materialDiagnosticPracticeHref(diagnosis.target, diagnosis.reportId, diagnosis.finding.id, route) : materialPracticeHref(material.id, node.id, route),
        action: diagnosis ? "补讲作业卡点" : "开始讲解",
      };
    });
    result = {
      ...computed, steps, omitted: makeOmitted(computed.omitted, point => point.title),
      href: materialMapHref(material.id, route[0], route),
    };
  } else if (submitted && course === defaultCourse) {
    const computed = buildExamPlan(hours, target, data.sessions, signals.gaps, signals.due, activeConceptLinks(data.crossRelationEdits, true),
      node => examRecallProbability(records[node.id], now));
    const route = computed.steps.map(step => step.node.id).join(",");
    const routeHref = (node: string) => "/map?" + new URLSearchParams({ route, node });
    const steps = computed.steps.map(item => {
      const { node } = item;
      const lesson = conceptLessonHref(node, evidenceFor(node, data.sessions).at(-1));
      const url = lesson ? new URL(lesson, "https://local.invalid") : undefined;
      url?.searchParams.set("fromMap", routeHref(node.id));
      return {
        ...stepInfo(item, concept => concept.name), href: url ? url.pathname + url.search + url.hash : routeHref(node.id),
        action: lesson ? "开始讲解" : "查看概念",
      };
    });
    result = { ...computed, steps, omitted: makeOmitted(computed.omitted, node => node.name), href: routeHref(steps[0]?.id ?? "") };
  }
  const viableOmitted = result?.omitted.flatMap(item => item.minimumMinutes === undefined ? [] : [item.minimumMinutes]) ?? [];

  return <main id="main-content" className="tool-page">
    <header className="tool-page-title"><div><h1>考前计划</h1><p>按剩余时间安排复习，把薄弱点和必要的先修概念放进同一条路线。</p></div></header>
    <div className="exam-layout"><section className="tool-surface exam-input">
      <h2><Target size={20} />复习目标</h2>
      <form action="/exam" method="get">
        <label className="tool-field">课程或讲义<select key={course + ":" + missingMaterial} name="course"
          defaultValue={missingMaterial ? "" : course} required>
          {missingMaterial && <option value="" disabled>{ready ? "当前讲义不可用，请重新选择" : "正在读取讲义目录…"}</option>}
          <option value={defaultCourse}>大学物理 · 功与能</option>
          {materials.length > 0 && <optgroup label="已导入讲义">
            {materials.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
          </optgroup>}
        </select></label>
        <label className="tool-field">本次可用时间（小时）<input name="hours" type="number" min="0.1" max="168" step="any" required defaultValue={hours} /></label>
        <label className="tool-field">目标分数（百分制）<input name="target" type="number" min="1" max="100" step="1" required defaultValue={target} /></label>
        <button className="primary-button" type="submit"><Route size={16} />生成复习路线</button>
      </form>
      <p className="tool-hint">「功与能」采用示例考频。导入讲义按原文长度、公式和先修关系估算时长。目标分数用于调整基础和综合考点的优先级。</p>
    </section><section className="tool-surface exam-output">
      <div className="tool-card-heading"><h2><Route size={20} />复习路线</h2>
        {result && <span className="tool-meta"><Clock3 size={14} />预计 {result.used} / {result.budget} 分钟</span>}</div>
      {result && <div className="exam-budget">
        <progress max={result.budget} value={result.used} aria-label="复习时间使用量" />
        <span>剩余 {result.remainingMinutes} 分钟</span>
      </div>}
      {!submitted ? <p className="tool-description">填写目标后生成按先修关系排序的学习顺序，可在图谱中查看整条路线。</p> : !result ? (
        <p className="tool-description" role="status">{ready ? "当前工作区缺少这份已发布讲义，请重新选择。" : "正在读取讲义目录…"}</p>
      ) : !result.steps.length ? <p className="tool-description">{viableOmitted.length ?
        "最短可安排的路线需要 " + Math.min(...viableOmitted) + " 分钟。" :
        result.omitted.length ? "剩余知识点的先修链包含循环，需要先校对先修关系。" :
          "这一范围的知识点均已讲清，且没有需要优先复习的卡片。"}</p> : <>
        <div className="exam-summary"><strong>{result.steps.length} 个知识点</strong><Link className="text-button" href={result.href}><MapIcon size={15} />在图谱中查看路线</Link></div>
        <ol className="exam-path">{result.steps.map((item, index) => <li key={item.id}>
          <span className="exam-node-number">{index + 1}</span>
          <div><div className="tool-card-heading"><h3>{item.name}</h3><span className="tool-meta">{item.start}–{item.end} 分钟</span></div>
            <p>{item.reason} · {statusLabel[item.status]}</p>
            <StepBasis item={item} />
            <Link href={item.href} className="text-button">{item.action}</Link></div>
        </li>)}</ol></>}
      {result && result.omitted.length > 0 && <details className="exam-omitted">
        <summary>未覆盖 {result.omitted.length} 个知识点</summary>
        <ul>{result.omitted.map(item => <li key={item.id}>
          <strong>{item.name}</strong>
          {item.minimumMinutes === undefined ? <p>先修链包含循环</p> : <p>需安排 {item.minimumMinutes} 分钟
            {item.minimumMinutes > result.remainingMinutes && " · 当前还差 " + (item.minimumMinutes - result.remainingMinutes) + " 分钟"}
            {item.prerequisites.length > 0 && " · 包含先修 " + item.prerequisites.join("、")}</p>}
        </li>)}</ul>
      </details>}
    </section></div>
  </main>;
}
