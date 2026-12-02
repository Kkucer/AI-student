import { uuidPattern } from "./account-types";
import { materialMapHref, materialPracticeHref, materialSourceHref } from "./material-graph";
import { locationLabel, materialExcerpt, type PublishedMaterial } from "./material-types";
import { describeStep, listeningUserMessage, stepHasContent } from "./notebook";
import type { MaterialPracticeRecord } from "./material-practice";
import type { Session } from "./study";
import { isStudentRole, studentRoles } from "./tutor";

type Point = PublishedMaterial["points"][number];
export type MaterialNoteSnapshot = {
  title: string;
  materialTitle: string;
  sources: { id: string; label: string; excerpt: string }[];
  formulas: string[];
  prerequisites: string[];
};
export type MaterialNote = {
  key: string; materialId: string; pointId: string; snapshot: MaterialNoteSnapshot; session: Session; archived?: boolean;
};
export type MaterialNoteGap = { question: string; reportName: string; href: string };

export function materialNoteKeyParts(key: string) {
  const match = /^material:([^:]+):(.+):([^:]+)$/u.exec(key);
  if (!match || !uuidPattern.test(match[1]) || match[2].length > 100 || match[3].length > 72) return undefined;
  return { materialId: match[1], pointId: match[2] };
}

export function snapshotMaterialNote(material: PublishedMaterial, point: Point): MaterialNoteSnapshot {
  return {
    title: point.title,
    materialTitle: material.title,
    sources: material.blocks.filter(block => point.blockIds.includes(block.id)).slice(0, 3).map(block => {
      const text = materialExcerpt(block);
      const anchor = point.evidence;
      const excerpt = anchor?.blockId === block.id && anchor.quote?.trim() && text.includes(anchor.quote) ?
        anchor.quote : text.slice(0, 620).trim();
      return { id: block.id, label: locationLabel(block.location), excerpt };
    }),
    formulas: point.formulas.filter(formula => formula.trim() && formula.length <= 1200).slice(0, 6),
    prerequisites: material.links.filter(link => link.to === point.id).flatMap(link =>
      material.points.filter(item => item.id === link.from).map(item => item.title)).slice(0, 12),
  };
}

export function archivedMaterialNote(key: string, record: MaterialPracticeRecord, materials: PublishedMaterial[]): MaterialNote | undefined {
  const address = materialNoteKeyParts(key);
  if (!address || !record.session?.steps?.some(stepHasContent)) return undefined;
  const material = materials.find(item => item.id === address.materialId);
  const point = material?.points.find(item => item.id === address.pointId);
  const snapshot = record.note ?? { title: point?.title ?? "历史知识点", materialTitle: material?.title ?? "历史讲义",
    sources: [], formulas: [], prerequisites: [] };
  return { key, ...address, snapshot, session: record.session, archived: true };
}

export function materialNoteHref(note: Pick<MaterialNote, "key" | "materialId" | "pointId">, turn?: string) {
  const params = new URLSearchParams({ edition: note.key, ...(turn ? { turn } : {}) });
  return materialPracticeHref(note.materialId, note.pointId) + "&" + params + (turn ? "#material-turn-" + encodeURIComponent(turn) : "");
}

export function materialListeningNotes(note: MaterialNote) {
  const current = note.session.steps[0];
  return note.session.messages.flatMap((message, index) => {
    if (message.role !== "student") return [];
    const status = message.assessment?.outcome === "explained" ? "已讲清" : message.assessment?.outcome === "needs-explanation" ? "待补充" : "待验证";
    const active = current?.id === message.step.id && current.revision === message.step.revision;
    const answer = listeningUserMessage(note.session, message, index)?.text;
    const quote = message.assessment?.quote ?? answer;
    return [{ message, active, status, source: materialNoteHref(note, message.id), answer, quote,
      role: isStudentRole(message.assessment?.role) ? studentRoles[message.assessment.role] : "AI 学生" }];
  });
}

export function materialNoteContents(note: MaterialNote) {
  const current = note.session.steps[0];
  const heard = materialListeningNotes(note);
  const supported = current?.outcome === "explained" ?
    heard.findLast(entry => entry.active && entry.status === "已讲清" && entry.message.assessment?.sourceQuote) : undefined;
  const latestQuestion = current?.outcome !== "explained" ? heard.findLast(entry => entry.active &&
    (entry.status === "待补充" || (entry.status === "待验证" && /[？?]/.test(entry.message.text)))) : undefined;
  return { current, heard, supported, latestQuestion };
}

