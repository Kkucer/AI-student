import { getConcept } from "./knowledge";
import { materialExcerpt, type MaterialBlock, type MaterialConnection } from "./material-types";

export type ConnectionSource = { id: string; text: string };
export type ConnectionContext = { pointId: string; title: string; sources: ConnectionSource[] };
type Point = { id: string; title: string; blockIds: string[] };
type Blocks = Pick<MaterialBlock, "id" | "text" | "transcript">[];

export function connectionContext(blocks: Blocks, point: Point): ConnectionContext {
  return { pointId: point.id, title: point.title.trim().slice(0, 100),
    sources: blocks.filter(block => point.blockIds.includes(block.id))
      .map(block => ({ id: block.id, text: materialExcerpt(block) })).filter(item => item.text.trim()).slice(0, 3) };
}

export function connectionKey({ pointId, conceptId }: MaterialConnection) {
  return JSON.stringify([pointId, conceptId]);
}

export function validatedConnections(context: ConnectionContext, proposals: unknown): MaterialConnection[] {
  if (!Array.isArray(proposals)) return [];
  const byConcept = new Map<string, MaterialConnection>();
  for (const value of proposals.slice(0, 16)) {
    if (!value || typeof value !== "object") continue;
    const { conceptId, blockId } = value as Partial<MaterialConnection>;
    const quote = typeof value.quote === "string" ? value.quote.trim() : "";
    const reason = typeof value.reason === "string" ? value.reason.trim() : "";
    if (typeof conceptId !== "string" || typeof blockId !== "string" || !getConcept(conceptId) || byConcept.has(conceptId) ||
      quote.length < 4 || quote.length > 220 || reason.length < 4 || reason.length > 180 ||
      !context.sources.some(source => source.id === blockId && source.text.includes(quote))) continue;
    byConcept.set(conceptId, { pointId: context.pointId, conceptId, blockId, quote, reason });
    if (byConcept.size >= 4) break;
  }
  return [...byConcept.values()];
}

export function currentMaterialConnections(blocks: Blocks, points: Point[], connections?: MaterialConnection[]) {
  if (!Array.isArray(connections)) return [];
  return points.flatMap(point => validatedConnections(connectionContext(blocks, point),
    connections.filter(connection => connection?.pointId === point.id)));
}
