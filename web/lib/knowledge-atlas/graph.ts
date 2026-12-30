import { atlasSubjects, getAtlasTopic, getTopic, standardTopic, type AtlasMemoryEntry, type AtlasNode, type AtlasStatus, type AtlasTopic } from "./topics";
import { emptyAdjustments, removedMatcher, relationKey, type AtlasAdjustments } from "./adjustments";

export interface AtlasEdge { from: string; to: string; kind: "prerequisite" | "related" }
export interface Atlas { nodes: AtlasNode[]; edges: AtlasEdge[] }
export const statusNames: Record<AtlasStatus, string> = {
  unlearned: "未学习", learned: "已学过", weak: "有薄弱点", due: "待复习", mastered: "复习已掌握",
};

function appendNode(map: Map<string, AtlasNode>, topic: AtlasTopic) {
  const node: AtlasNode = { ...topic, parentIds: [], relatedIds: [], status: "unlearned" };
  map.set(node.id, node);
  return node;
}

/** Build the atlas from learning records and their recorded relationships. */
export function buildAtlas(memory: readonly AtlasMemoryEntry[] = [], adjustments: AtlasAdjustments = emptyAdjustments): Atlas {
  const nodes = new Map<string, AtlasNode>();
  const aliases = new Map<string, string>();
  const records = memory.filter(record => record.topicId?.trim() && record.title?.trim());
  for (const record of records) {
    const id = standardTopic(record)?.id ?? record.topicId;
    aliases.set(record.topicId, id);
    for (const alias of record.aliasIds ?? []) aliases.set(alias, id);
    if (!nodes.has(id)) appendNode(nodes, getAtlasTopic(record.topicId, [record])!);
  }
  // Resolve exact record keys before titles, since two personal topics can share a display name.
  const names = new Map<string, string>();
  for (const node of nodes.values()) if (!names.has(node.title)) names.set(node.title, node.id);
  const resolve = (value: string) => aliases.get(value) ?? getTopic(value)?.id ?? (nodes.has(value) ? value : names.get(value)) ?? value;
  const connections: [string, string][] = [];
  const references: [string, string][] = [];
  const recordTime = new Map<string, number>();
  for (const record of records) {
    const child = nodes.get(resolve(record.topicId))!;
    if ((recordTime.get(child.id) ?? -Infinity) <= record.lastAt) {
      child.status = Object.hasOwn(statusNames, record.status) ? record.status : "unlearned";
      recordTime.set(child.id, record.lastAt);
    }
    for (const entry of record.parentIds) {
      if (!entry?.trim()) continue;
      const parent = resolve(entry.trim());
      if (parent === child.id) continue;
      if (!nodes.has(parent)) appendNode(nodes, getAtlasTopic(parent, [record])!);
      connections.push([parent, child.id]);
    }
  }
  for (const record of records) {
    const id = resolve(record.topicId);
    for (const target of record.dependentIds ?? []) {
      const dependent = resolve(target);
      if (nodes.has(dependent)) connections.push([id, dependent]);
    }
    for (const target of record.relatedIds ?? []) {
      const related = resolve(target);
      if (nodes.has(related)) references.push([id, related]);
    }
  }

  // Apply local edits after resolving aliases and inferred parents. Rebuilding
  // from the original events restores the node and any still-valid links.
  const isRemoved = removedMatcher(adjustments);
  for (const node of nodes.values()) {
    if (isRemoved(node)) nodes.delete(node.id);
  }
  const overrides = new Map<string, [string, string, "prerequisite" | "related" | "none"]>();
  for (const edge of adjustments.relations) {
    const from = aliases.get(edge.from) ?? edge.from;
    const to = aliases.get(edge.to) ?? edge.to;
    if (from === to || !nodes.has(from) || !nodes.has(to)) continue;
    overrides.set(relationKey(from, to), [from, to, edge.kind]);
  }
  const edges: AtlasEdge[] = [];
  const children = new Map([...nodes.keys()].map(id => [id, [] as string[]]));
  const seen = new Set<string>();
  const key = relationKey;
  for (const [from, to, kind] of overrides.values()) {
    if (kind === "none") seen.add(key(from, to));
    else if (kind === "prerequisite") connections.unshift([from, to]);
    else {
      seen.add(key(from, to));
      nodes.get(from)!.relatedIds.push(to);
      nodes.get(to)!.relatedIds.push(from);
      edges.push({from, to, kind});
    }
  }
  function canReach(start: string, goal: string) {
    const queue = [start];
    const visited = new Set<string>();
    while (queue.length) {
      const id = queue.pop()!;
      if (id === goal) return true;
      if (visited.has(id)) continue;
      visited.add(id);
      queue.push(...(children.get(id) ?? []));
    }
    return false;
  }
  for (const [from, to] of connections) {
    if (from === to || !nodes.has(from) || !nodes.has(to) || seen.has(key(from, to))) continue;
    if (canReach(to, from)) {
      // Conflicting historical prerequisites remain navigable as a cross-link.
      references.push([from, to]);
      continue;
    }
    seen.add(key(from, to));
    children.get(from)!.push(to);
    nodes.get(to)!.parentIds.push(from);
    edges.push({ from, to, kind: "prerequisite" });
  }
  for (const [from, to] of references) {
    if (from === to || !nodes.has(from) || !nodes.has(to) || seen.has(key(from, to))) continue;
    seen.add(key(from, to));
    nodes.get(from)!.relatedIds.push(to);
    nodes.get(to)!.relatedIds.push(from);
    edges.push({ from, to, kind: "related" });
  }
  return { nodes: [...nodes.values()], edges };
}

