import type { PortfolioCourseId } from "./course-portfolio";

export type MaterialFormat = "markdown" | "pdf" | "pptx" | "ppt" | "image";
export type MaterialLocation = { kind: "lines"; start: number; end: number } | { kind: "page" | "slide"; number: number };
type SlideFrame = { x: number; y: number; width: number; height: number; flipX?: boolean; flipY?: boolean };
export type SlideShape = SlideFrame & (
  | { kind: "line" | "rect" | "ellipse" | "triangle" | "label"; text?: string }
  | { kind: "picture"; image: Blob; description?: string; rotation: number; crop: [number, number, number, number] }
);
export type MaterialBlock = {
  id: string;
  title: string;
  location: MaterialLocation;
  text: string;
  transcript?: string;
  transcriptOrigin?: MaterialOcrEngine;
  formulas: string[];
  shapes?: SlideShape[];
  slideAspectRatio?: number;
};
export type MaterialExtraction = { title: string; blocks: MaterialBlock[]; previewPdf?: Blob };
export type MaterialOcrEngine = "docling" | "vision" | "model";
export type MaterialRecognition = { engine: MaterialOcrEngine; text: string; formulas: string[] };

export type MaterialEvidence = { blockId: string; quote: string };
export type MaterialPoint = { id: string; title: string; blockIds: string[]; formulas: string[]; criterion: string; evidence?: MaterialEvidence };
export type MaterialLink = { from: string; to: string; evidence?: MaterialEvidence };
export type MaterialConnection = { pointId: string; conceptId: string; blockId: string; quote: string; reason: string };
export type MaterialJob = {
  id: string;
  title: string;
  courseId?: PortfolioCourseId;
  name: string;
  file: File;
  format: MaterialFormat;
  status: "queued" | "processing" | "failed" | "draft" | "published";
  editRevision?: string;
  createdAt: number;
  attempt?: string;
  error?: string;
  blocks: MaterialBlock[];
  points: MaterialPoint[];
  links: MaterialLink[];
  connections?: MaterialConnection[];
  publishedCriteria?: Record<string, { edition: string; text: string }>;
  previewPdf?: Blob;
};

export type PublishedMaterial = {
  id: string;
  title: string;
  courseId?: PortfolioCourseId;
  format: MaterialFormat;
  blocks: Omit<MaterialBlock, "shapes" | "slideAspectRatio">[];
  points: (Omit<MaterialPoint, "criterion"> & { edition?: string })[];
  links: MaterialLink[];
  connections?: MaterialConnection[];
};

export const materialFileLimit = 16 * 1024 * 1024;
export const materialMaxBlocks = 80;
export const materialExcerptLimit = 1500;
export const materialRecognitionSide = 1800;

export function slidePreviewSize(ratio = 16 / 9) {
  return { width: 720, height: 720 / (Number.isFinite(ratio) && ratio >= 0.1 && ratio <= 10 ? ratio : 16 / 9) };
}

export function materialTranscriptLabel(block: Pick<MaterialBlock, "transcriptOrigin">) {
  switch (block.transcriptOrigin) {
    case "docling": return "Docling 转录";
    case "vision": return "本机 OCR 转录";
    case "model": return "AI 图片转录";
    default: return "手动转录";
  }
}

export function materialExcerpt(block: Pick<MaterialBlock, "text" | "transcript">) {
  return (block.text.trim() ? block.text : block.transcript ?? "").slice(0, materialExcerptLimit);
}

export function locationLabel(location: MaterialLocation) {
  if (location.kind === "lines") return "第 " + location.start + "–" + location.end + " 行";
  return "第 " + location.number + (location.kind === "page" ? " 页" : " 张幻灯片");
}

