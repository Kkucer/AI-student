import type { Atlas, AtlasEdge } from "./graph";
import type { AtlasNode } from "./topics";

export type RemovedNode = Pick<AtlasNode, "id" | "title" | "subject"> & { namesakes: string[] };
export type Relation = "before" | "after" | "related" | "none";
export type Override = { from: string; to: string; kind: AtlasEdge["kind"] | "none" };
export type AtlasAdjustments = { removed: RemovedNode[]; relations: Override[] };
export const emptyAdjustments: AtlasAdjustments = { removed: [], relations: [] };

export function readAdjustments(raw: string | null): AtlasAdjustments {
  if (!raw) return emptyAdjustments;
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data?.removed) || !Array.isArray(data?.relations)) return emptyAdjustments;
    const id = (s: unknown) => typeof s === "string" && s.trim() && s.length <= 200;
    return {
      removed: data.removed.filter((item: RemovedNode) => id(item?.id) && id(item.title) && id(item.subject) &&
        Array.isArray(item.namesakes) && item.namesakes.every(id)),
      relations: data.relations.filter((item: Override) => id(item?.from) && id(item.to) && item.to !== item.from &&
        (item.kind === "prerequisite" || item.kind === "related" || item.kind === "none")),
    };
  } catch {
    return emptyAdjustments;
  }
}

// A model may give the same topic a fresh ID on a later import. Keep exact
// spelling and case (A and a can denote different variables) and spare existing homonyms.
function sameTopic(a: Pick<AtlasNode, "subject" | "title">, b: Pick<AtlasNode, "subject" | "title">) {
  return a.subject === b.subject && a.title.normalize().trim() === b.title.normalize().trim();
}

export function removeFromAtlas(current: AtlasAdjustments, topic: AtlasNode, all: readonly AtlasNode[]): AtlasAdjustments {
  const {id, title, subject} = topic;
  const namesakes = [...all, ...current.removed].filter(node => node.id !== id && sameTopic(node, topic)).map(node => node.id);
  return {...current, removed: [{id, title, subject, namesakes}, ...current.removed.filter(item => item.id !== id)]};
}

export function isRemoved(node: Pick<AtlasNode, "id" | "subject" | "title">, removed: readonly RemovedNode[]) {
  return removed.some(item => item.id === node.id || (sameTopic(node, item) && !item.namesakes.includes(node.id)));
}

export function relationKey(a: string, b: string) {
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

export function relationsOf(atlas: Atlas, id: string) {
  const relations = new Map<string, Relation>();
  for (const edge of atlas.edges) {
    if (edge.from === id) relations.set(edge.to, edge.kind === "related" ? "related" : "after");
    if (edge.to === id) relations.set(edge.from, edge.kind === "related" ? "related" : "before");
  }
  return relations;
}

export function editRelations(settings: AtlasAdjustments, id: string, changes: ReadonlyMap<string, Relation>) {
  const relations = settings.relations.filter(edge =>
    !(edge.from === id && changes.has(edge.to)) && !(edge.to === id && changes.has(edge.from)));
  for (const [other, kind] of changes) {
    if (other === id) continue;
    if (kind === "before") relations.push({from:other, to:id, kind:"prerequisite"});
    else relations.push({from:id, to:other, kind:kind === "after" ? "prerequisite" : kind});
  }
  return {...settings, relations};
}

// All potential new cycles include the edited topic. Follow successors
// without passing through it and check whether a predecessor can be reached.
export function wouldCycle(atlas: Atlas, id: string, proposed: ReadonlyMap<string, Relation>) {
  const after = new Map<string, string[]>();
  for (const {from, to, kind} of atlas.edges) {
    if (kind !== "prerequisite" || from === id || to === id) continue;
    const children = after.get(from) ?? [];
    children.push(to);
    after.set(from, children);
  }
  const todo = [...proposed].filter(([,kind]) => kind === "after").map(([other]) => other);
  const seen = new Set<string>();
  while (todo.length) {
    const other = todo.pop()!;
    if (seen.has(other)) continue;
    if (proposed.get(other) === "before") return true;
    seen.add(other);
    todo.push(...(after.get(other) ?? []));
  }
  return false;
}