export const nodeSize = { width: 162, height: 57 } as const;
const colGap = 58;
const rowGap = 32;
const insetX = 30;
const bandInset = 46;
const bandGap = 20;
export type SubjectBand = { subject: string; top: number; bottom: number };
export type PlacedNode = AtlasNode & { x: number; y: number; rank: number; column: number };
export interface PlacedAtlas {
  nodes: PlacedNode[];
  edges: (AtlasEdge & { path: string; crossSubject: boolean; primary: boolean })[];
  bands: SubjectBand[];
  width: number;
  height: number;
}

/** Topological order and longest prerequisite depth, shared by the map and notebook. */
export function prerequisiteOrder({nodes,edges}:Atlas) {
  const outgoing = new Map(nodes.map(node => [node.id, [] as string[]]));
  const remaining = new Map(nodes.map(node => [node.id, node.parentIds.length]));
  const rank = new Map(nodes.map(node => [node.id, 0]));
  for (const edge of edges) if (edge.kind === "prerequisite") outgoing.get(edge.from)!.push(edge.to);
  const ordered = nodes.filter(node => node.parentIds.length === 0).map(node => node.id);
  for (let i = 0; i < ordered.length; i++) {
    const from = ordered[i];
    for (const to of outgoing.get(from)!) {
      rank.set(to, Math.max(rank.get(to)!, rank.get(from)! + 1));
      const left = remaining.get(to)! - 1;
      remaining.set(to, left);
      if (left === 0) ordered.push(to);
    }
  }
  return {ordered,rank};
}

