import { isTopicDetailKind, type TopicDetailKind } from "./topic-details";
import { standardSubject } from "./topics";

export type AtlasEditKind = "merge" | TopicDetailKind;
export type AtlasEdit = {
  from: string;
  fromTitle?: string;
  to: string;
  title: string;
  subject: string;
  kind: AtlasEditKind;
  body: string;
  reason: string;
};

export const atlasReorganizationsKey = "whyboard:atlas-reorganizations:v1";
export const atlasReorganizeBatch = 20;

export function readAtlasEdit(value: unknown): AtlasEdit | undefined {
  if (!value || typeof value !== "object") return;
  const { from, fromTitle, to, title, subject, kind, reason, body } = value as Partial<AtlasEdit>;
  if (typeof from !== "string" || !from.trim() || from.length > 200 ||
      typeof to !== "string" || to.length > 200 || from === to ||
      typeof title !== "string" || !title.trim() || title.length > 100 ||
      typeof subject !== "string" || !subject.trim() || subject.length > 80 ||
      (kind !== "merge" && !isTopicDetailKind(kind)) ||
      (kind === "merge" && !to) || typeof body !== "string" || body.length > 380 ||
      typeof reason !== "string" || !reason.trim() || reason.length > 240) return;
  return { from, to, ...(typeof fromTitle === "string" && fromTitle.trim() && fromTitle.length <= 180 && { fromTitle }),
    title: title.trim(), subject: standardSubject(subject), kind, body: body.trim(), reason: reason.trim() };
}

export function readAtlasReorganizations(value: unknown): AtlasEdit[][] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(batch => Array.isArray(batch) ? [batch.flatMap(item => {
    const edit = readAtlasEdit(item);
    return edit?.to ? [edit] : [];
  })] : []).filter(batch => batch.length);
}

export function atlasTitleKey(title: string, subject: string) {
  return subject + ":" + title.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
}

/** A single applied batch has disjoint sources, and targets remain visible. */
export function compatibleAtlasEdits(edits: readonly AtlasEdit[]) {
  const sources = new Set(edits.map(edit => edit.from));
  return sources.size === edits.length && edits.every(edit => edit.from !== edit.to && (!edit.to || !sources.has(edit.to)));
}
