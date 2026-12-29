import type { AtlasCandidate } from "./placement";
import type { AtlasMode } from "./topics";
import type { TopicDetail } from "./topic-details";

export const atlasImportTextLimit = 24_000;
export const atlasImportCandidateLimit = 12;
export const atlasImportPointLimit = 5;
export const atlasImportMinQuote = 4;
export const passageBreak = "\n[…]\n";
export const atlasImportRelations = ["same", "prerequisite", "dependent", "related"] as const;

export type ImportTopic = Pick<AtlasCandidate, "id" | "title" | "subject" | "summary"> & { mode: AtlasMode; quote: string; details?: TopicDetail[] };
export type ImportLink = { from: string; to: string; kind: "prerequisite" | "related" };
export type ImportOutline = { topics: ImportTopic[]; links: ImportLink[] };
export type ImportRelation = { id: string; relation: typeof atlasImportRelations[number] };
export type ImportComparison = { id: string; matches: ImportRelation[] };

export function importPointKey(point: Pick<AtlasCandidate, "title" | "subject">) {
  return point.subject + ":" + point.title.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
}
