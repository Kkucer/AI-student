import type { Board, Point } from "./study";

export type BoardBounds = { x: number; y: number; width: number; height: number };
export type BoardSelection = { bounds: BoardBounds; strokes: { points: Point[] }[] };
export type BoardObservation = {
  kind: "direction-unclear" | "direction-visible" | "unreadable";
  region: BoardBounds;
  message: string;
};

const observationMessages: Record<BoardObservation["kind"], string> = {
  "direction-unclear": "框内这段直线暂时看不清箭头。如果它表示一个力，应该朝哪一端？",
  "direction-visible": "框内的一段长笔迹看起来带有箭头。它具体表示哪个力？",
  unreadable: "这片笔迹里暂时辨认不出清楚的力线。可以缩小选区，再指一下受力方向。",
};

export function boardObservation(kind: BoardObservation["kind"], region: BoardBounds): BoardObservation {
  return { kind, region, message: observationMessages[kind] };
}

type SelectionResult =
  | { selection: BoardSelection }
  | { selection: null; reason: "too-small" | "empty" | "too-dense" };

export const boardSelectionMessages = {
  "too-small": "选区太小，请扩大一点。",
  empty: "这个区域还没有笔迹，请圈住要讲解的部分。",
  "too-dense": "选区里的笔迹较多，请缩小范围后再圈选。",
};

const maxStrokes = 12;
const maxPoints = 160;
const maxExtent = 12000;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const samePoint = (left: Point, right: Point) => left.x === right.x && left.y === right.y;

export function selectionBounds(first: Point, last: Point): BoardBounds {
  const x = Math.round(Math.min(first.x, last.x));
  const y = Math.round(Math.min(first.y, last.y));
  return { x, y, width: Math.round(Math.max(first.x, last.x)) - x, height: Math.round(Math.max(first.y, last.y)) - y };
}

function pointInBounds(point: Point, bounds: BoardBounds) {
  return point.x >= bounds.x && point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y && point.y <= bounds.y + bounds.height;
}

function validBounds(input: unknown): input is BoardBounds {
  const bounds = input as BoardBounds | null;
  return !!bounds && typeof bounds === "object" && Object.keys(bounds).length === 4 &&
    [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) &&
    bounds.x >= 0 && bounds.y >= 0 && bounds.width > 0 && bounds.height > 0 &&
    bounds.x + bounds.width <= maxExtent && bounds.y + bounds.height <= maxExtent;
}

export function validateBoardSelection(input: unknown): input is BoardSelection {
  const selection = input as BoardSelection | null;
  if (!selection || typeof selection !== "object" || Object.keys(selection).length !== 2 || !validBounds(selection.bounds) ||
    !Array.isArray(selection.strokes) || selection.strokes.length === 0 || selection.strokes.length > maxStrokes) return false;

  let total = 0;
  return selection.strokes.every(stroke => {
    if (!stroke || typeof stroke !== "object" || Object.keys(stroke).length !== 1 ||
      !Array.isArray(stroke.points) || stroke.points.length === 0) return false;
    total += stroke.points.length;
    return total <= maxPoints && stroke.points.every(point => !!point && typeof point === "object" &&
      Object.keys(point).length === 2 && Number.isSafeInteger(point.x) && Number.isSafeInteger(point.y) && pointInBounds(point, selection.bounds));
  });
}

export function boardSourceRegion(snapshot: BoardSelection, region: unknown): BoardBounds {
  const { bounds } = snapshot;
  return validBounds(region) && pointInBounds({ x: region.x, y: region.y }, bounds) &&
    pointInBounds({ x: region.x + region.width, y: region.y + region.height }, bounds) ? region : bounds;
}

function clipSegment(start: Point, end: Point, bounds: BoardBounds): [Point, Point] | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  let enter = 0;
  let leave = 1;
  const edges = [
    [-dx, start.x - bounds.x], [dx, bounds.x + bounds.width - start.x],
    [-dy, start.y - bounds.y], [dy, bounds.y + bounds.height - start.y],
  ];
  for (const [slope, offset] of edges) {
    if (slope === 0) {
      if (offset < 0) return null;
      continue;
    }
    const at = offset / slope;
    if (slope < 0) enter = Math.max(enter, at);
    else leave = Math.min(leave, at);
    if (enter > leave) return null;
  }
  const pointAt = (at: number) => ({
    x: clamp(Math.round(start.x + dx * at), bounds.x, bounds.x + bounds.width),
    y: clamp(Math.round(start.y + dy * at), bounds.y, bounds.y + bounds.height),
  });
  return [pointAt(enter), pointAt(leave)];
}

