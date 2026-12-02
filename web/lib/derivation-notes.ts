import { evaluate } from "./demo";
import type { LessonId } from "./lessons";
import { roleQuestion, type StudentRole } from "./tutor";

export type NoteMark = { id: string; quote: string; question: string; hint?: string; source: "local" | "model" };
export type NotesMode = "sync" | "manual";
export type NotesState = {
  text: string;
  phase: "writing" | "reviewing";
  mode: NotesMode;
  marks: NoteMark[];
  analyzedText: string;
  analyzing?: boolean;
  error?: string;
  analyzedAt?: number;
  /** 已经通过「加到对话」处理过的标黄 ID。 */
  asked?: string[];
};

export const emptyNotes: NotesState = { text: "", phase: "writing", mode: "sync", marks: [], analyzedText: "" };
export const maxNotesLength = 8000;
export const maxMarks = 8;

const formulaPattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

export function extractFormulas(text: string) {
  return [...text.matchAll(formulaPattern)].map(match => (match[1] ?? match[2]).trim()).filter(Boolean);
}

/** 光标所在位置的公式（含 $ 或 $$ 包裹的范围）。光标不在公式里时返回 undefined。 */
export function formulaAt(text: string, caret: number) {
  for (const match of text.matchAll(formulaPattern)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (caret > start && caret <= end) return { source: (match[1] ?? match[2]).trim(), display: match[1] !== undefined, start, end };
  }
  return undefined;
}

export function stripFormulas(text: string) {
  return text.replace(formulaPattern, " ");
}

export function markId(quote: string) {
  let hash = 5381;
  for (const char of quote.trim()) hash = ((hash << 5) + hash + char.codePointAt(0)!) | 0;
  return "m" + (hash >>> 0).toString(36);
}

const claimMarker = /所以|因此|故而?|可得|得到|得出|显然|易知|不难|直接|容易|于是|从而|=/;
const reasonMarker = /因为|由于|根据|依据|按照|定义|条件|成立|理由|假设|设\s|原因|因|这是/;

function cleanLine(line: string) {
  return line.replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)、]\s+|>\s*)/, "").trim();
}

/** 本地规则：复用已有的评估函数，逐行找出缺依据或有物理问题的位置。 */
export function analyzeNotesLocal(lessonId: LessonId, text: string, role: StudentRole, historyTopic?: string): NoteMark[] {
  const marks: NoteMark[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s{0,3}#{1,6}\s/.test(raw)) continue;
    const line = cleanLine(raw);
    if (line.replace(/\$/g, "").trim().length < 3 || seen.has(line)) continue;
    const formulas = extractFormulas(line);
    const prose = stripFormulas(line).replace(/[\s,，。.;；:：]/g, "");
    const claims = formulas.length > 0 || claimMarker.test(line);
    if (!claims) continue;
    const local = evaluate(lessonId, formulas.join(" "), line, "");
    if (local.outcome === "explained") continue;
    const hasReason = reasonMarker.test(stripFormulas(line));
    const specific = local.hint !== "justification" && local.hint !== "example";
    const bareFormula = formulas.length > 0 && prose.length < 6;
    if (!(specific || bareFormula || !hasReason)) continue;
    seen.add(line);
    marks.push({
      id: markId(line), quote: line, hint: local.hint, source: "local",
      question: roleQuestion(local, role, local.text, historyTopic).text,
    });
    if (marks.length >= maxMarks) break;
  }
  return marks;
}

/** 模型返回的标黄必须是原文逐字片段，其余丢弃。 */
export function validateModelMarks(text: string, value: unknown): NoteMark[] {
  if (!Array.isArray(value)) return [];
  const marks: NoteMark[] = [];
  for (const item of value) {
    const quote = typeof item?.quote === "string" ? item.quote.trim() : "";
    const question = typeof item?.question === "string" ? item.question.trim() : "";
    if (quote.length < 2 || quote.length > 300 || !question || question.length > 240 || !text.includes(quote)) continue;
    if (marks.some(mark => mark.quote === quote)) continue;
    marks.push({ id: markId(quote), quote, question, hint: typeof item.hint === "string" ? item.hint : undefined, source: "model" });
    if (marks.length >= maxMarks) break;
  }
  return marks;
}

export type LocatedMark = { mark: NoteMark; start: number; end: number };

/**
 * 在当前文本中定位标黄。原句被改动后找不到，标黄就暂时消失，等待下一次分析。
 */
export function locateMarks(text: string, marks: NoteMark[]): LocatedMark[] {
  const located: LocatedMark[] = [];
  for (const mark of marks) {
    const start = text.indexOf(mark.quote);
    if (start < 0) continue;
    const end = start + mark.quote.length;
    if (located.some(item => start < item.end && end > item.start)) continue;
    located.push({ mark, start, end });
  }
  return located.sort((a, b) => a.start - b.start);
}

/** 把自由书写的段落转换成分步讲解，供复习卡、笔记和知识图谱使用。 */
export function notesToSteps(text: string) {
  return text.split(/\n\s*\n/).map(block => block.trim()).filter(block => block.replace(/[#>*\-\s$]/g, "").length > 0)
    .map(block => ({ text: block, formula: extractFormulas(block).join("\n") }));
}

export function stepMarkdown(step: { text: string; formula: string }) {
  const formula = step.formula.trim();
  if (!formula) return step.text;
  const embedded = extractFormulas(step.text).some(item => item.replace(/\s/g, "") === formula.replace(/\s/g, ""));
  return embedded ? step.text : (step.text ? step.text + "\n\n" : "") + "$$" + formula + "$$";
}

export function splitStepMarkdown(markdown: string) {
  return { text: markdown, formula: extractFormulas(markdown).join("\n") };
}
