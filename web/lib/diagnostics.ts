"use client";

import { diagnosticsKey, uuidPattern } from "./account-types";
import { readPart, writePart, workspaceScopeChanged } from "./workspace-storage";
import { useMemo, useSyncExternalStore } from "react";
import { isCodeSource, isGitHubCodeHistory, type CodeFinding, type CodeSource } from "./code-diagnostics";
import { conceptLessonHref, getConcept, type Concept } from "./knowledge";
import {
  diagnosisQuoteMatches, diagnosticQuestionLength, diagnosticQuoteLength, isDiagnosticExcerpt, isMaterialDiagnosticTarget,
  type MaterialDiagnosticEvidence, type MaterialDiagnosticTarget,
} from "./material-diagnosis";
import type { MaterialPracticeRecords } from "./material-practice";
import { newStep, updateSession, useStudy, type Session } from "./study";
import type { LessonId } from "./lessons";

export type Material = "derivation" | "notes" | "code";
export type Finding = {
  id: string;
  conceptId?: string;
  line: number;
  source: string;
  question: string;
  code?: CodeFinding["code"];
  explanation?: string;
  confirmed?: boolean;
  dismissed?: boolean;
  stepId?: string;
  material?: MaterialDiagnosticEvidence;
};
export type DiagnosticReport = {
  id: string;
  name: string;
  kind: Material;
  text: string;
  created: string;
  findings: Finding[];
  codeSource?: CodeSource;
  comparison?: MaterialDiagnosticTarget;
};
export type FindingPatch = Pick<Partial<Finding>, "confirmed" | "dismissed" | "stepId" | "explanation">;

const eventName = "feynman-diagnostics-changed";
const localCodeKey = "feynman.code-diagnostics.v1";
const empty: DiagnosticReport[] = [];
const subscribe = (listener: () => void) => {
  window.addEventListener("storage", listener);
  window.addEventListener(workspaceScopeChanged, listener);
  window.addEventListener(eventName, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(workspaceScopeChanged, listener);
    window.removeEventListener(eventName, listener);
  };
};

function read(key: string) {
  try { return readPart(key) ?? "[]"; }
  catch { return "[]"; }
}

function validFinding(finding: Finding, comparison?: MaterialDiagnosticTarget) {
  if (!finding || typeof finding.id !== "string" || !Number.isSafeInteger(finding.line) || finding.line < 1 ||
    typeof finding.source !== "string" || typeof finding.question !== "string") return false;
  if (comparison) return !!finding.material && uuidPattern.test(finding.id) && isDiagnosticExcerpt(finding.source, diagnosticQuoteLength, 4) &&
    isDiagnosticExcerpt(finding.question, diagnosticQuestionLength, 6) && isDiagnosticExcerpt(finding.material.blockId, 100) &&
    isDiagnosticExcerpt(finding.material.sourceQuote, diagnosticQuoteLength, 4);
  if (finding.conceptId && getConcept(finding.conceptId)) return true;
  return typeof finding.code?.title === "string" && (finding.code.history === undefined || isGitHubCodeHistory(finding.code.history));
}

function decode(raw: string, localCode = false): DiagnosticReport[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return empty;
    return value.filter((report): report is DiagnosticReport => report && typeof report.id === "string" &&
      typeof report.name === "string" && typeof report.text === "string" && typeof report.created === "string" &&
      (localCode ? report.kind === "code" && isCodeSource(report.codeSource) : report.codeSource === undefined) &&
      (report.comparison === undefined || !localCode && isMaterialDiagnosticTarget(report.comparison)) &&
      Array.isArray(report.findings) && report.findings.every((finding: Finding) => validFinding(finding, report.comparison)));
  } catch { return empty; }
}

const readSynced = () => read(diagnosticsKey);
const readLocalCode = () => read(localCodeKey);

export function useDiagnosticReports() {
  const synced = useSyncExternalStore(subscribe, readSynced, () => "[]");
  const localCode = useSyncExternalStore(subscribe, readLocalCode, () => "[]");
  return useMemo(() => [...decode(synced), ...decode(localCode, true)].sort((left, right) => right.created.localeCompare(left.created)), [synced, localCode]);
}

export function diagnosticFindings(reports: DiagnosticReport[], sessions: Partial<Record<LessonId, Session>>) {
  return reports.flatMap(report => report.findings.flatMap(finding => {
    const conceptId = finding.conceptId;
    if (!conceptId) return [];
    return [{
      ...finding, conceptId,
      reportId: report.id,
      reportName: report.name,
      href: diagnosticFindingHref(report.id, finding.id),
      open: !!finding.confirmed && !finding.dismissed && !isFindingResolved(finding, getConcept(conceptId), sessions),
    }];
  }));
}

