import type { AtlasMode } from "./topics";
import type { TopicDetailKind } from "./topic-details";

export type StudyFocus = { id: string; label: string; mode: AtlasMode; originalTopicId?: string };
export type StudyDetail = StudyFocus & { kind: TopicDetailKind; body: string; quote?: string };

export const conceptFocus: StudyFocus = { id: "concept", label: "概念理解", mode: "concept" };
export const derivationFocus: StudyFocus = { id: "derivation", label: "公式推导", mode: "derivation" };

export function readStudyFocus(value: unknown): StudyFocus | undefined {
  if (!value || typeof value !== "object") return;
  const { id, label, mode, originalTopicId } = value as Partial<StudyFocus>;
  if (typeof id !== "string" || !/^[\w:-]{1,200}$/.test(id) ||
      typeof label !== "string" || !label.trim() || label.length > 380 ||
      (mode !== "concept" && mode !== "derivation")) return;
  return { id, label: label.trim(), mode,
    ...(typeof originalTopicId === "string" && originalTopicId.trim() && originalTopicId.length <= 200 && {originalTopicId}) };
}

export function studyDetailId(kind: TopicDetailKind, body: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < body.length; index++) hash = Math.imul(hash ^ body.charCodeAt(index), 0x01000193);
  return kind + ":" + (hash >>> 0).toString(36) + ":" + body.length;
}
