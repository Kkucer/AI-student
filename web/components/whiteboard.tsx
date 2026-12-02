"use client";

import { ArrowDownToLine, Eraser, Pencil, SquareDashed, Undo2 } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { boardSelectionMessages, createBoardSelection, selectionBounds, type BoardBounds, type BoardSelection } from "@/lib/board-selection";
import type { Board, Point, Stroke } from "@/lib/study";

function distanceToSegment(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  const fraction = length ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / length)) : 0;
  return Math.hypot(point.x - (start.x + fraction * dx), point.y - (start.y + fraction * dy));
}

export function BoardSelectionPreview({ snapshot, highlight }: { snapshot: BoardSelection; highlight?: BoardBounds }) {
  const { x, y, width, height } = snapshot.bounds;
  return <svg className="h-18 w-full max-w-48 rounded-md border border-[var(--line)] bg-[var(--surface)]" role="img"
    aria-label="圈选的白板笔迹" viewBox={`${x} ${y} ${width} ${height}`}>
    {snapshot.strokes.map(({ points }, index) => points.length === 1
      ? <circle key={index} cx={points[0].x} cy={points[0].y} r="2.5" fill="currentColor" />
      : <polyline key={index} points={points.map(point => `${point.x},${point.y}`).join(" ")} fill="none" stroke="currentColor"
        strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />)}
    {highlight && <rect {...highlight} fill="none" stroke="var(--badge-ink)" strokeWidth="1.5"
      strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
  </svg>;
}

const extendStep = 800;
const extendMargin = 160;
const maxBoardHeight = 12000;
function extendedHeight(height: number) { return Math.min(maxBoardHeight, height + extendStep); }

type WhiteboardProps = {
  board: Board;
  onChange: (board: Board) => void;
  onSelection?: (snapshot: BoardSelection | null) => void;
  highlight?: BoardBounds | null;
  attachment?: React.ReactNode;
};

export function Whiteboard({ board, onChange, onSelection, highlight, attachment }: WhiteboardProps) {
  const [tool, setTool] = useState<"pen" | "eraser" | "select">("pen");
  const [undo, setUndo] = useState<Stroke[][]>([]);
  const [preview, setPreview] = useState<Stroke[] | null>(null);
  const gesture = useRef<{ pointerId: number; before: Stroke[]; strokes: Stroke[] } | null>(null);
  const visible = preview ?? board.strokes;
  const lastPoint = useRef<Point | null>(null);
  const regionGesture = useRef<{ pointerId: number; origin: Point } | null>(null);
  const [regionPreview, setRegionPreview] = useState<BoardBounds | null>(null);
  const [region, setRegion] = useState<BoardBounds | null>(null);
  const [selectionNotice, setSelectionNotice] = useState("");
  const selectionHintId = useId();
  const displayedRegion = regionPreview ?? region;

  function getPoint(event: PointerEvent<SVGSVGElement>) {
    const transform = event.currentTarget.getScreenCTM()?.inverse();
    if (!transform) return null;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform);
    const scale = Math.hypot(transform.a, transform.b);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(scale) || scale <= 0) return null;
    return {
      point: { x: Math.max(0, Math.min(board.width, x)), y: Math.max(0, Math.min(board.height, y)) },
      scale,
    };
  }

  function draw(event: PointerEvent<SVGSVGElement>) {
    const selecting = regionGesture.current;
    if (selecting?.pointerId === event.pointerId) {
      const sample = getPoint(event);
      if (sample) setRegionPreview(selectionBounds(selecting.origin, sample.point));
      return;
    }
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const sample = getPoint(event);
    if (!sample) return;
    const { point, scale } = sample;
    if (tool === "eraser") {
      const previousPoint = lastPoint.current ?? point;
      const distance = Math.max(1, Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y));
      const samples = Math.ceil(distance / (8 * scale));
      current.strokes = current.strokes.filter((stroke) => {
        for (let index = 0; index <= samples; index++) {
          const sample = { x: previousPoint.x + (point.x - previousPoint.x) * index / samples,
            y: previousPoint.y + (point.y - previousPoint.y) * index / samples };
          if (stroke.points.some((end, position) => distanceToSegment(sample, stroke.points[position - 1] ?? end, end) < 12 * scale)) return false;
        }
        return true;
      });
    } else {
      const latest = current.strokes.at(-1);
      if (!latest || (lastPoint.current && Math.hypot(point.x - lastPoint.current.x, point.y - lastPoint.current.y) < 1)) return;
      current.strokes = [...current.strokes.slice(0, -1), { ...latest, points: [...latest.points, point] }];
    }
    lastPoint.current = point;
    setPreview(current.strokes);
  }

  function begin(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || gesture.current || regionGesture.current) return;
    const sample = getPoint(event);
    if (!sample) return;
    const { point } = sample;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "select") {
      regionGesture.current = { pointerId: event.pointerId, origin: point };
      setRegionPreview(selectionBounds(point, point));
      setSelectionNotice("");
      return;
    }
    gesture.current = {
      pointerId: event.pointerId,
      before: board.strokes,
      strokes: tool === "pen" ? [...board.strokes, { id: crypto.randomUUID(), points: [point] }] : board.strokes,
    };
    lastPoint.current = point;
    if (tool === "eraser") draw(event);
    else setPreview(gesture.current.strokes);
  }

  function end(event: PointerEvent<SVGSVGElement>, cancelled = false) {
    const selecting = regionGesture.current;
    if (selecting?.pointerId === event.pointerId) {
      regionGesture.current = null;
      setRegionPreview(null);
      const sample = cancelled ? null : getPoint(event);
      if (sample) finishSelection(selectionBounds(selecting.origin, sample.point));
      return;
    }
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!cancelled) draw(event);
    gesture.current = null;
    lastPoint.current = null;
    setPreview(null);
    if (cancelled || (current.strokes.length === current.before.length && current.strokes.every((stroke, index) => stroke === current.before[index]))) return;
    setUndo((history) => [...history.slice(-29), current.before]);
    if (region || regionPreview) clearSelection();
    const lowest = current.strokes.reduce((max, stroke) => Math.max(max, ...stroke.points.map(point => point.y)), 0);
    onChange({ ...board, height: lowest > board.height - extendMargin ? extendedHeight(board.height) : board.height, strokes: current.strokes });
  }

  function extendBoard() {
    if (gesture.current || regionGesture.current) return;
    onChange({ ...board, height: extendedHeight(board.height) });
  }

  function undoLast() {
    const previous = undo.at(-1);
    if (!previous || gesture.current || regionGesture.current) return;
    setUndo((history) => history.slice(0, -1));
    if (region || regionPreview) clearSelection();
    onChange({ ...board, strokes: previous });
  }

  function finishSelection(bounds: BoardBounds) {
    const result = createBoardSelection(board, bounds);
    setRegionPreview(null);
    setRegion(result.selection?.bounds ?? null);
    setSelectionNotice(result.selection ? "已圈选笔迹，可随讲解提交。" : boardSelectionMessages[result.reason]);
    onSelection?.(result.selection);
  }

  function clearSelection() {
    if (regionGesture.current) return;
    setRegion(null);
    setRegionPreview(null);
    setSelectionNotice("");
    onSelection?.(null);
  }

  function selectTool(next: typeof tool) {
    if (gesture.current || regionGesture.current) return;
    setTool(next);
    setRegionPreview(null);
  }

  function selectByKeyboard(event: KeyboardEvent<SVGSVGElement>) {
    if (tool !== "select" || regionGesture.current) return;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
    if (event.key === "Escape" && regionPreview) {
      event.preventDefault();
      setRegionPreview(null);
      return;
    }
    if (event.key === "Enter" && regionPreview) {
      event.preventDefault();
      finishSelection(regionPreview);
      return;
    }
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const [dx, dy] = move;
    const box = displayedRegion ?? selectionBounds({ x: board.width / 4, y: board.height / 4 }, { x: board.width * .75, y: board.height * .75 });
    setRegionPreview(event.shiftKey ? {
      ...box,
      width: Math.max(12, Math.min(board.width - box.x, box.width + dx)),
      height: Math.max(12, Math.min(board.height - box.y, box.height + dy)),
    } : {
      ...box,
      x: Math.max(0, Math.min(board.width - box.width, box.x + dx)),
      y: Math.max(0, Math.min(board.height - box.height, box.y + dy)),
    });
  }

  return (
    <section className="whiteboard" aria-label="白板" id="lesson-whiteboard" tabIndex={-1}>
      <div className="board-tools" role="group" aria-label="白板工具">
        <div className="board-tools-group">
          <button type="button" className="secondary-button" aria-pressed={tool === "pen"} onClick={() => selectTool("pen")}><Pencil size={16} aria-hidden="true" />画笔</button>
          <button type="button" className="secondary-button" aria-pressed={tool === "eraser"} onClick={() => selectTool("eraser")}><Eraser size={16} aria-hidden="true" />橡皮</button>
          <button type="button" className="secondary-button" disabled={!undo.length} onClick={undoLast}><Undo2 size={16} aria-hidden="true" />撤销</button>
          <button type="button" className="secondary-button" disabled={board.height >= maxBoardHeight} onClick={extendBoard}><ArrowDownToLine size={16} aria-hidden="true" />向下扩展</button>
        </div>
        {(onSelection || tool === "select" || region) && <div className="board-tools-group">
          {onSelection && <button type="button" className="secondary-button" aria-pressed={tool === "select"} onClick={() => selectTool("select")}><SquareDashed size={16} aria-hidden="true" />圈选</button>}
          {tool === "select" && <button type="button" className="text-button" onClick={() => {
            if (!regionGesture.current) finishSelection(selectionBounds({ x: 0, y: 0 }, { x: board.width, y: board.height }));
          }}>圈选整板</button>}
          {region && <button type="button" className="text-button" onClick={clearSelection}>清除圈选</button>}
          {region && attachment}
        </div>}
      </div>
      {tool === "select" && <p className="mb-2 text-sm text-[var(--muted)]" id={selectionHintId}>
        拖出选区，或在画布上用方向键移动选区、Shift 加方向键改变大小，按回车确认。
      </p>}
      <svg className="drawing-surface" role="img" aria-label="白板画布" width={board.width} height={board.height} viewBox={"0 0 " + board.width + " " + board.height}
        tabIndex={tool === "select" ? 0 : undefined} aria-describedby={tool === "select" ? selectionHintId : undefined} onKeyDown={selectByKeyboard}
        onPointerDown={begin} onPointerMove={draw} onPointerUp={(event) => end(event)} onPointerCancel={(event) => end(event, true)}
        onLostPointerCapture={(event) => end(event, true)}>
        {displayedRegion && <rect {...displayedRegion} fill="currentColor" fillOpacity=".09" stroke="currentColor" strokeWidth="1.5"
          strokeDasharray="6 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {visible.map((stroke) => stroke.points.length === 1
          ? <circle key={stroke.id} cx={stroke.points[0].x} cy={stroke.points[0].y} r="2.5" fill="currentColor" />
          : <polyline key={stroke.id} points={stroke.points.map(({ x, y }) => x + "," + y).join(" ")}
            fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />)}
        {highlight && <rect {...highlight} data-board-region="source" fill="none" stroke="var(--badge-ink)" strokeWidth="2.5"
          strokeDasharray="7 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
      </svg>
      {(selectionNotice || highlight) && <p className="mt-2 text-sm text-[var(--muted)]" role="status">{highlight ? "已高亮反馈指向的白板区域。" : selectionNotice}</p>}
    </section>
  );
}
