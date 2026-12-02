"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, type CSSProperties } from "react";
import { ArrowRight, ChartNoAxesCombined, FileText, Network } from "lucide-react";
import {
  isPortfolioCourseId, portfolioCourses, portfolioRelations,
  type PortfolioCourse, type PortfolioRelation,
} from "@/lib/course-portfolio";
import { useMaterialDiagnosticView } from "@/lib/diagnostics";
import { mapHref } from "@/lib/knowledge";
import { useKnowledgeView } from "@/lib/knowledge-view";
import { materialMapHref, materialSourceHref } from "@/lib/material-graph";
import { usePublishedMaterials } from "@/lib/material-store";
import { locationLabel } from "@/lib/material-types";
import { materialPortfolioGroup, portfolioCourseName, portfolioCourseScope, portfolioGroupMapHref, portfolioPersonalRelations, portfolioProgress, portfolioRadarHref,
  type PersonalCourseRelation, type PortfolioGroup } from "@/lib/portfolio-learning";
import { updateStudy, useStudy } from "@/lib/study";
import "./course-portfolio.css";

const locations: Record<PortfolioGroup, [number, number]> = {
  phy1: [49, 16], math1: [22, 51], aim: [30, 83], csf: [67, 83], ail: [77, 47], unassigned: [50, 58],
};
type RadarMode = "examples" | "personal";
type RadarNode = Pick<PortfolioCourse, "code" | "title"> & { id: PortfolioGroup };
type RadarEdge = Pick<PersonalCourseRelation, "id" | "from" | "to"> & { label: string };
type CourseProgress = ReturnType<typeof portfolioProgress>;
const progressStates = [["verified", "已讲清"], ["due", "待复习"], ["gap", "待补充"], ["untested", "未验证"]] as const;

const courseFor = (id: string | null) => portfolioCourses.find(course => course.id === id);
const relationId = (relation: PortfolioRelation) => relation.fromTopic + "-" + relation.toTopic;
const courseViewHref = (id: string) => "/courses?subject=" + encodeURIComponent(id) + "#portfolio";

function courseNodeHref(group: PortfolioGroup) {
  const key = portfolioCourseScope(group);
  return key ? "/map?course=" + key : null;
}

function relationName(relation: PortfolioRelation) {
  const from = courseFor(relation.from)?.topics.find(topic => topic.id === relation.fromTopic);
  const to = courseFor(relation.to)?.topics.find(topic => topic.id === relation.toTopic);
  return (from?.title ?? relation.fromTopic) + " → " + (to?.title ?? relation.toTopic);
}

function ProgressBar({ states }: { states: CourseProgress["states"] }) {
  return <span className="portfolio-progress-bar" aria-hidden="true">{progressStates.map(([key, label]) => states[key] > 0 &&
    <i key={key} data-status={key} title={label + " " + states[key]} style={{ flexGrow: states[key] }} />)}</span>;
}

function CourseMeasures({ stats, topicCount, showMaterials }: { stats: CourseProgress; topicCount?: number; showMaterials?: boolean }) {
  const { states } = stats;

  return <div className="portfolio-measures">
    {topicCount !== undefined && <div><strong>{topicCount}</strong><span>作业样例主题</span></div>}
    {(showMaterials || stats.materials.length > 0) && <div><strong>{stats.materials.length}</strong><span>已发布讲义</span></div>}
    {stats.total > 0 ? <>
      <div><strong>{states.verified + states.due} / {stats.total}</strong><span>已验收知识点</span></div>
      <div><strong>{stats.assessed}</strong><span>有评估记录</span></div>
      <section className="portfolio-progress-panel" aria-label="知识点状态">
        <ProgressBar states={states} />
        <ul>{progressStates.map(([key, label]) => <li key={key}>{label} {states[key]}</li>)}</ul>
      </section>
      <p>{stats.samples ? "复习专注用时 " + Math.round(stats.activeMs / 1000) + " 秒 · " + stats.samples +
        " 次样本 · 平均 " + Math.round(stats.activeMs / stats.samples / 1000) + " 秒" : "暂无计时的复习样本。"}</p>
      {stats.attention.length > 0 && <details className="portfolio-attention">
        <summary>查看待补充和待复习 · {stats.attention.length} 项</summary>
        <ul>{stats.attention.map(node => <li key={node.id}><Link className="text-button" href={node.href}>{node.name}</Link>
          <small>{node.status === "gap" ? "待补充" : "待复习"}</small></li>)}</ul>
      </details>}
    </> : <p>此课程还没有工作台知识点。</p>}
    {showMaterials && stats.materials.length > 0 && <details className="portfolio-attention">
      <summary>打开个人讲义 · {stats.materials.length} 份</summary>
      <ul>{stats.materials.map(material => <li key={material.id}>
        <Link className="text-button" href={materialMapHref(material.id)}>{material.title}</Link>
      </li>)}</ul>
    </details>}
  </div>;
}

