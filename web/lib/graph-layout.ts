/**
 * 知识图谱布局：分层力导向。
 *
 * 先按先修关系给每个节点分层（先修在上、后继在下），再用力模拟微调：
 *   - 节点锁在自己所在的层（放不下时折成多行），层与层之间的间距就是图向下延伸的长度；
 *   - 同一行的节点之间有斥力，距离越近越强；
 *   - 边有引力，强弱按关系类型区分：先修最强，跨学科关联较弱，仅相关最弱，
 *     引力在横向把两端拉齐，让每条分支尽量竖直而不是歪歪扭扭。
 * 全程不使用随机数，同样的输入总是得到同样的布局。
 */
export type LayoutNode = { id: string };
export type EdgeKind = "prerequisite" | "cross" | "related";
export type LayoutEdge = { from: string; to: string; kind?: EdgeKind };
export type LayoutOptions = {
  width: number;
  /** 相邻两层之间的间距，也决定图可以向下延伸多长。 */
  layerGap: number;
  /** 同一层内两个节点中心的最小距离。 */
  nodeGap: number;
  padding?: number;
  minHeight?: number;
  /** 选中的节点，会被轻轻拉向水平中线。 */
  focus?: string;
};
export type LayoutResult = { points: Map<string, { x: number; y: number }>; width: number; height: number; layers: Map<string, number> };

/** 不同关系的引力强度：先修最强，跨学科关联较弱，仅相关最弱。 */
export const edgeSpecs: Record<EdgeKind, { pull: number }> = {
  prerequisite: { pull: 1 },
  cross: { pull: 0.55 },
  related: { pull: 0.25 },
};

