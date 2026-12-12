import { readStudyFocus, type StudyFocus } from "./study-focus";

export interface AtlasCandidate {
  id: string;
  title: string;
  subject: string;
  summary: string;
}

export interface AtlasPlacement {
  topicId: string;
  title: string;
  parentIds: string[];
  dependentIds: string[];
  relatedIds: string[];
  mergedIds: string[];
  studyFocus?: StudyFocus;
}

// Stored plans can predate graph integration or contain damaged data.
export function readAtlasPlacement(value: unknown): AtlasPlacement | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const entry = value as Partial<AtlasPlacement>;
  if (typeof entry.topicId !== "string" || !entry.topicId.trim() || entry.topicId.length > 200 ||
      typeof entry.title !== "string" || !entry.title.trim() || entry.title.length > 180) return;
  const ids = (items: unknown) => Array.isArray(items)
    ? [...new Set(items.filter((id): id is string => typeof id === "string" && id.trim().length > 0 && id.length <= 200))]
      .filter(id => id !== entry.topicId)
    : [];
  const studyFocus = readStudyFocus(entry.studyFocus);
  return {
    topicId: entry.topicId, title: entry.title,
    parentIds: ids(entry.parentIds), dependentIds: ids(entry.dependentIds),
    relatedIds: ids(entry.relatedIds), mergedIds: ids(entry.mergedIds),
    ...(studyFocus && {studyFocus}),
  };
}
