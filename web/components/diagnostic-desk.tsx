"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { replaceModuleQuery } from "@/lib/module-location";
import { Check, ClipboardList, FileText, ScanText, Upload } from "lucide-react";
import { useAccount } from "@/lib/account-sync";
import { codeFileAccept, codeLineCount, diagnosticLineHref, gitHubCodeHref, isCodeFile, isCodePath, localCodeSource, makeCodeFindings, maxCodeBytes, maxCodeLines, sameCodePath, sameCodeRevision, type CodeDraft, type CodeSource } from "@/lib/code-diagnostics";
import { clearDiagnosticDraft, diagnosticDraftsStored, draftFromReport, emptyDiagnosticDraft, newDiagnosticKey, reportDraftKey, updateDiagnosticDraft, useDiagnosticDrafts, type DiagnosticDraft } from "@/lib/diagnostic-draft";
import { analyze, examples, materialLabels, isFindingResolved, isMaterialFindingResolved, patchFinding, prepareDiagnosticPractice, saveReport, useDiagnosticReports, withDiagnosticPracticeLock, type DiagnosticReport, type Finding, type FindingPatch, type Material } from "@/lib/diagnostics";
import { getConcept } from "@/lib/knowledge";
import { diagnosticRows, materialDiagnosticPracticeHref, sameDiagnosticInput, validatedMaterialDiagnosis } from "@/lib/material-diagnosis";
import { materialSourceHref } from "@/lib/material-graph";
import { materialPointKey } from "@/lib/material-practice";
import { usePublishedMaterials } from "@/lib/material-store";
import { locationLabel } from "@/lib/material-types";
import { useStudy } from "@/lib/study";
import { workspaceOwner } from "@/lib/workspace-storage";
import { CodeExplanation, CodeSourcePicker, CodeSourceText, revealCodeLine } from "./code-diagnostic-source";
import { MaterialDiagnosisControls, type ComparisonInput } from "./material-diagnosis-controls";
import "./study-tools.css";

const allowedFiles = ".md,.markdown,.tex,.txt," + codeFileAccept;
const findingConcept = (item: Finding) => item.conceptId ? getConcept(item.conceptId) : undefined;

function CodeOrigin({ source }: { source: CodeSource | CodeDraft }) {
  return <p className="code-origin">
    <span>{source.kind === "github" ? source.repository : "本地来源"}</span><code>{source.path}</code>
    {source.kind === "github" && <a className="text-button" href={gitHubCodeHref(source.repository, source.commit, source.path)} target="_blank" rel="noreferrer" aria-label={`查看提交 ${source.commit} 的源文件`}>{source.commit.slice(0, 8)}</a>}
  </p>;
}

export function DiagnosticDesk({ initialId, initialDraft }: { initialId?: string; initialDraft?: boolean }) {
  const { account, status } = useAccount();
  const owner = account?.id ?? null;
  return <DiagnosticDeskContent key={(owner ?? "guest") + ":" + (initialId ?? "") + ":" + !!initialDraft}
    owner={owner} workspaceReady={status !== "loading"} initialId={initialId} initialDraft={initialDraft} />;
}

