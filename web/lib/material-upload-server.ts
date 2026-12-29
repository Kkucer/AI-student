import "server-only";
import { readBoundedBody } from "./bounded-body";
import { materialFileLimit, materialRecognitionSide } from "./material-types";

export const materialRequestLimit = materialFileLimit + 32 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function isMaterialRecognitionPng(header: Buffer, maxSide = materialRecognitionSide) {
  return header.length >= 33 && header.subarray(0, 8).equals(pngSignature) && header.toString("ascii", 12, 16) === "IHDR" &&
    [16, 20].every(offset => { const size = header.readUInt32BE(offset); return size >= 1 && size <= maxSide; });
}

export async function readMaterialForm(request: Request) {
  const bytes = await readBoundedBody(request, materialRequestLimit, 30_000);
  return new Response(bytes, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
}