export function placeAtlas(atlas: Atlas, { packIsolated = false } = {}): PlacedAtlas {
  const { nodes, edges } = atlas;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const {ordered,rank}=prerequisiteOrder(atlas);
  const tree = new Map(nodes.map(node => [node.id, [] as string[]]));
  const primaryParent = new Map<string, string>();
  const rootOf = new Map<string, string>();
  for (const id of ordered) {
    const node = byId.get(id)!;
    const primary = node.parentIds.find(parent => byId.get(parent)!.subject === node.subject && rank.get(parent)! + 1 === rank.get(id));
    if (primary) {
      tree.get(primary)!.push(id);
      primaryParent.set(id, primary);
    }
    rootOf.set(id, primary ? rootOf.get(primary)! : id);
  }
  // Interactive overviews reveal lateral links on selection. They must not
  // reorder the trees or pull a previously packed topic into a new row.
  const layoutEdges = packIsolated ? edges.filter(edge => edge.kind === "prerequisite") : edges;
  const groups = new Map<string, string>();
  function groupOf(root: string) {
    while (groups.has(root)) root = groups.get(root)!;
    return root;
  }
  for (const { from, to } of layoutEdges) {
    if (byId.get(from)!.subject !== byId.get(to)!.subject) continue;
    const first = groupOf(rootOf.get(from)!);
    const second = groupOf(rootOf.get(to)!);
    if (first !== second) groups.set(second, first);
  }
  const rootGroups = new Map<string, AtlasNode[]>();
  for (const root of nodes) {
    if (rootOf.get(root.id) !== root.id) continue;
    const group = groupOf(root.id);
    const members = rootGroups.get(group) ?? [];
    members.push(root);
    rootGroups.set(group, members);
  }
  const y = new Map<string, number>();
  function placeTree(root: AtlasNode, cursor: number) {
    const stack: { id: string; expanded: boolean }[] = [{ id: root.id, expanded: false }];
    while (stack.length) {
      const entry = stack.pop()!;
      const children = tree.get(entry.id)!;
      if (!children.length) {
        y.set(entry.id, cursor);
        cursor += nodeSize.height + rowGap;
      } else if (entry.expanded) {
        y.set(entry.id, (y.get(children[0])! + y.get(children[children.length - 1])!) / 2);
      } else {
        stack.push({ id: entry.id, expanded: true });
        for (let i = children.length - 1; i >= 0; i--) stack.push({ id: children[i], expanded: false });
      }
    }
    return cursor + 9;
  }
  const rootsBySubject = new Map<string,AtlasNode[]>();
  for (const roots of rootGroups.values()) {
    const subject=roots[0].subject;
    const members=rootsBySubject.get(subject) ?? [];
    members.push(...roots);
    rootsBySubject.set(subject,members);
  }
  const bands: SubjectBand[] = [];
  const linked = new Set(layoutEdges.flatMap(edge => [edge.from, edge.to]));
  const packed = new Map<string, number>();
  let top = 0;
  for (const subject of atlasSubjects(nodes)) {
    let cursor = top + bandInset;
    const isolated: AtlasNode[] = [];
    for (const root of rootsBySubject.get(subject) ?? []) {
      if (packIsolated && !linked.has(root.id)) isolated.push(root);
      else cursor = placeTree(root,cursor);
    }
    // Singletons share rows below the trees without inventing prerequisites.
    for (let i = 0; i < isolated.length; i++) {
      const id = isolated[i].id;
      packed.set(id, i % 3);
      y.set(id, cursor + Math.floor(i / 3) * (nodeSize.height + rowGap));
    }
    if (isolated.length) cursor += Math.ceil(isolated.length / 3) * (nodeSize.height + rowGap) + 9;
    const bottom = cursor - rowGap - 9 + 24;
    bands.push({subject,top,bottom});
    top = bottom + bandGap;
  }
  const placed = ordered.map(id => {
    const column = packed.get(id) ?? rank.get(id)!;
    return { ...byId.get(id)!, rank: rank.get(id)!, column,
      x: insetX + column * (nodeSize.width + colGap), y: y.get(id)! };
  });
  const columns: PlacedNode[][] = [];
  for (const node of placed) (columns[node.column] ??= []).push(node);
  const width = 2 * insetX + Math.max(1, columns.length) * (nodeSize.width + colGap) - colGap;
  const height = Math.max(200, top - bandGap);
  const positions = new Map(placed.map(node => [node.id, node]));
  const bounds = new Map(bands.map(band=>[band.subject,band]));
  return {width,height,nodes:placed,bands,edges:edges.map(edge=>{
    const from = positions.get(edge.from)!;
    const to = positions.get(edge.to)!;
    const crossSubject = from.subject !== to.subject;
    const band = crossSubject ? undefined : bounds.get(from.subject);
    const primary = edge.kind === "prerequisite" && primaryParent.get(edge.to) === edge.from;
    return {...edge,crossSubject,primary,path:edgePath(from,to,columns,band ? band.top + bandInset - 12 : 14,band ? band.bottom - 10 : height - 14)};
  })};
}

type Point = readonly [number, number];
function smoothLine(points: Point[]) {
  let path = `M ${points[0].join(" ")}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [prevX, prevY] = points[i - 1];
    const [nextX, nextY] = points[i + 1];
    const radius = Math.min(10, Math.hypot(prevX - x, prevY - y) / 2, Math.hypot(nextX - x, nextY - y) / 2);
    path += ` L ${x + Math.sign(prevX - x) * radius} ${y + Math.sign(prevY - y) * radius} Q ${x} ${y} ${x + Math.sign(nextX - x) * radius} ${y + Math.sign(nextY - y) * radius}`;
  }
  return `${path} L ${points[points.length - 1].join(" ")}`;
}
function edgePath(a: PlacedNode, b: PlacedNode, columns: PlacedNode[][], upperLane: number, lowerLane: number): string {
  const [from, to] = a.column <= b.column ? [a, b] : [b, a];
  const x = from.x + nodeSize.width;
  const y = from.y + nodeSize.height / 2;
  const end = to.x;
  const bottom = to.y + nodeSize.height / 2;
  if (from.column === to.column) return smoothLine([[x, y], [x + 18, y], [x + 18, bottom], [x, bottom]]);
  if (to.column === from.column + 1) {
    const middle = (x + end) / 2;
    return `M ${x} ${y} C ${middle} ${y}, ${middle} ${bottom}, ${end} ${bottom}`;
  }
  // Long cross-branch links turn in the gutters, passing between the cards in intervening columns.
  const between = columns.slice(from.column + 1, to.column).flat();
  const targetY = (y + bottom) / 2;
  const lanes = [targetY, upperLane, lowerLane];
  for (const node of between) lanes.push(node.y - 10, node.y + nodeSize.height + 10);
  const clear = lanes.filter(line => line >= upperLane && line <= lowerLane &&
    between.every(node => line <= node.y - 8 || line >= node.y + nodeSize.height + 8));
  const lane = clear.reduce((best,line)=>Math.abs(line-targetY)<Math.abs(best-targetY) ? line : best,upperLane);
  return smoothLine([[x, y], [x + 18, y], [x + 18, lane], [end - 18, lane], [end - 18, bottom], [end, bottom]]);
}