function CourseProgressChart({ rows, active, onSelect }: {
  rows: { course: RadarNode; stats: CourseProgress }[]; active: PortfolioGroup; onSelect: (id: PortfolioGroup) => void;
}) {
  return <section className="portfolio-comparison" aria-labelledby="portfolio-comparison-title">
    <h2 id="portfolio-comparison-title">课程进度对比</h2>
    <ul className="portfolio-comparison-legend" aria-label="状态图例">
      {progressStates.map(([key, label]) => <li key={key}><i data-status={key} aria-hidden="true" />{label}</li>)}
    </ul>
    <ul className="portfolio-comparison-courses">
      {rows.map(({ course, stats }) => {
        const status = stats.total ? progressStates.map(([key, label]) => label + " " + stats.states[key]).join("，") : "暂无知识点";
        const time = stats.samples ? "复习平均 " + Math.round(stats.activeMs / stats.samples / 1000) + " 秒 · " + stats.samples + " 次" : "暂无计时样本";
        return <li key={course.id}>
          <button type="button" className="portfolio-comparison-row" aria-current={active === course.id ? "true" : undefined}
            aria-label={[course.title, status, stats.total ? time : null].filter(Boolean).join("，")} onClick={() => onSelect(course.id)}>
            <span className="portfolio-comparison-course">{course.title}</span>
            {stats.total ? <ProgressBar states={stats.states} /> : <span className="portfolio-comparison-empty">暂无知识点</span>}
            {stats.total > 0 && <span className="portfolio-comparison-time">{time}</span>}
          </button>
        </li>;
      })}
    </ul>
  </section>;
}

function TopicList({ course }: { course: PortfolioCourse }) {
  return <ul className="portfolio-topics">
    {course.topics.map(topic => <li key={topic.id}>
      <div className="portfolio-topic-title"><h4>{topic.title}</h4><span>{topic.kind}</span></div>
      <p>{topic.summary}</p>
      <div className="portfolio-source"><FileText size={13} aria-hidden="true" />{topic.source}</div>
    </li>)}
  </ul>;
}

export function CoursePortfolio() {
  const params = useSearchParams();
  const course = courseFor(params.get("subject")) ?? portfolioCourses[0];
  const mapLink = courseNodeHref(course.id);
  const { data } = useStudy();
  const { status, records, now } = useKnowledgeView();
  const { gaps } = useMaterialDiagnosticView();
  const materials = usePublishedMaterials();
  const progress = portfolioProgress(course.id, materials, data.sessions, data.materialPractice, records, now, status, gaps);
  return <section className="portfolio-section" id="portfolio" aria-labelledby="portfolio-heading">
    <div className="portfolio-heading">
      <div><h2 id="portfolio-heading">课程进度演示</h2><p>来自五门课的作业、笔记和实验摘要。</p></div>
      <Link href={portfolioRadarHref(course.id)} className="secondary-button"><Network size={16} aria-hidden="true" />灵感雷达</Link>
    </div>
    <nav className="portfolio-tabs" aria-label="选择课程">
      {portfolioCourses.map(item => <Link key={item.id} href={courseViewHref(item.id)} scroll={false}
        aria-current={item.id === course.id ? "page" : undefined}>
        <span>{item.code}</span> {item.title}
      </Link>)}
    </nav>
    <div className="portfolio-card">
      <div className="portfolio-course-summary">
        <h3>{course.title}</h3>
        <p>{course.summary}</p>
        <CourseMeasures stats={progress} topicCount={course.topics.length} />
        {mapLink && <Link href={mapLink} className="text-button">打开关联知识图谱</Link>}
      </div>
      <TopicList course={course} />
    </div>
  </section>;
}

