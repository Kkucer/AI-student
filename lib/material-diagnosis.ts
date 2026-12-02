import { uuidPattern } from "./account-types";
import { materialPointKey, materialPracticeHref } from "./material-practice";
import { materialExcerpt, type PublishedMaterial } from "./material-types";

type Point = PublishedMaterial["points"][number];
export type DiagnosticLine = { line: number; text: string };
export type DiagnosticSource = { id: string; text: string };
export type MaterialDiagnosticTarget = { materialId: string; pointId: string; edition: string; start: number };
export type MaterialDiagnosticEvidence = { blockId: string; sourceQuote: string };
export type MaterialDiagnosticCandidate = MaterialDiagnosticEvidence & { line: number; source: string; question: string };
export type MaterialDiagnosticCheck = { reportId: string; findingId: string; question: string; sourceQuote: string };
export type MaterialDiagnosticContext = { title: string; sources: DiagnosticSource[] };

export const diagnosticLineLimit = 36;
export const diagnosticLineLength = 600;
export const diagnosticTextLimit = 7200;
export const diagnosticSourceLimit = 3;
export const diagnosticQuoteLength = 180;
export const diagnosticQuestionLength = 240;

export function diagnosticRows(text: string) {
  return text.split(/\r\n?|\n/);
}

export function diagnosticSample(rows: string[], start: number) {
  const lines: DiagnosticLine[] = [];
  if (!Number.isSafeInteger(start) || start < 1) return lines;
  let remaining = diagnosticTextLimit;
  for (let index = start - 1; index < Math.min(rows.length, start - 1 + diagnosticLineLimit) && remaining > 0; index++) {
    const text = rows[index]?.slice(0, Math.min(remaining, diagnosticLineLength));
    if (!text?.trim()) continue;
    lines.push({ line: index + 1, text });
    remaining -= text.length;
  }
  return lines;
}

export function materialDiagnosticContext(material: PublishedMaterial, point: Point): MaterialDiagnosticContext {
  return { title: point.title.slice(0, 150), sources: material.blocks.filter(block => point.blockIds.includes(block.id))
    .slice(0, diagnosticSourceLimit).map(block => ({ id: block.id, text: materialExcerpt(block) })).filter(block => block.text.trim()) };
}

export function materialDiagnosticTarget(material: PublishedMaterial, point: Point, start: number): MaterialDiagnosticTarget {
  return { materialId: material.id, pointId: point.id, edition: materialPointKey(material, point), start };
}

export function isMaterialDiagnosticTarget(value: unknown): value is MaterialDiagnosticTarget {
  const target = value as MaterialDiagnosticTarget;
  return !!target && typeof target.materialId === "string" && uuidPattern.test(target.materialId) &&
    typeof target.pointId === "string" && target.pointId.length > 0 && target.pointId.length <= 100 &&
    typeof target.edition === "string" && target.edition.startsWith("material:" + target.materialId + ":" + target.pointId + ":") &&
    target.edition.length <= 210 && Number.isSafeInteger(target.start) && target.start >= 1;
}

type DiagnosticInput = { kind: string; text: string; comparison?: MaterialDiagnosticTarget };

export function sameDiagnosticInput(left: DiagnosticInput, right: DiagnosticInput) {
  return left.kind === right.kind && left.text === right.text && left.comparison?.edition === right.comparison?.edition &&
    left.comparison?.start === right.comparison?.start;
}

export function isDiagnosticExcerpt(value: unknown, limit: number, minimum = 1): value is string {
  return typeof value === "string" && value.length <= limit && value.trim().length >= minimum;
}

export function validatedMaterialDiagnosis(lines: DiagnosticLine[], sources: DiagnosticSource[], value: unknown): MaterialDiagnosticCandidate[] {
  if (!Array.isArray(value)) return [];
  const findings = new Map<number, MaterialDiagnosticCandidate>();
  for (const raw of value.slice(0, 12)) {
    if (!raw || typeof raw !== "object") continue;
    const { line, source, blockId, sourceQuote, question } = raw as Partial<MaterialDiagnosticCandidate>;
    if (typeof line !== "number" || !Number.isSafeInteger(line) || findings.has(line) ||
      !isDiagnosticExcerpt(source, diagnosticQuoteLength, 4) || !isDiagnosticExcerpt(blockId, 100) ||
      !isDiagnosticExcerpt(sourceQuote, diagnosticQuoteLength, 4) || !isDiagnosticExcerpt(question, diagnosticQuestionLength, 6) ||
      !lines.some(row => row.line === line && row.text.includes(source.trim())) ||
      !sources.some(block => block.id === blockId && block.text.includes(sourceQuote.trim()))) continue;
    findings.set(line, { line, source: source.trim(), blockId, sourceQuote: sourceQuote.trim(), question: question.trim() });
    if (findings.size >= 6) break;
  }
  return [...findings.values()].sort((left, right) => left.line - right.line);
}

export function diagnosisQuoteMatches(focus: string, assessed: string) {
  return assessed.trim().length >= 4 && (focus.includes(assessed) || assessed.includes(focus));
}

export function materialDiagnosticPracticeHref(target: MaterialDiagnosticTarget, reportId: string, findingId: string, route: readonly string[] = []) {
  return materialPracticeHref(target.materialId, target.pointId, route) + "&" +
    new URLSearchParams({ report: reportId, finding: findingId }) + "#explanation";
}
