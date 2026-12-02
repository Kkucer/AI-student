"use client";

import Link from "next/link";
import { Download } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { diagnosticFindingHref, isMaterialFindingResolved, useDiagnosticReports, useMaterialDiagnosticView,
  type DiagnosticReport, type Finding } from "@/lib/diagnostics";
import type { MaterialDiagnosticCheck } from "@/lib/material-diagnosis";
import { materialMapHref, materialPracticeHref, materialRouteIds, materialSourceHref } from "@/lib/material-graph";
import { archivedMaterialNote, materialListeningNotes, snapshotMaterialNote, type MaterialNote } from "@/lib/material-notes";
import { getPublishedCriterion, materialPointKey, materialPracticeStatus, materialReviewSchedule, practiceContext, practiceLocalReply, practiceMarkdown } from "@/lib/material-practice";
import { concludeMaterialTurn, editMaterialStep, failMaterialTurn, queueMaterialTurn, rememberMaterialNoteSnapshots,
  retryMaterialTurn, updateMaterialSession } from "@/lib/material-practice-store";
import { useMaterialJobs, usePublishedMaterials } from "@/lib/material-store";
import { locationLabel, materialExcerpt, materialTranscriptLabel, type PublishedMaterial } from "@/lib/material-types";
import { downloadNote } from "@/lib/obsidian-vault";
import { materialPrerequisiteGuide } from "@/lib/prerequisite-guide";
import { useReviewClock, useReviewRecords } from "@/lib/review-store";
import { acknowledgeStudentReply, emptySession, updateChatDraft, useStudy, type Message } from "@/lib/study";
import { modelProviders } from "@/lib/tutor-provider";
import { stepHasContent } from "@/lib/notebook";
import type { TutorReply } from "@/lib/tutor";
import { workspaceOwner } from "@/lib/workspace-storage";
import { Status } from "./knowledge-map";
import { MathPreview } from "./math";
import { MaterialDiagnosisLinks } from "./material-diagnosis-links";
import { MaterialReviewAction } from "./material-review-action";
import { MaterialNotePreview, MaterialTurnEvidence } from "./material-note-view";
import { PrerequisiteGuide } from "./prerequisite-guide";
import { restoreChatFocus, StudentChat } from "./student-chat";
import "./material-source.css";

type PracticePoint = PublishedMaterial["points"][number];
type FocusedDiagnostic = { report: DiagnosticReport; finding: Finding; check: MaterialDiagnosticCheck };

export function MaterialPractice({ materialId, pointId, route = [], returnMap, diagnostic, edition, linkedTurn }: {
  materialId: string; pointId: string; route?: string[]; returnMap?: string;
  diagnostic?: Pick<MaterialDiagnosticCheck, "reportId" | "findingId">;
  edition?: string; linkedTurn?: string;
}) {
  const materials = usePublishedMaterials();
  const jobs = useMaterialJobs();
  const reports = useDiagnosticReports();
  const { data, ready } = useStudy();
  const material = materials.find(item => item.id === materialId);
  const point = material?.points.find(item => item.id === pointId);
  const active = material && point ? materialPointKey(material, point) : undefined;
  if (edition && edition !== active) {
    const record = data.materialPractice?.[edition];
    const note = record && archivedMaterialNote(edition, record, materials);
    const opened = note?.materialId === materialId && note.pointId === pointId ? note : undefined;
    return <ArchivedMaterialPractice note={opened} ready={ready} activeHref={active ? materialPracticeHref(materialId, pointId) : undefined}
      linkedTurn={linkedTurn}/>;
  }
  if (!material || !point) return <main id="main-content" className="material-source-page">
    <h1>讲义练习</h1><p role="status">正在读取讲义。请确认当前工作区已发布该知识点。</p>
    <Link className="text-button" href={returnMap ?? materialMapHref(materialId, pointId)}>{returnMap ? "返回总知识地图" : "返回讲义图谱"}</Link>
  </main>;
  const id = materialPointKey(material, point);
  const criterion = getPublishedCriterion(point, jobs.find(job => job.id === materialId));
  const report = diagnostic && reports.find(item => item.id === diagnostic.reportId && item.comparison?.edition === id);
  const finding = report && report.findings.find(item => item.id === diagnostic?.findingId && item.confirmed && !item.dismissed);
  const evidence = finding && finding.material;
  const source = evidence && material.blocks.find(block => block.id === evidence.blockId && point.blockIds.includes(block.id));
  const focused = diagnostic && report && finding && evidence && source && materialExcerpt(source).includes(evidence.sourceQuote) ?
    { report, finding, check: { ...diagnostic, question: finding.question, sourceQuote: evidence.sourceQuote } } : undefined;
  return <Practice key={id} id={id} material={material} point={point} criterion={criterion} route={materialRouteIds(material, route)}
    returnMap={returnMap} diagnostic={focused} linkedTurn={linkedTurn}/>;
}

