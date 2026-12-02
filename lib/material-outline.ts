import {
  locationLabel, materialExcerpt, materialMaxBlocks, type MaterialBlock, type MaterialEvidence, type MaterialJob,
  type MaterialLink, type MaterialPoint,
} from "./material-types";

export const outlineSourceLimit = 3;
export const outlineFormulaLimit = 6;
export const outlineFormulaLength = 240;
const candidateLimit = 8;
const edgeLimit = 12;

export type OutlineSource = { id: string; text: string; formulas: string[] };
export type OutlinePoint = Omit<MaterialPoint, "blockIds" | "evidence"> & { evidence: MaterialEvidence };
export type OutlineLink = Omit<MaterialLink, "evidence"> & { evidence: MaterialEvidence };
export type MaterialOutline = { points: OutlinePoint[]; links: OutlineLink[] };

export function outlineSources(blocks: MaterialBlock[], blockIds: string[], reviewedPoints: MaterialPoint[] = []): OutlineSource[] {
  return blocks.filter(block => blockIds.includes(block.id)).slice(0, outlineSourceLimit).flatMap(block => {
    const text = materialExcerpt(block);
    const reviewedFormulas = reviewedPoints.filter(point => point.blockIds.length === 1 && point.blockIds[0] === block.id)
      .flatMap(point => point.formulas);
    const formulas = new Set([...block.formulas, ...reviewedFormulas].map(formula => formula.trim())
      .filter(formula => formula && formula.length <= outlineFormulaLength));
    return text.trim() ? [{ id: block.id, text, formulas: [...formulas].slice(0, outlineFormulaLimit) }] : [];
  });
}

function bounded(value: unknown, minimum: number, maximum: number) {
  return typeof value === "string" && value.trim().length >= minimum && value.trim().length <= maximum ? value.trim() : "";
}

export function materialEvidenceMatches(evidence: MaterialEvidence | undefined, sources: { id: string; text: string }[]) {
  return !!evidence && typeof evidence.blockId === "string" && typeof evidence.quote === "string" &&
    evidence.quote.trim().length >= 4 && evidence.quote.length <= 280 &&
    sources.some(source => source.id === evidence.blockId && source.text.includes(evidence.quote));
}

function readEvidence(proposal: Record<string, unknown>, sources: OutlineSource[]): MaterialEvidence | undefined {
  const value = typeof proposal.evidence === "object" && proposal.evidence ?
    proposal.evidence as Partial<MaterialEvidence> : proposal;
  const evidence = { blockId: bounded(value.blockId, 1, 100), quote: bounded(value.quote, 4, 280) };
  return materialEvidenceMatches(evidence, sources) ? evidence : undefined;
}

function normalizeTitle(title: string) {
  return title.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

export function hasMaterialLinkCycle(links: MaterialLink[]) {
  const outgoing = new Map<string, string[]>();
  for (const { from, to } of links) {
    const targets = outgoing.get(from) ?? [];
    targets.push(to);
    outgoing.set(from, targets);
  }
  const seen = new Set<string>();
  const active = new Set<string>();
  function visit(id: string): boolean {
    if (active.has(id)) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    active.add(id);
    const cyclic = (outgoing.get(id) ?? []).some(visit);
    active.delete(id);
    return cyclic;
  }
  return [...outgoing.keys()].some(visit);
}

export function validatedMaterialOutline(sources: OutlineSource[], value: unknown): MaterialOutline {
  const result: MaterialOutline = { points: [], links: [] };
  const response = value as { points?: unknown; links?: unknown } | null;
  if (!response || !Array.isArray(response.points)) return result;
  for (const raw of response.points.slice(0, candidateLimit)) {
    if (!raw || typeof raw !== "object") continue;
    const candidate = raw as Record<string, unknown>;
    const id = bounded(candidate.id, 1, 24);
    const title = bounded(candidate.title, 2, 100);
    const criterion = bounded(candidate.criterion, 6, 600);
    const evidence = readEvidence(candidate, sources);
    if (!id || !title || !criterion || !evidence || result.points.some(point => point.id === id ||
      (point.evidence.blockId === evidence.blockId && normalizeTitle(point.title) === normalizeTitle(title)))) continue;
    const source = sources.find(item => item.id === evidence.blockId)!;
    const formulas = Array.isArray(candidate.formulas) ? candidate.formulas.slice(0, outlineFormulaLimit)
      .map(value => bounded(value, 1, outlineFormulaLength))
      .filter(formula => formula && (source.formulas.includes(formula) || evidence.quote.includes(formula))) : [];
    result.points.push({ id, title, criterion, evidence, formulas: [...new Set(formulas)] });
  }
  if (Array.isArray(response.links)) for (const raw of response.links.slice(0, edgeLimit)) {
    if (!raw || typeof raw !== "object") continue;
    const candidate = raw as Record<string, unknown>;
    const from = result.points.find(point => point.id === candidate.from);
    const to = result.points.find(point => point.id === candidate.to);
    const evidence = readEvidence(candidate, sources);
    if (!from || !to || from === to || !evidence ||
      evidence.blockId !== to.evidence.blockId ||
      result.links.some(link => link.from === from.id && link.to === to.id)) continue;
    const link = { from: from.id, to: to.id, evidence };
    if (!hasMaterialLinkCycle([...result.links, link])) result.links.push(link);
  }
  return result;
}

export function initialMaterialCriterion(block: MaterialBlock, title: string) {
  return "依据" + locationLabel(block.location) + "，用自己的话说明「" + title + "」的定义或成立条件。"
    + (block.formulas.length ? "指出公式各符号的含义，并解释其适用范围。" : "");
}

export function integrateMaterialOutline(job: MaterialJob, outline: MaterialOutline, selected: string[]) {
  const points = [...job.points];
  const adopted = new Map<string, string>();
  let skipped = 0;
  for (const candidate of outline.points.filter(point => selected.includes(point.id))) {
    const { evidence, title, criterion, formulas } = candidate;
    const source = job.blocks.find(block => block.id === evidence.blockId);
    if (!source || !materialEvidenceMatches(evidence, [{ id: source.id, text: materialExcerpt(source) }])) continue;
    const index = points.findIndex(point => point.blockIds.includes(source.id) && normalizeTitle(point.title) === normalizeTitle(title));
    const previous = points[index];
    if (!previous && points.length >= materialMaxBlocks) {
      skipped++;
      continue;
    }
    const point = previous ? { ...previous, evidence, formulas: [...new Set([...previous.formulas, ...formulas])],
      criterion: !previous.criterion.trim() || previous.criterion === initialMaterialCriterion(source, previous.title) ? criterion : previous.criterion } :
      { id: "outline-" + crypto.randomUUID(), title, blockIds: [source.id], evidence, formulas, criterion };
    if (previous) points[index] = point;
    else points.push(point);
    adopted.set(candidate.id, point.id);
  }
  const links = [...job.links];
  for (const candidate of outline.links) {
    const from = adopted.get(candidate.from);
    const to = adopted.get(candidate.to);
    if (!from || !to || from === to || links.some(link => link.from === from && link.to === to)) continue;
    const source = job.blocks.find(block => block.id === candidate.evidence.blockId);
    if (!source || !materialEvidenceMatches(candidate.evidence, [{ id: source.id, text: materialExcerpt(source) }])) continue;
    const link = { from, to, evidence: candidate.evidence };
    if (hasMaterialLinkCycle([...links, link])) skipped++;
    else links.push(link);
  }
  return { job: { ...job, points, links }, firstPoint: adopted.values().next().value,
    pointCount: adopted.size, linkCount: links.length - job.links.length, skipped };
}