function clipStroke(points: Point[], bounds: BoardBounds) {
  if (points.length === 1) {
    const point = points[0];
    return pointInBounds(point, bounds) ? [[{ x: Math.round(point.x), y: Math.round(point.y) }]] : [];
  }
  const pieces: Point[][] = [];
  let current: Point[] | undefined;
  for (let index = 1; index < points.length; index++) {
    const clipped = clipSegment(points[index - 1], points[index], bounds);
    if (!clipped) {
      current = undefined;
      continue;
    }
    const [start, end] = clipped;
    if (!current || !samePoint(current[current.length - 1], start)) {
      current = [start];
      pieces.push(current);
    }
    if (!samePoint(current[current.length - 1], end)) current.push(end);
  }
  return pieces;
}

export function selectionHasLine(snapshot: BoardSelection, region: BoardBounds) {
  return snapshot.strokes.some(stroke => clipStroke(stroke.points, region).some(piece => piece.length > 1));
}

function distanceToSegment(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const squared = dx * dx + dy * dy;
  const fraction = squared ? clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / squared, 0, 1) : 0;
  return Math.hypot(point.x - start.x - dx * fraction, point.y - start.y - dy * fraction);
}

// Simplify in logical coordinates while retaining the endpoints of each
// clipped segment and the corners a learner drew.
function simplify(points: Point[], tolerance: number) {
  if (points.length < 3) return points;
  const keep = new Set([0, points.length - 1]);
  const ranges = [[0, points.length - 1]];
  while (ranges.length) {
    const [first, last] = ranges.pop()!;
    let furthest = 0;
    let distance = tolerance;
    for (let index = first + 1; index < last; index++) {
      const candidate = distanceToSegment(points[index], points[first], points[last]);
      if (candidate <= distance) continue;
      distance = candidate;
      furthest = index;
    }
    if (!furthest) continue;
    keep.add(furthest);
    ranges.push([first, furthest], [furthest, last]);
  }
  return points.filter((_, index) => keep.has(index));
}

export function createBoardSelection(board: Board, bounds: BoardBounds): SelectionResult {
  if (!validBounds(bounds) || bounds.width < 12 || bounds.height < 12) return { selection: null, reason: "too-small" };
  const pieces = board.strokes.flatMap(stroke => clipStroke(stroke.points, bounds));
  if (!pieces.length) return { selection: null, reason: "empty" };
  if (pieces.length > maxStrokes || pieces.reduce((total, points) => total + points.length, 0) > maxPoints * maxStrokes) {
    return { selection: null, reason: "too-dense" };
  }

  for (const tolerance of [0, 1, 2, 4, 8]) {
    const strokes = pieces.map(points => ({ points: tolerance ? simplify(points, tolerance) : points }));
    const selection = { bounds, strokes };
    if (validateBoardSelection(selection)) return { selection };
  }
  return { selection: null, reason: "too-dense" };
}