export function diagnosticFindingHref(reportId: string, findingId: string) {
  return "/diagnostics?report=" + encodeURIComponent(reportId) + "#finding-" + encodeURIComponent(findingId);
}

export function isMaterialFindingResolved(report: DiagnosticReport, finding: Finding, practice?: MaterialPracticeRecords) {
  const evidence = finding.material;
  if (!report.comparison || !evidence) return false;
  const session = practice?.[report.comparison.edition]?.session;
  const step = session?.steps[0];
  if (!session || step?.outcome !== "explained") return false;
  const requests = new Map(session.messages.flatMap(message => {
    const check = message.materialCheck;
    return message.role === "user" && check?.reportId === report.id && check.findingId === finding.id &&
      check.question === finding.question && check.sourceQuote === evidence.sourceQuote &&
      step.id === message.step.id && step.revision === message.step.revision ? [[message.id, message.text] as const] : [];
  }));
  return session.messages.some(message => {
    const proof = message.assessment;
    const explanation = requests.get(message.replyTo ?? "");
    return message.role === "student" && proof?.mode === "model" && proof.outcome === "explained" &&
      isDiagnosticExcerpt(proof.quote, 240, 6) && !!explanation?.includes(proof.quote) &&
      diagnosisQuoteMatches(evidence.sourceQuote, proof.sourceQuote ?? "");
  });
}

export function openMaterialDiagnosticFindings(reports: DiagnosticReport[], practice?: MaterialPracticeRecords) {
  return reports.flatMap(report => {
    const target = report.comparison;
    return !target ? [] : report.findings.flatMap(finding => finding.material && finding.confirmed && !finding.dismissed &&
      !isMaterialFindingResolved(report, finding, practice) ?
      [{ target, finding, reportName: report.name, reportId: report.id, href: diagnosticFindingHref(report.id, finding.id) }] : []);
  });
}

export function useMaterialDiagnosticView() {
  const reports = useDiagnosticReports();
  const { data } = useStudy();
  const practice = data.materialPractice;
  return useMemo(() => {
    const findings = openMaterialDiagnosticFindings(reports, practice);
    return { findings, gaps: new Set(findings.map(item => item.target.edition)) };
  }, [reports, practice]);
}

export function isFindingResolved(finding: Finding, concept: Concept | undefined, sessions: Partial<Record<LessonId, Session>>) {
  if (finding.code) return !!finding.explanation?.trim();
  const step = concept?.lessonId && sessions[concept.lessonId]?.steps.find(item => item.id === finding.stepId);
  if (!step || step.outcome !== "explained") return false;
  return !concept?.point || !!step.evidence?.includes(concept.point);
}

export function saveReport(report: DiagnosticReport) {
  const key = report.codeSource ? localCodeKey : diagnosticsKey;
  const reports = decode(read(key), key === localCodeKey);
  writePart(key, JSON.stringify([report, ...reports.filter(item => item.id !== report.id)]));
  window.dispatchEvent(new Event(eventName));
}

export function patchFinding(reportId: string, findingId: string, patch: FindingPatch) {
  const localCode = decode(read(localCodeKey), true);
  const local = localCode.some(report => report.id === reportId);
  const key = local ? localCodeKey : diagnosticsKey;
  const reports = local ? localCode : decode(read(key));
  if (!reports.some(report => report.id === reportId && report.findings.some(finding => finding.id === findingId))) return false;
  writePart(key, JSON.stringify(reports.map(report => report.id !== reportId ? report : {
    ...report, findings: report.findings.map(finding => finding.id === findingId ? { ...finding, ...patch } : finding),
  })));
  window.dispatchEvent(new Event(eventName));
  return true;
}

function savedDiagnosticReport(reportId: string) {
  return decode(readSynced()).find(item => item.id === reportId) ??
    decode(readLocalCode(), true).find(item => item.id === reportId);
}

export function withDiagnosticPracticeLock<T>(run: () => T) {
  return navigator.locks ? navigator.locks.request("feynman-diagnostic-practice", run) : Promise.resolve().then(run);
}