function linked(label: string, href: string, origin: string) {
  return "[" + label + "](" + new URL(href, origin).href + ")";
}

function quote(value: string) {
  return value.trim().split(/\r?\n/u).map(line => "> " + line).join("\n");
}

function formulaBlock(value: string) {
  const source = value.trim();
  const unwrapped = source.replace(/^(?:\$\$([\s\S]*)\$\$|\\\[([\s\S]*)\\\]|\\\(([\s\S]*)\\\)|\$([^$]*)\$)$/u, "$1$2$3$4").trim();
  return "$$\n" + unwrapped + "\n$$";
}

function listeningLines(note: MaterialNote, origin: string, messages = materialListeningNotes(note)) {
  return messages.flatMap(entry => {
    const { message } = entry;
    const answer = entry.answer ?? entry.quote;
    return [
      "### 第 " + message.step.revision + " 版 · " + entry.role + " · " + entry.status,
      linked("查看原对话与讲解", entry.source, origin),
      ...(answer ? ["**我的回答**\n\n" + quote(answer)] : []),
      ...(!entry.active && message.step.text && message.step.text !== answer ? ["**当时的讲解**\n\n" + quote(message.step.text)] : []),
      ...(!entry.active && message.step.formula.trim() ? [formulaBlock(message.step.formula)] : []),
      "**AI 学生**\n\n" + quote(message.text),
      ...(message.assessment?.sourceQuote ? ["**讲义依据**\n\n" + quote(message.assessment.sourceQuote)] : []),
      ...(message.assessment?.misconception && note.session.finishedAt ? ["**纠错练习澄清**\n\n" + quote(message.assessment.misconception)] : []),
    ];
  });
}

export function materialListeningMarkdown(note: MaterialNote, origin: string) {
  return ["# AI 学生听课笔记 · " + note.snapshot.title, note.snapshot.materialTitle,
    linked("查看讲解", materialNoteHref(note), origin), ...listeningLines(note, origin)].join("\n\n") + "\n";
}

export function materialNoteMarkdown(note: MaterialNote, origin: string, gaps: MaterialNoteGap[] = []) {
  const { snapshot } = note;
  const { current, heard, supported, latestQuestion } = materialNoteContents(note);
  const lines = ["# " + snapshot.title, snapshot.materialTitle, linked("查看讲解", materialNoteHref(note), origin)];
  if (!note.archived) lines.push(linked("查看讲义图谱", materialMapHref(note.materialId, note.pointId), origin));
  if (snapshot.sources.length || snapshot.formulas.length) {
    lines.push("## 讲义定义与公式", ...snapshot.sources.flatMap(source => [
      note.archived ? source.label : linked(source.label, materialSourceHref(note.materialId, source.id, note.pointId), origin),
      ...(source.excerpt ? [quote(source.excerpt)] : []),
    ]), ...snapshot.formulas.map(formulaBlock));
  }
  if (current && stepHasContent(current)) {
    lines.push("## 我的讲解 · " + describeStep(current));
    if (current.text.trim()) lines.push(current.text);
    if (current.formula.trim()) lines.push(formulaBlock(current.formula));
  }
  const pending = note.session.pending?.text;
  if (pending && pending !== current?.text) lines.push("## 等待回复的讲解", quote(pending));
  if (supported) {
    lines.push("## 已讲清依据", linked("查看这次验收", supported.source, origin),
      "**我的讲解**\n\n" + quote(supported.quote ?? current?.text ?? ""),
      "**讲义依据**\n\n" + quote(supported.message.assessment?.sourceQuote ?? ""));
  }
  if (gaps.length || latestQuestion) {
    lines.push("## 待补讲");
    for (const gap of gaps) lines.push(linked(gap.reportName, gap.href, origin), quote(gap.question));
    if (latestQuestion) lines.push(linked("查看 AI 追问", latestQuestion.source, origin), quote(latestQuestion.message.text));
  }
  if (heard.length) lines.push("## AI 学生听课笔记", ...listeningLines(note, origin, heard));
  if (snapshot.prerequisites.length) lines.push("## 前置概念", snapshot.prerequisites.map(name => "[[" + name + "]]").join(" · "));
  return lines.join("\n\n") + "\n";
}
