import {
  activeConceptLinks, conceptLessonHref, courseNames, crossRelations, getConcept, mapHref, relationEdit,
  type Concept, type ConceptLink, type MapStatus, type RelationEdits,
} from "./knowledge";
import { materialPracticeHref, materialSourceHref } from "./material-graph";
import { materialEvidenceMatches } from "./material-outline";
import { locationLabel, materialExcerpt, type PublishedMaterial } from "./material-types";
import { materialPortfolioGroup, portfolioCourseName } from "./portfolio-learning";

type ReviewReason = {
  from: string;
  to: string;
  text: string;
  note?: string;
  source?: { name: string; href: string };
};

export type PrerequisiteSuggestion = {
  id: string;
  title: string;
  status: MapStatus;
  course: string;
  crossSubject: boolean;
  href: string;
  path: string[];
  reasons: ReviewReason[];
};

type MaterialPoint = PublishedMaterial["points"][number];

export function prerequisitePaths<Edge extends ConceptLink>(
  target: string,
  links: readonly Edge[],
  statusFor: (id: string) => MapStatus,
) {
  if (statusFor(target) !== "gap") return [];
  const incoming = new Map<string, Edge[]>();
  for (const edge of links) {
    if (edge.from === edge.to) continue;
    const parents = incoming.get(edge.to) ?? [];
    parents.push(edge);
    incoming.set(edge.to, parents);
  }
  function unresolvedParents(id: string) {
    return (incoming.get(id) ?? []).filter(edge => statusFor(edge.from) !== "verified");
  }
  const visited = new Set([target]);
  const queue: Edge[][] = [];
  function enqueue(edges: Edge[], suffix: Edge[]) {
    for (const edge of edges) {
      if (visited.has(edge.from)) continue;
      visited.add(edge.from);
      queue.push([edge, ...suffix]);
    }
  }
  enqueue(unresolvedParents(target), []);
  const paths: Edge[][] = [];
  for (const path of queue) {
    const id = path[0].from;
    const parents = statusFor(id) === "due" ? [] : unresolvedParents(id);
    if (parents.length) enqueue(parents, path);
    else paths.push(path);
  }
  return paths;
}

const priority: Record<MapStatus, number> = { gap: 0, due: 1, untested: 2, verified: 3 };

function topSuggestions(items: PrerequisiteSuggestion[]) {
  return items.sort((a, b) => priority[a.status] - priority[b.status] ||
    Number(b.crossSubject) - Number(a.crossSubject) || a.path.length - b.path.length).slice(0, 3);
}

export function conceptPrerequisiteGuide(target: Concept, statusFor: (node: Concept) => MapStatus, edits: RelationEdits | undefined) {
  const paths = prerequisitePaths(target.id, activeConceptLinks(edits, true), id => {
    const node = getConcept(id);
    return node ? statusFor(node) : "verified";
  });
  return topSuggestions(paths.map(path => {
    const node = getConcept(path[0].from)!;
    return {
      id: node.id,
      title: node.name,
      status: statusFor(node),
      course: node.subject + " · " + courseNames[node.course],
      crossSubject: node.subject !== target.subject,
      href: conceptLessonHref(node) ?? mapHref(node),
      path: [...path.map(edge => getConcept(edge.from)!.name), target.name],
      reasons: path.flatMap(edge => {
        const relation = crossRelations.find(item => item.from === edge.from && item.to === edge.to);
        return relation ? [{
          from: getConcept(edge.from)!.name,
          to: getConcept(edge.to)!.name,
          text: relation.rationale,
          note: relationEdit(edits, edge)?.note.trim() || undefined,
        }] : [];
      }),
    };
  }));
}

export function materialPrerequisiteGuide(
  material: PublishedMaterial,
  target: MaterialPoint,
  statusFor: (point: MaterialPoint) => MapStatus,
  route: readonly string[] = [],
) {
  const points = new Map(material.points.map(point => [point.id, point]));
  const paths = prerequisitePaths(target.id, material.links, id => {
    const point = points.get(id);
    return point ? statusFor(point) : "verified";
  });
  const course = material.courseId ? portfolioCourseName(materialPortfolioGroup(material)) : material.title;
  return topSuggestions(paths.map(path => {
    const point = points.get(path[0].from)!;
    return {
      id: point.id,
      title: point.title,
      status: statusFor(point),
      course,
      crossSubject: false,
      href: materialPracticeHref(material.id, point.id, route),
      path: [...path.map(edge => points.get(edge.from)!.title), target.title],
      reasons: path.flatMap(({ evidence, from, to }) => {
        const block = evidence && material.blocks.find(item => item.id === evidence.blockId);
        return evidence && block && materialEvidenceMatches(evidence, [{ id: block.id, text: materialExcerpt(block) }]) ? [{
          from: points.get(from)!.title,
          to: points.get(to)!.title,
          text: evidence.quote,
          source: { name: "查看" + locationLabel(block.location), href: materialSourceHref(material.id, block.id, to) },
        }] : [];
      }),
    };
  }));
}