function ArchivedMaterialPractice({ note, ready, activeHref, linkedTurn }: {
  note?: MaterialNote; ready: boolean; activeHref?: string; linkedTurn?: string;
}) {
  const evidence = note && linkedTurn ? materialListeningNotes(note).find(entry => entry.message.id === linkedTurn) : undefined;
  return <main id="main-content" className="material-source-page material-practice-page">
    <div className="material-page-top">
      <Link className="text-button" href="/notes#material-notes">返回学习笔记</Link>
      {activeHref && <Link href={activeHref} className="text-button">查看当前讲解</Link>}
    </div>
    <p className="atlas-inspector-kicker">{note?.snapshot.materialTitle ?? "历史讲解"}</p>
    <h1>{note?.snapshot.title ?? "讲义笔记"}</h1>
    <section className="material-source-card material-practice-paper">
      {note ? <>
        <p className="material-extraction-caption">讲义历史版本 · 只读</p>
        {evidence && <MaterialTurnEvidence entry={evidence} />}
        {linkedTurn && !evidence && <p className="material-extraction-caption">当前笔记没有这轮对话。</p>}
        <MaterialNotePreview note={note} />
      </> : <p role="status">{ready ? "当前工作区没有这版讲解记录。" : "正在读取历史讲解…"}</p>}
    </section>
  </main>;
}

