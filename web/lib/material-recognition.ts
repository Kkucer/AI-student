import { materialFileLimit, materialRecognitionSide, type MaterialBlock, type MaterialJob, type MaterialRecognition } from "./material-types";
import { isModelId, isModelProvider, type ModelProvider } from "./tutor-provider";
import { workspaceOwner } from "./workspace-storage";

export type RecognitionInput = { kind: "pdf" | "image"; file: Blob } | { kind: "slide"; file: File };
export type RecognitionRecord = { result: MaterialRecognition } | { problem: string; noContent?: boolean };
export type RecognitionRecords = Partial<Record<string, RecognitionRecord>>;
type RecognitionTarget = { source: MaterialBlock; input: RecognitionInput };
export type ImageRecognitionModel = { provider: ModelProvider; model: string };

const path = "/api/material/recognize";
const visionPath = path + "/vision";
const unavailable = "当前工作台未启用自动识别，可继续手动转录。";
class RecognitionUnavailable extends Error {}
class NoContent extends Error {}

export function materialRecognitionInput(job: MaterialJob, source: MaterialBlock): RecognitionInput | undefined {
  if (source.location.kind === "lines") return undefined;
  if (job.format === "image") return { kind: "image", file: job.file };
  const pdf = job.format === "pdf" ? job.file : job.previewPdf;
  if (pdf && pdf.size <= materialFileLimit) return { kind: "pdf", file: pdf };
  if (job.format === "pptx" && (source.slideAspectRatio === undefined || source.shapes?.some(shape => shape.kind === "picture"))) {
    return { kind: "slide", file: job.file };
  }
  return undefined;
}

export function batchRecognitionTargets(job: MaterialJob, records: RecognitionRecords) {
  return job.blocks.flatMap(source => {
    const existing = records[source.id];
    if (source.text.trim() || source.transcript?.trim() || (existing && "result" in existing)) return [];
    const input = materialRecognitionInput(job, source);
    return input ? [{ source, input }] : [];
  });
}

export function modelImageRecognitionId(sourceId: string) {
  return "model:" + sourceId;
}

export async function loadImageRecognitionModel(signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<ImageRecognitionModel | null> {
  const response = await fetcher(visionPath, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  if (!response.ok) throw new Error("暂时无法检查图片识别模型。");
  const value = await response.json().catch(() => null);
  if (value?.modelEnabled === false) return null;
  if (value?.modelEnabled !== true || !isModelProvider(value.provider) || !isModelId(value.model)) {
    throw new Error("暂时无法读取当前模型。");
  }
  return { provider: value.provider, model: value.model };
}

async function recognitionPageImage(input: Extract<RecognitionInput, { kind: "pdf" | "image" }>, page: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  if (input.kind === "image") {
    const { renderMaterialImage } = await import("./material-image");
    await renderMaterialImage(input.file, canvas);
  } else {
    const { renderPdfPage } = await import("./material-extract");
    await renderPdfPage(input.file, page, canvas, materialRecognitionSide);
  }
  signal.throwIfAborted();
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("无法生成这一页的识别图，可手动转录。"));
    }, "image/png");
  });
}

export async function recognizeMaterialImageWithModel(file: Blob, model: ImageRecognitionModel, owner: string | null, signal: AbortSignal,
  fetcher: typeof fetch = fetch): Promise<MaterialRecognition> {
  const image = await recognitionPageImage({ kind: "image", file }, 1, signal);
  signal.throwIfAborted();
  if (workspaceOwner() !== owner) throw new Error("当前工作区已切换，请重新打开笔记图片。");
  const requestId = crypto.randomUUID();
  const data = new FormData();
  data.set("file", image, "page.png");
  data.set("provider", model.provider);
  data.set("model", model.model);
  data.set("owner", owner ?? "");
  data.set("requestId", requestId);
  const response = await fetcher(visionPath, { method: "POST", body: data, signal: AbortSignal.any([signal, AbortSignal.timeout(42000)]) });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.message || "AI 图片识别暂时不可用，可以重试。");
  const result = payload?.reply as Partial<MaterialRecognition> | undefined;
  if (payload?.requestId !== requestId || result?.engine !== "model" || typeof result.text !== "string" ||
      !Array.isArray(result.formulas) || result.formulas.some(formula => typeof formula !== "string")) {
    throw new Error("AI 识别结果与当前图片请求不匹配。");
  }
  if (!result.text.trim() && !result.formulas.length) throw new Error("AI 未读出清晰的文字或公式，请核对原图或手动转录。");
  return { engine: result.engine, text: result.text, formulas: result.formulas };
}

async function requestPage({ input, source }: RecognitionTarget, rasterPdf: boolean, fullText: boolean, signal: AbortSignal, fetcher: typeof fetch): Promise<MaterialRecognition> {
  if (source.location.kind === "lines") throw new Error("文字片段无需页图识别。");
  const page = source.location.number;
  const form = new FormData();
  if (input.kind === "slide") {
    const { recognitionSlideImage } = await import("./material-slide-image");
    const png = await recognitionSlideImage(input.file, source, signal);
    form.set("file", png, "slide.png");
    form.set("source", "slide");
  } else if (rasterPdf || input.kind === "image") {
    const png = await recognitionPageImage(input, page, signal);
    form.set("file", png, "page.png");
    form.set("source", "page-image");
  } else {
    form.set("file", input.file, "source.pdf");
  }
  signal.throwIfAborted();
  form.set("page", String(page));
  if (fullText) form.set("scope", "atlas");
  if (input.kind === "slide" || !source.text.trim()) form.set("force", "1");
  const response = await fetcher(path, { method: "POST", body: form, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
  const data = await response.json().catch(() => ({})) as Partial<MaterialRecognition> & { message?: string; page?: number; code?: string };
  if (!response.ok) {
    const message = data?.message || "识别失败，可手动转录。";
    if (response.status === 422 && data.code === "no-content") throw new NoContent(message);
    if (response.status === 429 || response.status === 503) throw new RecognitionUnavailable(message);
    throw new Error(message);
  }
  if (!data || data.page !== page || typeof data.text !== "string" || !Array.isArray(data.formulas) ||
      data.formulas.some(formula => typeof formula !== "string") || (data.engine !== "docling" && data.engine !== "vision")) {
    throw new Error("识别结果与当前页不匹配。");
  }
  return { engine: data.engine, text: data.text, formulas: data.formulas };
}

export async function recognizeMaterialPages(
  targets: RecognitionTarget[],
  options: { rasterPdf: boolean; fullText?: boolean; signal: AbortSignal; onPage: (target: MaterialBlock) => void;
    onResult: (id: string, record: RecognitionRecord) => Promise<void> },
  fetcher: typeof fetch = fetch,
) {
  const { rasterPdf, fullText = false, signal, onPage, onResult } = options;
  if (!targets.length) return;
  const check = await fetcher(path, { signal, cache: "no-store" });
  if (!check.ok || !(await check.json().catch(() => ({})))?.available) throw new RecognitionUnavailable(unavailable);
  for (const target of targets) {
    signal.throwIfAborted();
    onPage(target.source);
    let record: RecognitionRecord;
    try {
      record = { result: await requestPage(target, rasterPdf, fullText, signal, fetcher) };
    } catch (cause) {
      if (signal.aborted || cause instanceof RecognitionUnavailable || cause instanceof TypeError) throw cause;
      record = { problem: cause instanceof Error && cause.message ? cause.message : "识别失败，可手动转录。", ...(cause instanceof NoContent && {noContent:true}) };
    }
    signal.throwIfAborted();
    await onResult(target.source.id, record);
  }
}