export function prepareDiagnosticPractice(report: DiagnosticReport, finding: Finding, commit: (patch: FindingPatch) => boolean) {
  const node = finding.conceptId && getConcept(finding.conceptId);
  if (!node || !node.lessonId) return null;

  const latest = savedDiagnosticReport(report.id)?.findings.find(item => item.id === finding.id);
  const linked = latest?.stepId ?? finding.stepId;
  const step = newStep();
  if (linked) step.id = linked;
  if ((!latest?.stepId || !latest.confirmed || latest.dismissed) &&
      !commit({ stepId: step.id, confirmed: true, dismissed: false })) return null;

  const excerpt = report.codeSource ? "" : finding.source + "\n\n";
  step.text = report.name + " · 第 " + finding.line + " 行\n" + excerpt + finding.question + "\n";
  updateSession(node.lessonId, session => {
    if (session.steps.some(item => item.id === step.id)) {
      return session.activeStep === step.id ? session : { ...session, activeStep: step.id };
    }
    return { ...session, steps: [...session.steps, step], activeStep: step.id };
  });
  return conceptLessonHref(node, step);
}

export function prepareSavedDiagnosticPractice(reportId: string, findingId: string) {
  const report = savedDiagnosticReport(reportId);
  const finding = report?.findings.find(item => item.id === findingId);
  if (!report || !finding?.confirmed || finding.dismissed) return null;
  return prepareDiagnosticPractice(report, finding, patch => patchFinding(reportId, findingId, patch));
}

export const materialLabels: Record<Material, string> = { derivation: "推导作业", notes: "学习笔记", code: "代码片段" };

export const examples: Record<Material, string> = {
  derivation: "# 动能定理\n合外力的功等于动能的变化。\n由 ma dx = mv dv，积分即可。\n所以机械能守恒。",
  notes: "# 功与能\n恒力做功 W = Fs。\n动能取决于质量。\n两个量的单位相同，所以可以直接替换。", 
  code: "def kinetic_energy(mass, velocity):\n    return 0.5 * mass * velocity\n\ndef work(force, displacement):\n    return force * displacement",
};

export function analyze(text: string, kind: Material): Finding[] {
  const rows = text.split(/\r?\n/);
  const findings: Finding[] = [];
  const normalized = text.toLowerCase().replace(/[\s{}$*·\\,]/g, "");
  const defined = /dx=vdt/.test(normalized) && /dv=adt/.test(normalized) || /链式法则|cha[in]+rule|dv\/dx|dv.*frac.*dx/.test(normalized);
  const mentionsAngle = /夹角|同向|同一直线|平行|方向分量|cos|点积|dot\(/i.test(text);
  const isolated = /只.{0,4}(重力|保守力|弹力).{0,3}做功|非保守力.{0,10}(为零|不做功)|无摩擦|忽略.{0,4}阻力/.test(text);
  const add = (index: number, conceptId: string, question: string) => {
    findings.push({ id: conceptId + "-" + (index + 1), conceptId, line: index + 1, source: rows[index], question });
  };

  rows.forEach((line, index) => {
    const compact = line.toLowerCase().replace(/[\s{}$*·\\,]/g, "");
    if (/a(?:d|mathrmd)x.*v(?:d|mathrmd)v/.test(compact) && !defined) {
      add(index, "substitution", "这行把加速度与位移换成了速度与速度增量。两者为什么可以互换？");
    }
    if (/单位(相同|一样|相等)|量纲(相同|一致)/.test(line) && /等于|相等|替换/.test(line) && !/不代表|不能|不足|未必|并非/.test(line)) {
      add(index, "kinetic-energy-theorem", "相同量纲能支持哪些判断？还需要什么依据才能建立等式？");
    }
    if (/机械能守恒|e[k_k]+\+e[p_p]+=/.test(compact) && !isolated && !/不守恒|何时|是否|条件|判断/.test(line)) {
      add(index, "mechanical-energy", "你选了哪个系统？哪些力在这段运动中做了功？");
    }
    if ((/w=fs(?:[。.,;]|$)/.test(compact) || (/force\s*\*\s*displacement/i.test(line))) && !mentionsAngle) {
      add(index, "work", "这里把力与位移直接相乘，对两者方向作了什么假设？");
    }
    if (kind === "code" && /(?:mass|\bm\b)\s*\*\s*(?:velocity|speed|v)\b/i.test(line) &&
      /kinetic|动能/.test(rows.slice(Math.max(0, index - 3), index + 1).join(" ").toLowerCase()) &&
      !/(?:velocity|speed|\bv\b)\s*(?:\*\*\s*2|\*\s*(?:velocity|speed|v)\b)|pow\s*\(/i.test(line)) {
      add(index, "kinetic-energy", "把这个函数的速度参数加倍，输出会怎样变化？是否符合动能的速率依赖？");
    }
    if (kind === "notes" && /动能.{0,8}(取决于|只与|依赖).{0,5}质量/.test(line) && !/速率|速度|运动快慢/.test(rows.slice(index, index + 2).join(" "))) {
      add(index, "kinetic-energy", "笔记里写到了质量。质量相同、运动状态不同的两个物体，动能一定一样吗？");
    }
  });
  return findings;
}
