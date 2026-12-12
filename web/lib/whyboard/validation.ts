import { readStudyFocus } from "../knowledge-atlas/study-focus";
import type { AtlasCandidate } from "../knowledge-atlas/placement";
import { attachmentCount, attachmentTextLimitForName, type StudyMaterial } from "./attachments";
import type { BoardRequest, ChatTurn } from "./types";

export class BoardError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function hasOnly(record: Record<string, unknown>, keys: string[]) {
  return Object.keys(record).every(key => keys.includes(key));
}
export function readable(value: unknown, max: number): value is string {
  if (typeof value !== "string" || value.length > max || !value.trim()) return false;
  return !Array.from(value).some(char => {
    const code = char.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
  });
}
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9:_-]{1,100}$/.test(value);
function invalid(): never { throw new BoardError(400, "请求格式无效。请检查题目、步骤或输入长度。"); }
function readHistory(input: unknown): ChatTurn[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input) || input.length > 8) return invalid();
  return input.map(item => {
    if (!isRecord(item) || !hasOnly(item, ["role", "content"]) || (item.role !== "assistant" && item.role !== "user") || !readable(item.content, 2000)) return invalid();
    return { role: item.role, content: item.content.trim() };
  });
}
function readMaterials(input: unknown): StudyMaterial[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input) || !input.length || input.length > attachmentCount) return invalid();
  return input.map(item => {
    if (!isRecord(item) || !hasOnly(item, ["name", "text"]) ||
        !readable(item.name, 160) || !readable(item.text, attachmentTextLimitForName(item.name))) return invalid();
    return { name: item.name.trim(), text: item.text.trim() };
  });
}

export function readAtlasTopics(input: unknown): AtlasCandidate[] | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input)) return invalid();
  const seen = new Set<string>();
  return input.map(item => {
    if (!isRecord(item) || !hasOnly(item, ["id", "title", "subject", "summary"]) ||
        !readable(item.id, 200) || !readable(item.title, 180) || !readable(item.subject, 80) ||
        (item.summary !== "" && !readable(item.summary, 180))) return invalid();
    const id = item.id.trim();
    if (seen.has(id)) return invalid();
    seen.add(id);
    return { id, title: item.title.trim(), subject: item.subject.trim(), summary: item.summary.trim() };
  });
}

export function parseBoardRequest(input: unknown): BoardRequest {
  if (!isRecord(input)) return invalid();
  const source = input.source === undefined ? "local" : input.source;
  if (source !== "local" && source !== "model") return invalid();
  if (input.memory !== undefined && input.memory !== "" && !readable(input.memory, 1200)) return invalid();
  const memory = typeof input.memory === "string" ? input.memory.trim() : "";
  const context = { source, ...(memory ? {memory} : {}) } as const;
  const allowed = (...keys: string[]) => hasOnly(input, ["action", "source", "memory", ...keys]);
  if (input.action === "start") {
    const mode = input.mode === undefined ? "auto" : input.mode;
    if (!allowed("question", "mode", "materials", "materialReference", "atlasTopics", "atlasTarget", "studyFocus") || !readable(input.question, 2000) || (mode !== "auto" && mode !== "concept" && mode !== "derivation")) return invalid();
    if ((input.materials !== undefined || input.materialReference !== undefined || input.atlasTopics !== undefined || input.atlasTarget !== undefined || input.studyFocus !== undefined) && source !== "model") return invalid();
    const materials = readMaterials(input.materials);
    if (input.materialReference !== undefined && !readable(input.materialReference, 6000)) return invalid();
    const materialReference = typeof input.materialReference === "string" ? input.materialReference.trim() : "";
    const atlasTopics = readAtlasTopics(input.atlasTopics);
    const atlasTarget = readable(input.atlasTarget, 200) && atlasTopics?.some(topic => topic.id === input.atlasTarget) ? input.atlasTarget : undefined;
    const studyFocus = readStudyFocus(input.studyFocus);
    if ((input.atlasTarget !== undefined && !atlasTarget) || (input.studyFocus !== undefined && (!studyFocus || !atlasTarget))) return invalid();
    return { action: "start", ...context, question: input.question.trim(), mode, materials, materialReference, atlasTopics, atlasTarget, studyFocus };
  }
  if (!isId(input.planId)) return invalid();
  const planId = input.planId;
  if (input.action === "check") {
    if (!allowed("planId", "stepId", "text", "prerequisites", "materials") || !isId(input.stepId)) return invalid();
    if (input.materials !== undefined && source !== "model") return invalid();
    const materials = readMaterials(input.materials);
    const text = readable(input.text, 2000) ? input.text.trim() : null;
    if (text === null && !(input.text === "" && materials)) return invalid();
    const prerequisites = readAtlasTopics(input.prerequisites);
    return { action: "check", ...context, planId, stepId: input.stepId, text: text ?? "", ...(materials && {materials}), ...(prerequisites && {prerequisites}) };
  }
  // Offsets in corrections index the exact editor content, including leading whitespace and emoji.
  if (input.action === "grade" && allowed("planId", "text", "prerequisites") && readable(input.text, 6000)) {
    const prerequisites = readAtlasTopics(input.prerequisites);
    return { action: "grade", ...context, planId, text: input.text, ...(prerequisites && {prerequisites}) };
  }
  if (!readable(input.question, 2000)) return invalid();
  const question = input.question.trim();
  const history = readHistory(input.history);
  if (input.action === "ask" && allowed("planId", "stepId", "question", "draft", "history")) {
    if ((input.stepId !== undefined && !isId(input.stepId)) || (input.draft !== undefined && input.draft !== "" && !readable(input.draft, 2000))) return invalid();
    return { action: "ask", ...context, planId, question, ...(isId(input.stepId) && {stepId: input.stepId}), ...(typeof input.draft === "string" && input.draft && {draft: input.draft.trim()}), ...(history && {history}) };
  }
  if (input.action === "conceptAsk" && allowed("planId", "question", "sectionId", "quote", "history")) {
    if ((input.sectionId !== undefined && !isId(input.sectionId)) || (input.quote !== undefined && !readable(input.quote, 1200))) return invalid();
    return { action: "conceptAsk", ...context, planId, question, ...(isId(input.sectionId) && {sectionId:input.sectionId}), ...(typeof input.quote === "string" && {quote:input.quote}), ...(history && {history}) };
  }
  return invalid();
}
