import { isPortfolioCourseId, portfolioCourseScopes, portfolioCourses, type PortfolioCourseId } from "./course-portfolio";
import { concepts, evidenceFor, getConcept, mapHref, type Concept, type MapStatus } from "./knowledge";
import { indexMaterials, materialMapHref, type MaterialReference } from "./material-graph";
import { materialPointKey, materialPracticeStatus, materialReviewSchedule, type MaterialPracticeRecords } from "./material-practice";
import type { PublishedMaterial } from "./material-types";
import type { ReviewRecord } from "./review-store";
import type { LessonId } from "./lessons";
import type { Session } from "./study";

export type PortfolioGroup = PortfolioCourseId | "unassigned";
export type PortfolioProof = Omit<MaterialReference, "connection"> & { to: Concept; quote: string; reason: string };
export type PersonalCourseRelation = { id: string; from: PortfolioGroup; to: PortfolioGroup; proofs: PortfolioProof[] };
type ProgressNode = { id: string; name: string; href: string; status: MapStatus; assessed: boolean };

export function portfolioCourseName(group: PortfolioGroup) {
  return portfolioCourses.find(course => course.id === group)?.title ?? "未归类讲义";
}

export function portfolioRadarHref(group: PortfolioGroup, mode?: "personal" | "examples", relation?: string) {
  const params = new URLSearchParams({ view: "subjects", subject: group, ...(mode ? { mode } : {}), ...(relation ? { relation } : {}) });
  return "/map?" + params;
}

export const portfolioMapFilter = (group: PortfolioGroup) => "group-" + group;

export function portfolioFilterGroup(filter: string | null): PortfolioGroup | undefined {
  const group = filter?.startsWith("group-") ? filter.slice(6) : undefined;
  return isPortfolioCourseId(group) || group === "unassigned" ? group : undefined;
}

export function portfolioGroupMapHref(group: PortfolioGroup) {
  return "/map?" + new URLSearchParams({ course: portfolioMapFilter(group) });
}

export function materialPortfolioGroup(material: PublishedMaterial): PortfolioGroup {
  return isPortfolioCourseId(material.courseId) ? material.courseId : "unassigned";
}

export function portfolioCourseScope(group: PortfolioGroup) {
  return group === "phy1" || group === "math1" ? portfolioCourseScopes[group] : undefined;
}

export function portfolioPersonalRelations(materials: PublishedMaterial[]) {
  const relations = new Map<string, PersonalCourseRelation>();
  for (const { material, point, locations, connections } of indexMaterials(materials)) {
    const source = materialPortfolioGroup(material);
    for (const connection of connections) {
      const node = getConcept(connection.conceptId);
      if (!node) continue;
      const target = node.course === "work-energy" ? "phy1" : "math1";
      if (source === target) continue;
      const [from, to]: [PortfolioGroup, PortfolioGroup] = source < target ? [source, target] : [target, source];
      const id = from + "~" + to;
      const relation: PersonalCourseRelation = relations.get(id) ?? { id, from, to, proofs: [] };
      relation.proofs.push({ material, point, to: node,
        block: locations.find(item => item.block.id === connection.blockId)?.block, quote: connection.quote, reason: connection.reason });
      relations.set(id, relation);
    }
  }
  return [...relations.values()];
}

export function portfolioProgress(group: PortfolioGroup, materials: PublishedMaterial[], sessions: Partial<Record<LessonId, Session>>,
  practice: MaterialPracticeRecords | undefined, records: Record<string, ReviewRecord>, now: number,
  statusFor: (node: Concept) => MapStatus, materialGaps: ReadonlySet<string>) {
  const owned = materials.filter(material => materialPortfolioGroup(material) === group);
  const scope = portfolioCourseScope(group);
  const nodes: ProgressNode[] = scope ? concepts.filter(node => node.course === scope).map(node => ({
    id: node.id, name: node.name, href: mapHref(node), status: statusFor(node),
    assessed: evidenceFor(node, sessions).some(step => step.outcome || step.evidence?.length),
  })) : [];
  for (const material of owned) for (const point of material.points) {
    const id = materialPointKey(material, point);
    const record = practice?.[id];
    const step = record?.session.steps[0];
    nodes.push({ id, name: point.title, href: materialMapHref(material.id, point.id),
      status: materialPracticeStatus(record, materialReviewSchedule(record, records[id])?.dueAt, now, materialGaps.has(id)),
      assessed: !!step?.outcome });
  }
  const states: Record<MapStatus, number> = { verified: 0, due: 0, gap: 0, untested: 0 };
  let samples = 0;
  let activeMs = 0;
  for (const node of nodes) {
    states[node.status]++;
    for (const sample of records[node.id]?.history ?? []) {
      if (Number.isFinite(sample.timeMs) && sample.timeMs > 0) {
        samples++;
        activeMs += sample.timeMs;
      }
    }
  }
  return { materials: owned, states, samples, activeMs, total: nodes.length,
    assessed: nodes.filter(node => node.assessed).length, attention: nodes.filter(node => node.status === "gap" || node.status === "due") };
}