function RadarDrawing({ nodes, edges, group, opened, review, onCourse, onRelation, mode }: {
  nodes: RadarNode[]; edges: RadarEdge[]; group: PortfolioGroup; opened: string | null; review: ReadonlySet<string>;
  onCourse: (group: PortfolioGroup) => void; onRelation: (edge: RadarEdge) => void; mode: RadarMode;
}) {
  return <div className="portfolio-radar" role="group" aria-label={mode === "personal" ? "个人课程关系图" : "五课程关系图"}>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {edges.map(edge => {
        const [x1, y1] = locations[edge.from];
        const [x2, y2] = locations[edge.to];
        return <line key={edge.id} x1={x1} y1={y1} x2={x2} y2={y2}
          data-current={opened === edge.id} data-relevant={edge.from === group || edge.to === group} data-review={review.has(edge.id)} />;
      })}
    </svg>
    {edges.map(edge => {
      const from = locations[edge.from];
      const to = locations[edge.to];
      return <button key={edge.id} type="button" className="portfolio-edge" aria-label={edge.label}
        aria-pressed={opened === edge.id} onClick={() => onRelation(edge)}
        style={{ left: (from[0] + to[0]) / 2 + "%", top: (from[1] + to[1]) / 2 + "%" }}>
        <span aria-hidden="true" />
      </button>;
    })}
    {nodes.map(item => <button key={item.id} className="portfolio-node" type="button"
      style={{ "--node-left": locations[item.id][0] + "%", "--node-top": locations[item.id][1] + "%" } as CSSProperties}
      aria-current={group === item.id ? "true" : undefined} onClick={() => onCourse(item.id)}>
      <span>{item.code}</span><b>{item.title}</b>
    </button>)}
  </div>;
}

function PersonalRelationEvidence({ relation }: { relation: PersonalCourseRelation }) {
  return <div className="portfolio-proofs">
    {relation.proofs.map(({ material, point, to, block, quote, reason }, index) =>
      <details key={JSON.stringify([material.id, point.id, to.id])} open={index === 0 || undefined}>
        <summary>{material.title} · {point.title} ↔ {to.name}</summary>
        <p>{reason}</p>
        <blockquote>{quote}</blockquote>
        <div className="portfolio-actions">
          {block && <Link className="text-button" href={materialSourceHref(material.id, block.id, point.id)}>讲义{locationLabel(block.location)}</Link>}
          <Link className="text-button" href={materialMapHref(material.id, point.id, [], to.id)}>讲义节点</Link>
          <Link className="text-button" href={mapHref(to)}>课程节点</Link>
        </div>
      </details>)}
  </div>;
}

