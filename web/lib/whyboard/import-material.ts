import { extractMaterial } from "../material-extract";
import { openMaterialImage } from "../material-image";
import { recognizeMaterialPages, type RecognitionInput } from "../material-recognition";
import { locationLabel, materialFileLimit, type MaterialBlock } from "../material-types";
import { attachmentTextLimit, attachmentTextLimitForName, cleanAttachmentText, fileExtension, importKind } from "./attachments";

export type ImportedStudyMaterial = { text: string; ocrFile?: File; notice?: string; photoMode?: "auto" };

async function recognizePhoto(file:File,signal:AbortSignal,full:boolean):Promise<ImportedStudyMaterial> {
  const source:MaterialBlock={id:"image",title:file.name,location:{kind:"page",number:1},text:"",formulas:[]};
  let text="";
  await recognizeMaterialPages([{source,input:{kind:"image",file}}],{
    rasterPdf:true,fullText:full,signal,onPage:()=>{},
    async onResult(_,record){
      if ("problem" in record) {
        // An unavailable service, timeout or failed upload is not an OCR finding.
        if (!record.noContent) throw new Error(record.problem);
        return;
      }
      text=cleanAttachmentText([record.result.text,...record.result.formulas.map(value=>`$$\n${value}\n$$`)].filter(Boolean).join("\n\n"));
    },
  });
  signal.throwIfAborted();
  return {...(text && !full ? excerpt(text) : {text}),ocrFile:file};
}

function excerpt(raw: string, notices: string[] = [], convertedExcerpt = false, limit = attachmentTextLimit): ImportedStudyMaterial {
  const text = cleanAttachmentText(raw);
  if (!text) throw new Error("未读到可用文字，请换一份清晰或带文字层的文件。");
  if (convertedExcerpt || text.length > limit) notices.push("仅附上前 " + limit + " 个字符");
  return { text: text.slice(0, limit).trimEnd(), ...(notices.length && { notice: notices.join("，") }) };
}

async function convertDocument(file: File, signal: AbortSignal, full: boolean) {
  const form = new FormData();
  form.set("file", file);
  if (full) form.set("scope", "atlas");
  const response = await fetch("/api/material/markdown", {
    method: "POST", body: form, signal: AbortSignal.any([signal, AbortSignal.timeout(full ? 130_000 : 65_000)]),
  });
  const result = full && response.ok ? { text: await response.text() } : await response.json().catch(() => null);
  if (!response.ok || typeof result?.text !== "string") {
    throw new Error(result?.message || "文档转换未完成，请重试。");
  }
  const text = result.text.replace(/<!--[\s\S]*?-->/g, "").replace(/!\[[^\]]*\]\([^\n)]*\)/g, "").trim();
  return { text, truncated: result.truncated === true };
}

async function recognize(file: File, blocks: MaterialBlock[], kind: "pdf" | "slide",
  signal: AbortSignal, onProgress: (label: string) => void, full: boolean) {
  const input: RecognitionInput = { kind, file };
  const chunks: string[] = [];
  let problem = "";
  let failed = 0;
  try {
    await recognizeMaterialPages(blocks.map(source => ({ source, input })), {
      rasterPdf: true, fullText: full, signal,
      onPage: source => onProgress("正在识别" + locationLabel(source.location) + "…"),
      async onResult(id, record) {
        if ("problem" in record) {
          failed++;
          problem ||= record.problem;
          return;
        }
        const source = blocks.find(block => block.id === id)!;
        const text = [record.result.text, ...record.result.formulas.map(formula => "$$\n" + formula + "\n$$")].filter(Boolean).join("\n\n");
        if (text) chunks.push("## " + locationLabel(source.location) + "（OCR）\n\n" + text);
      },
    });
  } catch (error) {
    signal.throwIfAborted();
    failed = blocks.length - chunks.length;
    problem = error instanceof Error ? error.message : "OCR 暂时不可用。";
  }
  return { text: chunks.join("\n\n"), problem, failed };
}

export async function importStudyMaterial(file: File, signal: AbortSignal, onProgress: (label: string) => void,
  { full = false, deferPhoto = false }: { full?: boolean; deferPhoto?:boolean } = {}): Promise<ImportedStudyMaterial> {
  if (!file.size) throw new Error("文件为空。");
  const extension = fileExtension(file.name);
  const kind = importKind(extension);
  if (!kind) throw new Error("请选择 PDF、Word、Excel、PPTX、文本或 PNG、JPG、WebP 图片。");
  if (file.size > materialFileLimit && (!full || kind !== "text")) throw new Error("文件超过 16 MB，请拆分后导入。");
  // A successfully read but empty document can be skipped in a full atlas import.
  const finish = (text: string, notices: string[] = [], truncated = false): ImportedStudyMaterial => full
    ? { text: cleanAttachmentText(text), ...(notices.length && { notice: notices.join("，") }) }
    : excerpt(text, notices, truncated, kind === "text" ? attachmentTextLimitForName(file.name) : attachmentTextLimit);
  signal.throwIfAborted();
  if (kind === "text") {
    const bytes = await file.arrayBuffer();
    signal.throwIfAborted();
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new Error("无法读取这份文本，请另存为 UTF-8 后导入。"); }
    return finish(text);
  }
  if (kind === "image") {
    if (deferPhoto) {
      // Validate locally so choosing direct delivery never depends on the OCR service.
      (await openMaterialImage(file)).close();
      signal.throwIfAborted();
      return {text:"",ocrFile:file,photoMode:"auto"};
    }
    onProgress("正在识别图片…");
    return recognizePhoto(file,signal,full);
  }

  onProgress("正在转换文档…");
  if (extension !== "pdf" && extension !== "pptx") {
    const markdown = await convertDocument(file, signal, full);
    return finish(markdown.text, [], markdown.truncated);
  }

  const [conversion, extraction] = await Promise.allSettled([
    convertDocument(file, signal, full), extractMaterial(file, extension, { full, signal }),
  ]);
  signal.throwIfAborted();
  const converted = conversion.status === "fulfilled" ? conversion.value : undefined;
  if (extraction.status === "rejected") {
    if (converted?.text) return finish(converted.text, ["未能检查扫描页"], converted.truncated);
    throw extraction.reason;
  }

  const blocks = extraction.value.blocks;
  const scanned = blocks.filter(block => !block.text.trim() && !block.formulas.length &&
    (extension === "pdf" || block.shapes?.some(shape => shape.kind === "picture")));
  const fallback = blocks.filter(block => block.text.trim() || block.formulas.length).map(block =>
    ["## " + locationLabel(block.location), block.text, ...block.formulas.map(formula => "$$\n" + formula + "\n$$")]
      .filter(Boolean).join("\n\n")).join("\n\n");
  const digital = converted?.text || fallback;
  if (!scanned.length) {
    if (!digital && conversion.status === "rejected") throw conversion.reason;
    return finish(digital, [], converted?.truncated);
  }

  const result = await recognize(file, scanned, extension === "pdf" ? "pdf" : "slide", signal, onProgress, full);
  if (!digital && !result.text && result.problem) throw new Error(result.problem);
  const notices = result.failed ? ["有 " + result.failed + " 页未识别"] : [];
  return finish([digital, result.text].filter(Boolean).join("\n\n"), notices, converted?.truncated);
}
