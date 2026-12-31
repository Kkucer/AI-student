import { attachmentCount, studyImageUrlLimit } from "./whyboard/attachments";
import { isRecord } from "./whyboard/validation";

// Count UTF-8 JSON bytes at each hop. One full-size encoded study image (or
// several smaller ones) may travel alongside the text, never in its place.
export const sharedTextBytes = 192 * 1024;
const providerOverhead = 32 * 1024; // instructions, schema and JSON escaping
const imageRoutes = new Set(["/api/whyboard", "/api/exam-work", "/api/atlas/import"]);

export function sharedBodyLimit(path: string) {
  return sharedTextBytes + (imageRoutes.has(path) ? studyImageUrlLimit : 0);
}

function sizeError(bytes: number, images: number, textLimit: number) {
  if (images > studyImageUrlLimit) return "附图总大小超过官方模型限制，请减少图片、缩小图片或改用文字识别。";
  if (bytes - images > textLimit) return "文字和上下文超过官方模型单次限制，请缩短材料或分段提交。";
}

// Only the explicit crop and attachment fields have a separate budget. The
// route handlers still verify the action, base64, file type and dimensions.
export function sharedRequestError(path: string, input: unknown, bytes: number) {
  let images = 0;
  if (imageRoutes.has(path) && isRecord(input)) {
    if (path === "/api/whyboard" && input.action === "reading") {
      if (input.mode === "annotate" && input.screen === undefined && typeof input.cropPng === "string" && input.cropPng.startsWith("iVBORw0KGgo")) {
        images = input.cropPng.length;
      }
    } else if (Array.isArray(input.materials) && input.materials.length <= attachmentCount) {
      for (const item of input.materials) {
        if (isRecord(item) && typeof item.image === "string" && /^data:image\/(png|jpeg);base64,/.test(item.image)) images += item.image.length;
      }
    }
  }
  return sizeError(bytes, images, sharedTextBytes);
}

export function sharedProviderError(bytes: number, urls: readonly string[]) {
  return sizeError(bytes, urls.reduce((total, url) => total + url.length, 0), sharedTextBytes + providerOverhead);
}