export function CourseRadar() {
  const { data } = useStudy();
  const materials = usePublishedMaterials();
  const { status, records, now } = useKnowledgeView();
  const { gaps } = useMaterialDiagnosticView();
  const params = useSearchParams();
  const personal = useMemo(() => portfolioPersonalRelations(materials), [materials]);
  const requestedMode = params.get("mode");
  const mode: RadarMode = requestedMode === "personal" ||
    (requestedMode !== "examples" && materials.length > 0 && !params.has("relation")) ? "personal" : "examples";
  const requestedGroup = params.get("subject");
  const unassigned = mode === "personal" && materials.some(material => materialPortfolioGroup(material) === "unassigned");
  const group = isPortfolioCourseId(requestedGroup) || (unassigned && requestedGroup === "unassigned") ? requestedGroup :
    mode === "personal" && materials[0] ? materialPortfolioGroup(materials[0]) : "phy1";
  const nodes: RadarNode[] = unassigned ? [...portfolioCourses, { id: "unassigned", title: "未归类讲义", code: "讲义" }] : portfolioCourses;
  const course = courseFor(group);
  const selectedId = params.get("relation");
  const edgeId = mode === "personal" ? (id: string) => "personal:" + id : (id: string) => id;
  const plot: RadarEdge[] = mode === "personal" ?
    personal.map(edge => ({ ...edge, label: portfolioCourseName(edge.from) + " ↔ " + portfolioCourseName(edge.to) + " · " + edge.proofs.length + " 条依据" })) :
    portfolioRelations.map(relation => ({ ...relation, id: relationId(relation), label: relationName(relation) }));
  const selected = plot.find(edge => edge.id === selectedId);
  const exampleRelation = mode === "examples" ? portfolioRelations.find(item => relationId(item) === selectedId) : undefined;
  const personalRelation = mode === "personal" ? personal.find(item => item.id === selectedId) : undefined;
  const review = new Set(plot.filter(edge => data.portfolioReview?.includes(edgeId(edge.id))).map(edge => edge.id));
  const related = plot.filter(edge => edge.from === group || edge.to === group);
  const mapLink = mode === "personal" ? portfolioGroupMapHref(group) : courseNodeHref(group);
  const progress = (id: PortfolioGroup) => portfolioProgress(id, materials, data.sessions, data.materialPractice, records, now, status, gaps);
  const rows = mode === "personal" ? nodes.map(course => ({ course, stats: progress(course.id) })) : [];
  const selectedProgress = rows.find(row => row.course.id === group)?.stats ?? progress(group);

  function choose(id: PortfolioGroup, edge?: RadarEdge, nextMode = mode) {
    const subject = nextMode === "examples" && id === "unassigned" ? "phy1" : id;
    window.history.replaceState(null, "", portfolioRadarHref(subject, nextMode, edge?.id));
  }

  function toggleReview(id: string) {
    const key = edgeId(id);
    updateStudy(study => {
      const values = study.portfolioReview ?? [];
      return { ...study, portfolioReview: values.includes(key) ? values.filter(value => value !== key) : [...values, key] };
    });
  }

  return <main id="main-content" className="atlas-page portfolio-radar-page">
    <div className="atlas-heading portfolio-heading">
      <div><h1>学科画像与灵感雷达</h1><p>选课程看学习进度，选金色连线看跨课程依据。</p></div>
      <Link className="secondary-button" href="/map"><Network size={16} aria-hidden="true" />总知识地图</Link>
    </div>
    <div className="atlas-layout has-atlas-inspector portfolio-radar-layout">
      <section className="atlas-panel" aria-label="跨课程联系">
        <div className="portfolio-radar-tabs" role="group" aria-label="雷达内容">
          <button type="button" className="secondary-button" aria-pressed={mode === "personal"} onClick={() => choose(group, undefined, "personal")}>个人学习</button>
          <button type="button" className="secondary-button" aria-pressed={mode === "examples"} onClick={() => choose(group, undefined, "examples")}>作业样例</button>
        </div>
        <RadarDrawing nodes={nodes} edges={plot} group={group} opened={selectedId} review={review} mode={mode} onCourse={item => choose(item)}
          onRelation={edge => choose(edge.from === group || edge.to === group ? group : edge.from, edge)} />
        <div className="atlas-legend"><span><i className="cross-key" />{mode === "personal" ? "已校对的跨课程关联" : "作业材料中的跨课程联系"}</span></div>
        <div className="portfolio-relation-list">
          {related.map(edge => <button className="secondary-button" key={edge.id} type="button"
            aria-pressed={selectedId === edge.id} onClick={() => choose(group, edge)}>
            {edge.label}{review.has(edge.id) ? " · 待核对" : ""}
          </button>)}
          {mode === "personal" && !related.length && <p className="portfolio-no-relations">此课程暂无已校对的跨课程关联。</p>}
        </div>
        {mode === "personal" && <CourseProgressChart rows={rows} active={group} onSelect={item => choose(item)} />}
      </section>
      <aside className="atlas-inspector portfolio-inspector" aria-label="选中课程">
        <div className="portfolio-summary-label"><ChartNoAxesCombined size={16} aria-hidden="true" />{course?.code ?? "个人讲义"}</div>
        <h2>{portfolioCourseName(group)}</h2>
        {mode === "examples" && course && <p>{course.summary}</p>}
        <CourseMeasures stats={selectedProgress} topicCount={mode === "examples" ? course?.topics.length : undefined} showMaterials={mode === "personal"} />
        {selected && <section className="portfolio-connection" aria-label="连线依据">
          <h3>{selected.label}</h3>
          {exampleRelation && <>
            <p>{exampleRelation.reason}</p>
            <ul>{[["from", exampleRelation.from, exampleRelation.fromTopic], ["to", exampleRelation.to, exampleRelation.toTopic]].map(([side, id, topicId]) =>
              <li key={side}>{courseFor(id)?.code} · {courseFor(id)?.topics.find(topic => topic.id === topicId)?.source}</li>)}</ul>
          </>}
          {personalRelation && <PersonalRelationEvidence relation={personalRelation} />}
          <div className="portfolio-actions">
            <button className="text-button" type="button" onClick={() => toggleReview(selected.id)}>{review.has(selected.id) ? "取消待核对" : "标为待核对"}</button>
            <button className="text-button" type="button" onClick={() => choose(selected.from === group ? selected.to : selected.from, selected)}>
              查看关联课程 <ArrowRight size={14} aria-hidden="true" /></button>
          </div>
        </section>}
        <div className="portfolio-actions">
          {mode === "examples" && course && <Link className="primary-button" href={courseViewHref(course.id)}>查看材料主题</Link>}
          {mode === "personal" && <Link className="text-button" href="/courses/import">导入或校对讲义</Link>}
          {mapLink && <Link className="text-button" href={mapLink}>打开关联知识图谱</Link>}
        </div>
      </aside>
    </div>
  </main>;
}