function Practice({ id, material, point, criterion, route, returnMap, diagnostic, linkedTurn }: {
  id: string; material: PublishedMaterial; point: PracticePoint; criterion?: string; route: string[]; returnMap?: string;
  diagnostic?: FocusedDiagnostic; linkedTurn?: string;
}) {
  const { data, ready } = useStudy();
  const record = data.materialPractice?.[id];
  const session = record?.session ?? emptySession;
  const target = session.steps[0] ?? null;
  const pending = session.pending;
  const role = session.studentRole ?? "strict";
  const records = useReviewRecords();
  const { gaps, findings } = useMaterialDiagnosticView();
  const findingsForPoint = findings.filter(item => item.target.edition === id);
  const now = useReviewClock();
  const schedule = materialReviewSchedule(record, records[id]);
  const status = materialPracticeStatus(record, schedule?.dueAt, now, gaps.has(id));
  const prerequisites = materialPrerequisiteGuide(material, point, candidate => {
    if (candidate === point) return status;
    const key = materialPointKey(material, candidate);
    const prior = data.materialPractice?.[key];
    return materialPracticeStatus(prior, materialReviewSchedule(prior, records[key])?.dueAt, now, gaps.has(key));
  }, route);
  const [open, setOpen] = useState(false);
  const [chatAnchor, setChatAnchor] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [historical, setHistorical] = useState<Message>();
  const launcher = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const snapshot = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const clues = material.links.filter(link => link.to === point.id).flatMap(link => material.points.filter(item => item.id === link.from));
  const body = useMemo(() => practiceContext(material, point, criterion), [material, point, criterion]);
  const note = useMemo(() => ({ key: id, materialId: material.id, pointId: point.id,
    snapshot: snapshotMaterialNote(material, point), session }), [id, material, point, session]);
  const linkedEntry = useMemo(() => linkedTurn ? materialListeningNotes(note).find(entry => entry.message.id === linkedTurn) : undefined,
    [linkedTurn, note]);
  const available = body.source.trim().length >= 4 && (!point.edition || !!criterion);
  const model = data.tutorMode === "model" && available;
  const mode = consent && model ? "model" : "local";
  const provider = data.tutorProvider ?? "openai";
  const chatTarget = chatAnchor ? session.messages.find(turn => turn.id === chatAnchor)?.step ?? target : target;
  const supporting = target && session.messages.findLast(turn => turn.role === "student" && turn.step.id === target.id &&
    turn.step.revision === target.revision && turn.assessment?.outcome === "explained");
  const previous = pending ? session.messages.findLast(turn => turn.role === "user" && turn.id !== pending.requestId &&
    turn.step.id === pending.step.id && turn.step.revision === pending.step.revision &&
    turn.materialCheck?.findingId === pending.materialCheck?.findingId && turn.materialCheck?.reportId === pending.materialCheck?.reportId)?.text ?? "" : "";
  const focusId = diagnostic?.check.findingId;
  const focusedResolved = diagnostic && isMaterialFindingResolved(diagnostic.report, diagnostic.finding, data.materialPractice);

  useEffect(() => {
    if (record && !record.note && session.steps.some(stepHasContent)) rememberMaterialNoteSnapshots([{ key: id, note: note.snapshot }]);
  }, [id, note, record, session.steps]);

  useEffect(() => {
    if (focusId && window.location.hash === "#explanation") editor.current?.focus();
  }, [focusId]);

  const markSeen = useCallback((replyId: string) => {
    updateMaterialSession(id, saved => acknowledgeStudentReply(saved, replyId));
  }, [id]);

  useEffect(() => {
    const requestId = pending?.requestId;
    if (!pending || !requestId || pending.error) return;
    const owner = workspaceOwner();
    if (pending.tutor?.mode !== "model") {
      const timer = window.setTimeout(() => {
        if (workspaceOwner() === owner) concludeMaterialTurn(id, requestId, practiceLocalReply(pending.text, pending.tutor?.role ?? "strict"));
      }, 400);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    const guarded = () => !controller.signal.aborted && workspaceOwner() === owner;
    if (!available) {
      const timer = window.setTimeout(() => {
        if (guarded()) failMaterialTurn(id, requestId, "此设备缺少发布时的原文或考察点。");
      }, 0);
      return () => window.clearTimeout(timer);
    }
    fetch("/api/tutor/material", {
      method: "POST", headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(23000)]),
      body: JSON.stringify({
        ...body, requestId, revision: pending.step.revision, stepId: pending.step.id,
        explanation: pending.text, formula: pending.step.formula, role: pending.tutor.role,
        previous, provider: pending.tutor.provider, expectedOwner: owner,
        ...(pending.materialCheck ? { diagnostic: { question: pending.materialCheck.question, sourceQuote: pending.materialCheck.sourceQuote } } : {}),
      }),
    }).then(async response => {
      const result = await response.json() as { requestId?: string; reply?: TutorReply; message?: string };
      if (!response.ok) throw new Error(result.message ?? "讲义评估未完成。");
      if (result.requestId !== requestId || !result.reply || result.reply.mode !== "model" || typeof result.reply.text !== "string") {
        throw new Error("讲义评估格式不正确。");
      }
      if (guarded()) concludeMaterialTurn(id, requestId, result.reply);
    }).catch((error: unknown) => {
      if (guarded()) failMaterialTurn(id, requestId, error instanceof Error && error.name !== "TypeError" ? error.message : "无法连接评估服务。");
    });
    return () => controller.abort();
  }, [available, body, id, pending, previous]);

  function start(element: HTMLElement, anchor: string | null = null) {
    trigger.current = element;
    setChatAnchor(anchor);
    setOpen(true);
  }

  function close(focus = true) {
    setOpen(false);
    if (focus) requestAnimationFrame(() => restoreChatFocus(trigger.current, launcher.current));
  }

  function focusExplanation() {
    close(false);
    requestAnimationFrame(() => editor.current?.focus());
  }

  function submit(event: MouseEvent<HTMLButtonElement>) {
    if (!target?.text.trim() || pending) return;
    queueMaterialTurn(id, target.text, role, mode, provider, diagnostic?.check);
    start(event.currentTarget);
  }

  function chooseSource(turn: Message) {
    if (target?.id === turn.step.id && target.revision === turn.step.revision) {
      setHistorical(undefined);
      focusExplanation();
    } else {
      setHistorical(turn);
      close(false);
      requestAnimationFrame(() => {
        snapshot.current?.focus({ preventScroll: true });
        snapshot.current?.scrollIntoView({ block: "nearest" });
      });
    }
  }

  return <main id="main-content" className="material-source-page material-practice-page">
    <div className="material-page-top">
      <Link className="text-button" href={returnMap ?? materialMapHref(material.id, point.id, route)}>
        {returnMap ? "返回总知识地图" : route.length ? "返回考前路线图" : "返回讲义图谱"}
      </Link>
      <Link className="text-button" href={materialSourceHref(material.id, point.blockIds[0], point.id, returnMap)}>查看原文</Link>
    </div>
    <p className="atlas-inspector-kicker">{material.title}</p>
    <h1>{point.title}</h1>
    <section className="material-source-card material-practice-paper">
      <div className="material-practice-heading"><h2>我的讲解</h2><Status value={status}/></div>
      <p>用自己的话说明这个概念。哪里用了一个条件，为什么可以用？</p>
      {linkedEntry && <MaterialTurnEvidence entry={linkedEntry} onOpen={button => start(button, linkedEntry.message.id)} />}
      {ready && linkedTurn && !linkedEntry && <p className="material-extraction-caption">当前笔记没有这轮对话。</p>}
      {diagnostic && <section className="material-practice-diagnostic" aria-label="本次补讲卡点">
        <div><h3>{focusedResolved ? "这个卡点已补讲" : "本次补讲卡点"}</h3>
          <Link className="text-button" href={diagnosticFindingHref(diagnostic.report.id, diagnostic.finding.id)}>作业第 {diagnostic.finding.line} 行</Link></div>
        <p>{diagnostic.finding.question}</p>
        <blockquote>{diagnostic.check.sourceQuote}</blockquote>
        {!focusedResolved && !model && <p className="material-extraction-caption">可先在本机练习，联网验收通过后会解除卡点。</p>}
      </section>}
      {!diagnostic && <MaterialDiagnosisLinks items={findingsForPoint} route={route} />}
      {body.blocks.length > 0 && <p className="material-practice-locations">相关原文 {body.blocks.map(blockId => {
        const block = material.blocks.find(item => item.id === blockId);
        return block ? <Link key={block.id} className="text-button" href={materialSourceHref(material.id, block.id, point.id, returnMap)}>
          {locationLabel(block.location)}{block.transcript && " · " + materialTranscriptLabel(block)}</Link> : null;
      })}</p>}
      <PrerequisiteGuide items={prerequisites} />
      {prerequisites.length === 0 && clues.length > 0 && <p className="material-practice-locations">前置概念 {clues.map(clue =>
        <Link key={clue.id} className="text-button" href={materialMapHref(material.id, clue.id, route)}>{clue.title}</Link>)}</p>}
      <label className="material-field">讲解<textarea id="explanation" rows={5} ref={editor} maxLength={6000} placeholder="先写下你自己的解释…"
        value={target?.text ?? ""} onChange={event => editMaterialStep(id, "text", event.target.value)}/></label>
      <label className="material-field">LaTeX 公式<input className="material-formula-input" maxLength={2500}
        value={target?.formula ?? ""} onChange={event => editMaterialStep(id, "formula", event.target.value)}/></label>
      {target?.formula && <MathPreview source={target.formula}/>}
      {model ? <label className="material-practice-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)}/>
        <span>用 {modelProviders[provider].label} 评估。发送本概念的原文摘录、考察点和本次讲解{diagnostic ? "，以及本次卡点问题和讲义引文" : ""}。</span></label>
        : <p className="material-extraction-caption">{available ? "本地引导会提出自查问题。联网验收可从设置启用。" :
          "此设备缺少发布时的原文或考察点，可以用本地引导练习。"}</p>}
      <div className="portfolio-actions">
        <button type="button" className="primary-button" disabled={!target?.text.trim() || !!pending} onClick={submit}>讲给 AI 听</button>
        <MaterialReviewAction id={id} hasCard={!!schedule} />
        <button type="button" className="text-button" disabled={!target} onClick={() =>
          downloadNote(point.title + ".md", practiceMarkdown(material, point, session, window.location.origin,
            findingsForPoint.map(item => ({ question: item.finding.question, reportName: item.reportName, href: item.href }))))}>
          <Download size={15} aria-hidden="true"/>导出笔记
        </button>
      </div>
      {supporting?.assessment?.sourceQuote && <details className="material-practice-evidence">
        <summary>本次验收依据</summary><p>我的讲解 · {supporting.assessment.quote}</p><p>讲义摘录 · {supporting.assessment.sourceQuote}</p>
      </details>}
      {historical && <aside className="step-snapshot" tabIndex={-1} ref={snapshot} aria-labelledby="material-step-snapshot-title">
        <div className="step-snapshot-header">
          <h3 id="material-step-snapshot-title">第 {historical.step.revision} 版讲解</h3>
          <button type="button" className="text-button" onClick={() => { setHistorical(undefined); focusExplanation(); }}>返回当前讲解</button>
        </div>
        <p>{historical.step.text}</p>{historical.step.formula && <MathPreview source={historical.step.formula}/>}
      </aside>}
    </section>
    <StudentChat session={session} opened={open} target={chatTarget} anchor={chatAnchor} role={role} mode={mode} launcherRef={launcher}
      onOpen={start} onClose={() => close()} onWrite={focusExplanation} onJump={chooseSource}
      onRole={studentRole => updateMaterialSession(id, saved => ({ ...saved, studentRole }))}
      onDraft={(value, onlyIfEmpty) => updateMaterialSession(id, saved => updateChatDraft(saved, chatTarget, value.slice(0, 6000), onlyIfEmpty))}
      onSend={value => queueMaterialTurn(id, value, role, mode, provider, diagnostic?.check)} onSeen={markSeen}
      onRetry={local => retryMaterialTurn(id, local)}/>
  </main>;
}
