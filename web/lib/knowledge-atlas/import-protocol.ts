import type { AtlasCandidate } from "./placement";
import type { AtlasMode } from "./topics";
import type { TopicDetail } from "./topic-details";

export const atlasImportChunkSize = 6000;
export const atlasImportCandidateBatch = 24;
export const atlasImportPointLimit = 12;
export const atlasImportRelations = ["same", "prerequisite", "dependent", "related"] as const;

export type ImportTopic = Pick<AtlasCandidate, "id" | "title" | "subject" | "summary"> & { mode: AtlasMode; quote: string; details?: TopicDetail[] };
export type ImportLink = { from: string; to: string; kind: "prerequisite" | "related" };
export type ImportOutline = { topics: ImportTopic[]; links: ImportLink[] };
export type ImportRelation = { id: string; relation: typeof atlasImportRelations[number] };
export type ImportComparison = { id: string; matches: ImportRelation[] };

export function* materialChunks(text: string) {
  const overlap = 180;
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + atlasImportChunkSize, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf("\n", end - 1);
      if (boundary > start + atlasImportChunkSize * .75) end = boundary + 1;
      if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
    }
    const part = text.slice(start, end);
    if (part.trim()) yield part;
    if (end === text.length) break;
    start = end - overlap;
    if (/[\uDC00-\uDFFF]/.test(text.charAt(start))) start--;
  }
}