function assignLayers(ids: string[], edges: LayoutEdge[]) {
  const layer = new Map(ids.map(id => [id, 0]));
  const directed = edges.filter(edge => edge.kind !== "related" && edge.from !== edge.to);
  // 最长路径分层。环路最多迭代 n 轮后停止，保证终止。
  for (let round = 0; round < ids.length; round++) {
    let changed = false;
    for (const { from, to } of directed) {
      const next = (layer.get(from) ?? 0) + 1;
      if (next > (layer.get(to) ?? 0) && next < ids.length) {
        layer.set(to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return layer;
}

function orderLayers(ids: string[], layer: Map<string, number>, edges: LayoutEdge[]) {
  const depth = Math.max(0, ...layer.values());
  const rows: string[][] = Array.from({ length: depth + 1 }, () => []);
  for (const id of ids) rows[layer.get(id)!].push(id);
  const neighbors = new Map(ids.map(id => [id, [] as string[]]));
  for (const { from, to } of edges) {
    neighbors.get(from)?.push(to);
    neighbors.get(to)?.push(from);
  }
  const rank = new Map<string, number>();
  const place = () => rows.forEach(row => row.forEach((id, index) => rank.set(id, (index + 0.5) / row.length)));
  place();
  // 重心排序，减少连线交叉。
  for (let sweep = 0; sweep < 4; sweep++) {
    const order = sweep % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
    for (const index of order) {
      const row = rows[index];
      const score = (id: string) => {
        const around = neighbors.get(id)!.filter(other => layer.get(other) !== index);
        return around.length ? around.reduce((sum, other) => sum + rank.get(other)!, 0) / around.length : rank.get(id)!;
      };
      row.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
      row.forEach((id, position) => rank.set(id, (position + 0.5) / row.length));
    }
  }
  return rows;
}

export function forceLayout(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], options: LayoutOptions): LayoutResult {
  const { width, layerGap, nodeGap, focus } = options;
  const padding = options.padding ?? Math.max(28, nodeGap / 2);
  const ids = [...new Set(nodes.map(node => node.id))];
  const known = new Set(ids);
  const valid = edges.filter(edge => known.has(edge.from) && known.has(edge.to) && edge.from !== edge.to);
  if (!ids.length) return { points: new Map(), width, height: options.minHeight ?? 0, layers: new Map() };

  const layer = assignLayers(ids, valid);
  const rows = orderLayers(ids, layer, valid);
  const left = padding;
  const right = Math.max(left + 1, width - padding);
  const centerX = width / 2;

  // 一层放不下时折成多行，行距略小于层距。
  const capacity = Math.max(1, Math.floor((right - left) / nodeGap) + 1);
  const rowGap = Math.min(layerGap, Math.max(layerGap * 0.85, 60));
  const x = new Map<string, number>();
  const y = new Map<string, number>();
  const anchor = new Map<string, number>();
  const rowOf = new Map<string, number>();
  let cursor = padding;
  let rowIndex = 0;
  for (const row of rows) {
    const chunks = Math.max(1, Math.ceil(row.length / capacity));
    const size = Math.ceil(row.length / chunks);
    for (let chunk = 0; chunk < chunks; chunk++) {
      const part = row.slice(chunk * size, (chunk + 1) * size);
      part.forEach((id, position) => {
        x.set(id, left + (right - left) * (position + 0.5) / part.length);
        y.set(id, cursor);
        anchor.set(id, cursor);
        rowOf.set(id, rowIndex);
      });
      rowIndex++;
      cursor += chunk === chunks - 1 ? layerGap : rowGap;
    }
  }

  const iterations = 360;
  for (let step = 0; step < iterations; step++) {
    const heat = 1 - step / iterations;
    const move = new Map(ids.map(id => [id, 0]));
    const push = (id: string, dx: number) => move.set(id, move.get(id)! + dx);

    // 斥力：只作用在同一行的节点之间，保证横向间距。
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i];
        const b = ids[j];
        if (rowOf.get(a) !== rowOf.get(b)) continue;
        let dx = x.get(a)! - x.get(b)!;
        if (!dx) dx = (i - j) * 0.01;
        const distance = Math.max(6, Math.abs(dx));
        const strength = Math.min(nodeGap, (nodeGap * nodeGap) / distance) * 0.18 * Math.sign(dx);
        push(a, strength);
        push(b, -strength);
      }
    }

    // 引力：两端的横向差越大拉得越紧，让每条分支保持竖直。
    for (const edge of valid) {
      const pull = edgeSpecs[edge.kind ?? "prerequisite"].pull;
      const dx = x.get(edge.to)! - x.get(edge.from)!;
      push(edge.from, dx * 0.1 * pull);
      push(edge.to, -dx * 0.1 * pull);
    }

    for (const id of ids) {
      const centerPull = id === focus ? 0.06 : 0.01;
      const total = move.get(id)! + (centerX - x.get(id)!) * centerPull;
      const limit = (nodeGap / 3) * (0.25 + heat * 0.75);
      const clipped = Math.max(-limit, Math.min(limit, total));
      x.set(id, Math.min(right, Math.max(left, x.get(id)! + clipped)));
      y.set(id, anchor.get(id)!);
    }
  }

  // 最后消除残余重叠：同一行内按最小间距横向推开。
  for (let pass = 0; pass < 80; pass++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i];
        const b = ids[j];
        if (rowOf.get(a) !== rowOf.get(b)) continue;
        const dx = x.get(a)! - x.get(b)!;
        if (Math.abs(dx) >= nodeGap) continue;
        const sign = dx === 0 ? (i < j ? 1 : -1) : Math.sign(dx);
        const shift = (nodeGap - Math.abs(dx)) / 2 + 0.5;
        x.set(a, Math.min(right, Math.max(left, x.get(a)! + sign * shift)));
        x.set(b, Math.min(right, Math.max(left, x.get(b)! - sign * shift)));
        moved = true;
      }
    }
    if (!moved) break;
  }

  const lowest = Math.max(...ids.map(id => y.get(id)!));
  const height = Math.max(options.minHeight ?? 0, Math.ceil(lowest + padding));
  const points = new Map(ids.map(id => [id, { x: Math.round(x.get(id)! * 10) / 10, y: Math.round(y.get(id)! * 10) / 10 }]));
  return { points, width, height, layers: layer };
}

/** 以选中节点为中心，沿边（不分方向）向外取 depth 层邻居。 */
export function neighborhood(center: string, edges: readonly { from: string; to: string }[], depth = 2) {
  const reached = new Set([center]);
  let frontier = [center];
  for (let level = 0; level < depth; level++) {
    const next: string[] = [];
    for (const { from, to } of edges) {
      for (const [near, far] of [[from, to], [to, from]] as const) {
        if (frontier.includes(near) && !reached.has(far)) {
          reached.add(far);
          next.push(far);
        }
      }
    }
    frontier = next;
  }
  return reached;
}
