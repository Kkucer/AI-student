import { deflateSync } from "node:zlib";
import { boardObservation, selectionHasLine, validateBoardSelection, type BoardObservation, type BoardSelection } from "./board-selection";

const visualKinds = ["direction-unclear", "direction-visible", "unreadable"] as const;
const imageCoordinateMax = 1000;

export const boardJudgeSchema = {
  type: "object", additionalProperties: false, required: ["kind", "left", "top", "right", "bottom"],
  properties: {
    kind: { type: "string", enum: visualKinds },
    left: { type: "integer" }, top: { type: "integer" },
    right: { type: "integer" }, bottom: { type: "integer" },
  },
};

function pngChunk(type: string, data: Buffer) {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "ascii");
  data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, chunk.length - 4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}

export function rasterTutorSketch(snapshot: BoardSelection) {
  if (!validateBoardSelection(snapshot)) throw new Error("invalid sketch");
  const { bounds, strokes } = snapshot;
  const { x, y, width, height } = bounds;
  const scale = Math.min(768 / Math.max(width, height), 4);
  const pixelWidth = Math.max(1, Math.round(width * scale));
  const pixelHeight = Math.max(1, Math.round(height * scale));
  const stride = pixelWidth + 1;
  const pixels = Buffer.alloc(stride * pixelHeight, 255);
  const radius = Math.max(1.2, 2.4 * scale);
  // An unfiltered 8-bit grayscale image has one leading zero per scanline.
  for (let row = 0; row < pixelHeight; row++) pixels[row * stride] = 0;

  function stamp(centerX: number, centerY: number) {
    const reach = radius + .5;
    for (let row = Math.max(0, Math.ceil(centerY - reach)); row <= Math.min(pixelHeight - 1, Math.floor(centerY + reach)); row++) {
      for (let column = Math.max(0, Math.ceil(centerX - reach)); column <= Math.min(pixelWidth - 1, Math.floor(centerX + reach)); column++) {
        const coverage = Math.max(0, Math.min(1, reach - Math.hypot(column - centerX, row - centerY)));
        const pixel = row * stride + column + 1;
        pixels[pixel] = Math.min(pixels[pixel], Math.round(255 - coverage * 225));
      }
    }
  }

  for (const { points } of strokes) {
    const path = points.map(point => ({ x: (point.x - x) * (pixelWidth - 1) / width, y: (point.y - y) * (pixelHeight - 1) / height }));
    stamp(path[0].x, path[0].y);
    for (let index = 1; index < path.length; index++) {
      const start = path[index - 1];
      const dx = path[index].x - start.x;
      const dy = path[index].y - start.y;
      const samples = Math.ceil(Math.hypot(dx, dy) * 1.5);
      for (let sample = 1; sample <= samples; sample++) stamp(start.x + dx * sample / samples, start.y + dy * sample / samples);
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(pixelWidth, 0);
  header.writeUInt32BE(pixelHeight, 4);
  header[8] = 8;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)), pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return "data:image/png;base64," + png.toString("base64");
}

export function readBoardJudgment(raw: unknown, snapshot: BoardSelection): BoardObservation {
  const value = raw as { kind: BoardObservation["kind"]; left: number; top: number; right: number; bottom: number } | null;
  if (!value || !visualKinds.includes(value.kind)) throw new Error("invalid sketch judgment");
  const { kind, left, top, right, bottom } = value;
  if (![left, top, right, bottom].every(Number.isSafeInteger) || left < 0 || top < 0 || right > imageCoordinateMax ||
    bottom > imageCoordinateMax || right <= left || bottom <= top) throw new Error("invalid sketch region");
  const { bounds } = snapshot;
  if (kind === "unreadable") return boardObservation(kind, bounds);
  const x = bounds.x + Math.floor(left * bounds.width / imageCoordinateMax);
  const y = bounds.y + Math.floor(top * bounds.height / imageCoordinateMax);
  const width = bounds.x + Math.ceil(right * bounds.width / imageCoordinateMax) - x;
  const height = bounds.y + Math.ceil(bottom * bounds.height / imageCoordinateMax) - y;
  const region = { x, y, width, height };
  if (!selectionHasLine(snapshot, region)) throw new Error("sketch region has no line");
  return boardObservation(kind, region);
}