function DiagnosticDeskContent({ initialId, initialDraft, owner, workspaceReady }: {
  initialId?: string; initialDraft?: boolean; owner: string | null; workspaceReady: boolean;
}) {
  const router = useRouter();
  const reports = useDiagnosticReports();
  const { data } = useStudy();
  const materials = usePublishedMaterials();
  const drafts = useDiagnosticDrafts(owner, workspaceReady);
  const [selected, setSelected] = useState(initialId ?? "");
  const [editor, setEditor] = useState(() => !initialId ? newDiagnosticKey : initialDraft ? reportDraftKey(initialId) : null);
  const [draftStored, setDraftStored] = useState(() => diagnosticDraftsStored(owner));
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [temporary, setTemporary] = useState<{ report: DiagnosticReport; editor?: string } | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const fileRequest = useRef(0);
  const compareRequest = useRef<AbortController>(null);
  const currentReport = temporary?.report.id === selected ? temporary.report : reports.find(item => item.id === selected);
  const report = workspaceReady ? currentReport : undefined;
  const drafting = !!editor || !report;
  const draftKey = editor ?? newDiagnosticKey;
  const draft = drafts[draftKey] ?? (report && draftKey === reportDraftKey(report.id) ? draftFromReport(report) : emptyDiagnosticDraft);
  const { kind, name, text, codeDraft, reference } = draft;
  const comparedMaterial = materials.find(item => item.id === report?.comparison?.materialId);
  const comparedPoint = comparedMaterial?.points.find(item => item.id === report?.comparison?.pointId);
  const comparisonCurrent = comparedMaterial && comparedPoint && report?.comparison?.edition === materialPointKey(comparedMaterial, comparedPoint);
  const comparedRows = report?.comparison ? diagnosticRows(report.text) : [];
  useEffect(() => () => { fileRequest.current++; compareRequest.current?.abort(); }, []);

  useEffect(() => {
    if (report?.id !== initialId || !initialId || drafting) return;
    const hash = window.location.hash.slice(1);
    if (hash.startsWith("finding-")) document.getElementById(hash)?.focus();
  }, [drafting, initialId, report?.id]);

  function pause() {
    compareRequest.current?.abort();
    fileRequest.current++;
    setRunning(false);
    setError("");
  }

  function showEditor(key: string, reportId = "") {
    pause();
    setEditor(key);
    setSelected(reportId);
    setTemporary(null);
    replaceModuleQuery({ report: reportId, draft: reportId ? "1" : "" }, "");
  }

  function setDraft(change: Partial<DiagnosticDraft>) {
    if (!workspaceReady || owner !== workspaceOwner()) return;
    if (!editor) showEditor(newDiagnosticKey);
    setDraftStored(updateDiagnosticDraft(owner, draftKey, draft, change));
  }

  function showReport(id: string, completedDraft?: string) {
    if (completedDraft) setDraftStored(clearDiagnosticDraft(owner, completedDraft));
    setSelected(id);
    setEditor(null);
    setTemporary(null);
    setError("");
    replaceModuleQuery({ report: id, draft: "" }, "");
  }

  function changeKind(value: Material) {
    if (value === kind) return;
    pause();
    setDraft({ kind: value, codeDraft: null, reference: value === "code" ? undefined : reference });
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    compareRequest.current?.abort();
    setRunning(false);
    const request = ++fileRequest.current;
    if (file.size > maxCodeBytes) { setError("请选择 256 KB 以内的文本文件。"); return; }
    try {
      const bytes = await file.arrayBuffer();
      if (request !== fileRequest.current) return;
      const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (content.includes("\u0000")) { setError("请选择 UTF-8 编码的文本文件。"); return; }
      const code = isCodeFile(file.name);
      setDraft({ text: content, name: file.name, kind: code ? "code" : kind, reference: undefined,
        codeDraft: code ? { kind: "local", path: file.name } : null });
      setError("");
    } catch { if (request === fileRequest.current) setError("无法读取文件，请检查 UTF-8 编码或直接粘贴内容。"); }
  }

  async function run(comparison?: ComparisonInput) {
    if (running || !workspaceReady || owner !== workspaceOwner()) return;
    if (comparison && (kind === "code" || data.tutorMode !== "model")) return;
    if (!text.trim()) { setError("请先导入文件或输入要检查的文字。"); return; }
    if (new Blob([text]).size > maxCodeBytes) { setError("请分段输入，每次最多 256 KB。"); return; }
    if (kind === "code" && codeLineCount(text) > maxCodeLines) { setError(`代码最多 ${maxCodeLines} 行，请先选择要讲解的部分。`); return; }
    const request = ++fileRequest.current;
    let codeSource: CodeSource | undefined;
    const controller = comparison ? new AbortController() : undefined;
    if (controller) compareRequest.current = controller;
    setRunning(true);
    try {
      if (kind === "code") {
        if (codeDraft?.kind === "github") {
          const { repository, path, commit } = codeDraft;
          codeSource = { kind: "github", repository, path, commit };
        } else {
          const label = name.trim();
          codeSource = await localCodeSource(codeDraft?.path ?? (isCodePath(label) ? label : materialLabels.code), text);
        }
      }
      if (request !== fileRequest.current || owner !== workspaceOwner()) return;
      const currentSource = codeSource;
      const versions = currentSource ? reports.filter(item => item.codeSource && sameCodePath(item.codeSource, currentSource)) : [];
      const duplicate = currentSource ? versions.find(item => item.codeSource && sameCodeRevision(item.codeSource, currentSource)) :
        reports.find(item => !item.codeSource && sameDiagnosticInput(item, { kind, text, comparison: comparison?.target }));
      if (duplicate) {
        showReport(duplicate.id, draftKey);
        return;
      }
      let findings: Finding[];
      if (comparison && controller) {
        const requestId = crypto.randomUUID();
        const response = await fetch("/api/material/diagnose", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...comparison.context, lines: comparison.lines, kind, requestId, provider: data.tutorProvider ?? "openai", expectedOwner: owner }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(23000)]),
        });
        const value = await response.json().catch(() => null);
        if (!response.ok || value?.requestId !== requestId || !Array.isArray(value?.reply?.findings)) {
          throw new Error(value?.message || "讲义对照未完成，可重试。");
        }
        findings = validatedMaterialDiagnosis(comparison.lines, comparison.context.sources, value.reply.findings)
          .map(({ line, source, question, blockId, sourceQuote }) => ({ id: crypto.randomUUID(), line, source, question, material: { blockId, sourceQuote } }));
      } else {
        findings = analyze(text, kind);
        if (currentSource) findings.push(...makeCodeFindings(text, versions[0], versions[1], codeDraft?.kind === "github" ? codeDraft.history : []));
      }
      if (request !== fileRequest.current || owner !== workspaceOwner() || controller?.signal.aborted) return;
      const result = { id: crypto.randomUUID(), name: name.trim() || materialLabels[kind], kind, text, created: new Date().toISOString(),
        findings, codeSource, ...(comparison ? { comparison: comparison.target } : {}) };
      try {
        saveReport(result);
        showReport(result.id, draftKey);
      } catch {
        setSelected(result.id);
        setEditor(null);
        setTemporary({ report: result, editor: draftKey });
        setError("当前报告还未保存。可以重试，或返回草稿。");
      }
    } catch (cause) {
      if (request === fileRequest.current && owner === workspaceOwner() && !controller?.signal.aborted) {
        setError(comparison && cause instanceof Error && !["TimeoutError", "TypeError"].includes(cause.name) ? cause.message :
          comparison ? "讲义对照未完成。原文已保留，可重试。" : "无法生成代码快照。请重新打开工作台后重试。");
      }
    } finally {
      if (compareRequest.current === controller) compareRequest.current = null;
      if (request === fileRequest.current && owner === workspaceOwner()) setRunning(false);
    }
  }

  function updateFinding(item: Finding, patch: FindingPatch) {
    if (!report || !workspaceReady || owner !== workspaceOwner()) return false;
    const next = { ...report, findings: report.findings.map(f => f.id === item.id ? { ...f, ...patch } : f) };
    try {
      if (reports.some(r => r.id === report.id)) {
        if (!patchFinding(report.id, item.id, patch)) {
          setError("当前卡点已更新，请重新打开报告。");
          return false;
        }
      } else saveReport(next);
      if (temporary) showReport(report.id, temporary.editor);
      else setError("");
      return true;
    } catch { setTemporary({ report: next, editor: temporary?.editor }); setError("修改无法保存到本机。"); return false; }
  }

  async function teach(item: Finding) {
    if (!report || !workspaceReady || owner !== workspaceOwner()) return;
    if (item.material && report.comparison && comparisonCurrent) {
      if (updateFinding(item, { confirmed: true, dismissed: false })) router.push(materialDiagnosticPracticeHref(report.comparison, report.id, item.id));
      return;
    }
    try {
      const href = await withDiagnosticPracticeLock(() => {
        if (workspaceOwner() !== owner) return null;
        return prepareDiagnosticPractice(report, item, patch => updateFinding(item, patch));
      });
      if (href && workspaceOwner() === owner) router.push(href);
    } catch {
      setError("暂时无法准备补讲，请重试。");
    }
  }

  function edit(item: DiagnosticReport) {
    const key = temporary?.editor ?? reportDraftKey(item.id);
    showEditor(key, key === newDiagnosticKey ? "" : key.slice("report:".length));
  }

  const resolvedFinding = (report: DiagnosticReport, finding: Finding) => finding.material ?
    isMaterialFindingResolved(report, finding, data.materialPractice) : isFindingResolved(finding, findingConcept(finding), data.sessions);
  const outstanding = (item: DiagnosticReport) => item.findings.filter(f => !f.dismissed && !resolvedFinding(item, f)).length;

  return <main id="main-content" className="tool-page">
    <div className="tool-page-title"><div><h1>作业诊断</h1><p>定位推导中跳过的理由，或从源文件的一行开始讲解算法。</p></div>
      {drafting && report && <button className="secondary-button" type="button" onClick={() => {
        pause();
        showReport(report.id);
      }}>返回原报告</button>}
      {!drafting && <button className="secondary-button" type="button" disabled={!workspaceReady}
        onClick={() => showEditor(newDiagnosticKey)}>{drafts[newDiagnosticKey] ? "继续诊断草稿" : "新建诊断"}</button>}</div>
    {error && <p className="tool-error" role="alert">{error} {temporary && <button className="text-button" type="button" onClick={() => {
      try {
        if (!workspaceReady || owner !== workspaceOwner()) return;
        saveReport(temporary.report);
        showReport(temporary.report.id, temporary.editor);
      } catch { setError("重试后仍无法保存。"); }
    }}>重试保存</button>}</p>}
    <div className="diagnostic-layout"><section className="tool-surface">
      {drafting || !report ? <>
        <h2><ScanText size={20} />检查学习材料</h2>
        <div className="tool-modes" role="group" aria-label="学习材料类型">
          {(Object.keys(materialLabels) as Material[]).map(value => <button key={value} type="button" disabled={!workspaceReady}
            aria-pressed={kind === value} onClick={() => changeKind(value)}>{materialLabels[value]}</button>)}
        </div>
        {kind === "code" && workspaceReady && <CodeSourcePicker key={draftKey} onLoad={({ draft, text: content }) => {
          pause();
          setDraft({ codeDraft: draft, name: draft.path.split("/").at(-1) ?? draft.path, text: content, reference: undefined });
        }} />}
        <label className="tool-field">材料名称<input value={name} disabled={running || !workspaceReady} maxLength={480}
          placeholder={kind === "code" ? "例如：排序练习" : "例如：功与能课后练习"} onChange={event => setDraft({ name: event.target.value })} /></label>
        {kind === "code" && codeDraft && <CodeOrigin source={codeDraft} />}
        <label className="tool-field">原文<textarea value={text} disabled={running || !workspaceReady} readOnly={kind === "code" && codeDraft?.kind === "github"}
          rows={10} placeholder={kind === "code" ? "粘贴代码，或在上方选择文件…" : "在此粘贴笔记、作业或 LaTeX 推导…"} onChange={event => setDraft({ text: event.target.value })} /></label>
        {!draftStored && <p className="tool-hint" role="status">草稿尚未写入浏览器。<button className="text-button" type="button"
          onClick={() => setDraft({})}>重试保存草稿</button></p>}
        <div className="tool-actions"><button type="button" className="primary-button" disabled={running || !workspaceReady} onClick={() => void run()}><ScanText size={16} />{running ? "正在分析…" : "开始诊断"}</button>
          {kind !== "code" && <>
            <button type="button" className="secondary-button" disabled={running || !workspaceReady} onClick={() => upload.current?.click()}><Upload size={16} />导入文件</button>
            <input hidden ref={upload} type="file" accept={allowedFiles} onChange={importFile} />
          </>}
          {kind === "code" && codeDraft?.kind === "github" && <button type="button" className="secondary-button" disabled={running}
            onClick={() => setDraft({ codeDraft: { kind: "local", path: codeDraft.path } })}>作为本地副本编辑</button>}
          <button type="button" className="text-button" disabled={running || !workspaceReady} onClick={() => {
            pause();
            setDraft({ codeDraft: null, reference: undefined, text: examples[kind], name: materialLabels[kind] + "示例" });
          }}>载入示例</button>
        </div>
        {kind === "code" ? <p className="tool-hint">支持 UTF-8 源文件，单文件最多 256 KB、{maxCodeLines} 行。代码快照和讲解保存在当前浏览器。诊断使用文本规则提出复讲问题。</p> :
          <>
            <p className="tool-hint">支持 Markdown、LaTeX 和纯文本。开始诊断使用「功与能」本地规则。</p>
            <MaterialDiagnosisControls key={draftKey} text={text} materials={materials}
              previous={reference} onSelection={reference => setDraft({ reference })}
              busy={running || !workspaceReady} provider={data.tutorProvider ?? "openai"} model={data.tutorMode === "model"}
              onCompare={selection => void run(selection)} />
          </>}
      </> : <>
        <div className="tool-card-heading"><h2><FileText size={19} />{report.name}</h2><span className="tool-meta">{materialLabels[report.kind]}</span></div>
        {report.codeSource && <CodeOrigin source={report.codeSource} />}
        {report.comparison && <p className="tool-hint">{comparedPoint ? "对照讲义 · " + comparedPoint.title : "讲义对照"}
          {!comparisonCurrent && " · 当前工作区的讲义版本已变化或不可用。可重新诊断。"}
        </p>}
        <p className="tool-description">{report.findings.length ? "发现 " + report.findings.length + " 处可复核的讲解线索，" + outstanding(report) + " 处待处理。" :
          report.comparison ? "所选片段没有找到具备两边引文的待复核项。" : "当前规则没有匹配到待复核片段。仍可查看原文，或改用更完整的推导重新诊断。"}</p>
        <ul className="findings">{report.findings.map(item => {
          const node = findingConcept(item);
          const resolved = resolvedFinding(report, item);
          const status = item.dismissed ? "已排除" : resolved ? item.code ? "讲解已记录" : "已补讲" : item.confirmed ? "待补充" : "待复核";
          const history = item.code?.history;
          const previous = item.code?.previous;
          const remote = report.codeSource?.kind === "github" ? report.codeSource : undefined;
          const sourcePath = history?.path ?? report.codeSource?.path;
          const lineHref = history && remote ? gitHubCodeHref(remote.repository, history.sha, history.path, history.line, history.endLine) : undefined;
          const lines = history && history.endLine > item.line ? `第 ${item.line}–${history.endLine} 行` : `第 ${item.line} 行`;
          const materialBlock = item.material && comparisonCurrent && comparedMaterial?.blocks.find(block => block.id === item.material?.blockId);
          const mapTarget = comparisonCurrent && report.comparison ?
            "/map?" + new URLSearchParams({ material: report.comparison.materialId, point: report.comparison.pointId }) : undefined;
          return <li id={"finding-" + item.id} tabIndex={-1} key={item.id} className={item.dismissed || resolved ? "finding checked" : "finding"}>
            <div className="tool-card-heading"><strong>{node?.name ?? item.code?.title ?? comparedPoint?.title ?? "讲义对照"}</strong><span className="tool-meta">{lines} · {status}</span></div>
            <pre>{item.source}</pre><p>{item.question}</p>
            {item.material && <blockquote className="diagnostic-quote">{item.material.sourceQuote}</blockquote>}
            {item.material && comparedRows[item.line - 1]?.trim() !== item.source && <details className="diagnostic-compare-preview">
              <summary>查看完整作业第 {item.line} 行</summary><pre>{comparedRows[item.line - 1]}</pre>
            </details>}
            <div className="tool-actions">
              {lineHref && <a className="text-button code-lines-link" href={lineHref} target="_blank" rel="noreferrer">{sourcePath} · {lines} · {history?.sha.slice(0, 8)}</a>}
              {!history && sourcePath && <Link className="text-button code-lines-link" href={diagnosticLineHref(report.id, item.line)} onClick={event => {
                if (!reports.some(stored => stored.id === report.id)) event.preventDefault();
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) revealCodeLine(item.line);
              }}>{sourcePath} · {lines}</Link>}
              {previous && <Link className="text-button" href={diagnosticLineHref(previous.reportId, previous.line)}>上一版第 {previous.line} 行</Link>}
              {!item.confirmed && !item.dismissed && <button className="secondary-button" onClick={() => updateFinding(item, { confirmed: true })}>确认卡点</button>}
              {(!!node?.lessonId || !!(item.material && comparisonCurrent)) && !item.dismissed &&
                <button className="secondary-button" onClick={() => void teach(item)}>针对这一步开课</button>}
              {(mapTarget || node) && <Link className="text-button" href={mapTarget ?? "/map?node=" + node?.id}>查看图谱</Link>}
              {materialBlock && report.comparison && <Link className="text-button"
                href={materialSourceHref(report.comparison.materialId, materialBlock.id, report.comparison.pointId)}>讲义{locationLabel(materialBlock.location)}</Link>}
              <button className="text-button" onClick={() => updateFinding(item, { dismissed: !item.dismissed })}>{item.dismissed && <Check size={15} />}{item.dismissed ? "恢复复核" : "排除误报"}</button>
            </div>
            {item.code && !item.dismissed && <CodeExplanation key={report.id} explanation={item.explanation} save={explanation => updateFinding(item, { explanation, confirmed: true })} />}
          </li>;
        })}</ul>
        {report.codeSource ? <CodeSourceText text={report.text} /> : <details className="tool-source"><summary>查看完整原文</summary><pre>{report.text}</pre></details>}
        <button className="text-button" disabled={!workspaceReady} onClick={() => edit(report)}>{drafts[reportDraftKey(report.id)] ?
          "继续编辑草稿" : report.codeSource?.kind === "github" ? "返回代码来源" : "编辑并重新诊断"}</button>
      </>}
    </section><aside className="tool-surface diagnostic-history"><h2><ClipboardList size={19} />诊断记录</h2>
      {(!workspaceReady || reports.length === 0) ? <p className="tool-hint">完成一次诊断后，在这里重看原文和复核进度。</p> :
      <ul>{reports.map(item => <li key={item.id}><button type="button" aria-current={!drafting && item.id === selected ? "true" : undefined} onClick={() => {
        pause();
        showReport(item.id);
      }}><strong>{item.name}</strong>
        <span>{item.codeSource ? `${item.codeSource.path} · ${item.codeSource.kind === "github" ? item.codeSource.commit.slice(0, 8) : item.codeSource.revision.slice(0, 8)}` : materialLabels[item.kind]} · {outstanding(item)} 项待复核</span></button></li>)}</ul>}
    </aside></div>
  </main>;
}