type Segment = { start: Point; end: Point; length: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function arrowhead(tip: Point, root: Point, length: number, segments: Segment[]) {
  const tolerance = clamp(length * .1, 3, 12);
  const backX = (root.x - tip.x) / length;
  const backY = (root.y - tip.y) / length;
  const sides = new Map<number, Segment>();
  for (const segment of segments) {
    if (segment.length < 4 || segment.length > length * .48) continue;
    const nearStart = distance(segment.start, tip) <= tolerance;
    const nearEnd = distance(segment.end, tip) <= tolerance;
    if (nearStart === nearEnd) continue;
    const wingTip = nearStart ? segment.start : segment.end;
    const wingTail = nearStart ? segment.end : segment.start;
    const dx = wingTail.x - wingTip.x;
    const dy = wingTail.y - wingTip.y;
    const backwards = (dx * backX + dy * backY) / segment.length;
    if (backwards < .28 || backwards > .96) continue;
    const side = Math.sign(dx * backY - dy * backX);
    if (!sides.has(side)) sides.set(side, segment);
  }
  const left = sides.get(-1);
  const right = sides.get(1);
  return left && right ? [left, right] : undefined;
}

function outlineSegments(segments: Segment[]) {
  const vertices: { point: Point; edges: number[] }[] = [];
  const edges: { from: number; to: number; segments: Segment[] }[] = [];
  const byPair = new Map<string, number>();
  function vertex(point: Point) {
    const existing = vertices.findIndex(vertex => distance(vertex.point, point) <= 6);
    if (existing >= 0) return existing;
    vertices.push({ point, edges: [] });
    return vertices.length - 1;
  }
  for (const segment of segments) {
    if (segment.length < 10) continue;
    const start = vertex(segment.start);
    const end = vertex(segment.end);
    if (start === end) continue;
    const from = Math.min(start, end);
    const to = Math.max(start, end);
    const key = from + ":" + to;
    const existing = byPair.get(key);
    if (existing !== undefined) {
      edges[existing].segments.push(segment);
      continue;
    }
    const edge = edges.length;
    edges.push({ from, to, segments: [segment] });
    byPair.set(key, edge);
    vertices[from].edges.push(edge);
    vertices[to].edges.push(edge);
  }

  // Strip open branches. The remaining edges provide closed outlines without
  // assuming the learner drew the object in one continuous stroke.
  const remaining = new Set(edges.keys());
  const degrees = vertices.map(vertex => vertex.edges.length);
  const ends = degrees.flatMap((degree, index) => degree === 1 ? [index] : []);
  for (const end of ends) {
    for (const edge of vertices[end].edges) {
      if (!remaining.delete(edge)) continue;
      const { from, to } = edges[edge];
      const other = from === end ? to : from;
      if (--degrees[other] === 1) ends.push(other);
    }
  }
  return [...remaining].flatMap(index => edges[index].segments);
}

function lineRegion(points: Point[], bounds: BoardBounds) {
  const margin = 9;
  const x = Math.max(bounds.x, Math.min(...points.map(point => point.x)) - margin);
  const y = Math.max(bounds.y, Math.min(...points.map(point => point.y)) - margin);
  const right = Math.min(bounds.x + bounds.width, Math.max(...points.map(point => point.x)) + margin);
  const bottom = Math.min(bounds.y + bounds.height, Math.max(...points.map(point => point.y)) + margin);
  return { x, y, width: right - x, height: bottom - y };
}

function touchesOutline({ start, end }: Segment, outline: Segment[]) {
  return [0, .18, .35, .5, .65, .82, 1].some(fraction => {
    const point = { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
    return outline.some(edge => distanceToSegment(point, edge.start, edge.end) <= 8);
  });
}

export function inspectBoardSelection(snapshot: BoardSelection, text: string): BoardObservation | undefined {
  if (!/受力|作用力|合力|重力|摩擦力|支持力|拉力|推力|张力|弹力|力矩|力的方向|\bforce\b/i.test(text)) return undefined;
  const { bounds, strokes } = snapshot;
  const segments = strokes.flatMap(stroke => {
    const points = simplify(stroke.points, 2.4);
    return points.slice(1).map((end, index) => ({ start: points[index], end, length: distance(points[index], end) }));
  });
  const minimumLength = clamp(Math.hypot(bounds.width, bounds.height) * .1, 24, 48);
  const outline = outlineSegments(segments);
  const outlineSet = new Set(outline);
  const shafts = segments.filter(segment => segment.length >= minimumLength && !outlineSet.has(segment))
    .sort((a, b) => b.length - a.length).flatMap(segment => {
      const { start, end, length } = segment;
      const head = arrowhead(end, start, length, segments) ?? arrowhead(start, end, length, segments);
      const reference = outline.length > 0 && Math.abs(start.x - end.x) >= bounds.width * .7 &&
        Math.abs(start.y - end.y) <= length * .08;
      return reference && !head ? [] : [{ segment, head, attached: touchesOutline(segment, outline) }];
    });
  const selected = shafts.find(item => item.attached && !item.head) ??
    shafts.find(item => item.attached && item.head) ?? shafts.find(item => item.head) ??
    (outline.length === 0 ? shafts[0] : undefined);
  if (!selected) return boardObservation("unreadable", bounds);
  const related = [selected.segment, ...(selected.head ?? [])];
  return boardObservation(selected.head ? "direction-visible" : "direction-unclear",
    lineRegion(related.flatMap(({ start, end }) => [start, end]), bounds));
}
