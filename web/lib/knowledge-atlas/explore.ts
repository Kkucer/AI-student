import { labelText } from "../markdown-math";
import type { Atlas } from "./graph";
import type { AtlasNode, AtlasStatus } from "./topics";

export type StatusFilter = AtlasStatus | "all";

export function atlasMatches(atlas: Atlas, details: ReadonlyMap<string, string>, query: string, subject: string, filter: StatusFilter) {
  const term = query.trim().toLowerCase();
  const matches = new Set<string>();
  let best: string | undefined;
  let score = -1;
  for (const node of atlas.nodes) {
    if ((filter !== "all" && node.status !== filter) || (subject && node.subject !== subject)) continue;
    const title = node.title.toLowerCase();
    const text = term ? labelText(title) : "";
    const weight = !term ? 0 : title === term || text === term ? 3 :
      title.includes(term) || text.includes(term) ? 2 :
      [node.subject, node.id, details.get(node.id)].join(" ").toLowerCase().includes(term) ? 1 : -1;
    if (weight < 0) continue;
    matches.add(node.id);
    if (weight > score) {
      best = node.id;
      score = weight;
    }
  }
  return { matches, best };
}

// In the overview, include ancestors so filtering never breaks the prerequisite paths.
export function atlasWithContext(atlas: Atlas, matches: ReadonlySet<string>): Atlas {
  if (matches.size === atlas.nodes.length) return atlas;
  const byId = new Map(atlas.nodes.map(node => [node.id, node]));
  const shown = new Set(matches);
  const todo = [...matches];
  while (todo.length) {
    const id = todo.pop()!;
    for (const parent of byId.get(id)?.parentIds ?? []) {
      if (!shown.has(parent)) { shown.add(parent); todo.push(parent); }
    }
  }
  return {
    nodes: atlas.nodes.filter(node => shown.has(node.id)),
    edges: atlas.edges.filter(edge => shown.has(edge.from) && shown.has(edge.to)),
  };
}

// Choose a useful starting point when no topic was linked. Prefer a studied
// topic with both prerequisites and follow-ups, then the most connections.
export function startingPoint(atlas: Atlas) {
  const children = new Map<string, number>();
  for (const edge of atlas.edges) {
    if (edge.kind === "prerequisite") children.set(edge.from, (children.get(edge.from) ?? 0) + 1);
  }
  let best: AtlasNode | undefined;
  let score = -1;
  for (const node of atlas.nodes) {
    const after = children.get(node.id) ?? 0;
    const degree = node.parentIds.length + node.relatedIds.length + after;
    const weight = (node.status !== "unlearned" ? 1 : 0) + (degree ? 2 : 0) +
      (after && node.parentIds.length ? 1 : 0) + degree / (degree + 1);
    if (weight > score) {
      best = node;
      score = weight;
    }
  }
  return best?.id;
}

/**
 * A search result can stand on its own if none of its links are in scope.
 * The library also keeps ancestors for context. Exam filters stay strict so
 * the visible results, the directory and bulk selection cover the same scope.
 */
export function overviewScope(atlas: Atlas, matches: ReadonlySet<string>, exam: boolean) {
  const scope = exam && matches.size !== atlas.nodes.length ? {
    nodes: atlas.nodes.filter(node => matches.has(node.id)).map(node => ({
      ...node, parentIds: node.parentIds.filter(id => matches.has(id)),
    })),
    edges: atlas.edges.filter(edge => matches.has(edge.from) && matches.has(edge.to)),
  } : atlasWithContext(atlas, matches);
  const anchors = new Set<string>();
  const lateral = new Map<string, string[]>();
  function connect(from: string, to: string) {
    const links = lateral.get(from) ?? [];
    links.push(to);
    lateral.set(from, links);
  }
  for (const edge of scope.edges) {
    if (edge.kind === "prerequisite") {
      anchors.add(edge.from);
      anchors.add(edge.to);
    } else {
      connect(edge.from, edge.to);
      connect(edge.to, edge.from);
    }
  }

  // Keep isolated topics and one stable entry into every related-only group.
  const visited = new Set<string>();
  for (const {id} of scope.nodes) {
    if (visited.has(id)) continue;
    if (!lateral.has(id)) { anchors.add(id); continue; }
    let hasAnchor = false;
    let entry = id;
    const pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      hasAnchor ||= anchors.has(current);
      const links = lateral.get(current)!;
      if (links.length > lateral.get(entry)!.length) entry = current;
      for (const other of links) if (!visited.has(other)) pending.push(other);
    }
    if (!hasAnchor) anchors.add(entry);
  }
  return {
    base: scope.nodes.filter(node => anchors.has(node.id)),
    extra: scope.nodes.filter(node => !anchors.has(node.id)),
    edges: scope.edges,
  };
}

// Only inspect the explicit selection, never a node just revealed by another
// link. Appending extra nodes keeps the initial layout stable within each band.
export function overviewAtlas(scope: ReturnType<typeof overviewScope>, active: ReadonlySet<string>): Atlas {
  const revealed = new Set<string>();
  const edges = scope.edges.filter(edge => {
    if (edge.kind === "prerequisite") return true;
    if (!active.has(edge.from) && !active.has(edge.to)) return false;
    revealed.add(edge.from);
    revealed.add(edge.to);
    return true;
  });
  return { nodes: [...scope.base, ...scope.extra.filter(node => revealed.has(node.id))], edges };
}
