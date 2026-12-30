import { materialFileLimit, materialMaxBlocks, type MaterialBlock, type MaterialExtraction, type MaterialFormat, type SlideShape } from "./material-types";
import { openMaterialImage } from "./material-image";
import type { TextItem } from "pdfjs-dist/types/src/display/api";

const maxText = 16000;
const maxFormulas = 24;
const maxFormulaLength = 1000;
const maxShapes = 140;
const maxXmlBytes = 2 * 1024 * 1024;
const maxArchiveXmlBytes = 10 * 1024 * 1024;
const maxArchiveImageBytes = 24 * 1024 * 1024;

export function detectFormat(name: string): MaterialFormat | null {
  const extension = /\.([a-z]+)$/i.exec(name.trim())?.[1].toLowerCase();
  switch (extension) {
    case "md":
    case "markdown":
      return "markdown";
    case "pdf":
      return "pdf";
    case "pptx":
      return "pptx";
    case "ppt":
      return "ppt";
    case "png":
    case "jpg":
    case "jpeg":
      return "image";
    default:
      return null;
  }
}

function basename(name: string) {
  return (name.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "").replace(/[\u0000-\u001f\u007f]/g, "").trim() || "未命名材料").slice(0, 120);
}

function plainTitle(line: string) {
  return line.slice(0, 500).replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_\x60]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
}

function formulasIn(text: string) {
  const formulas = new Set<string>();
  const masked = text.replace(/(\x60+)[^\r\n]*?\1/g, "");
  for (const match of masked.matchAll(/(?<!\\)\\\[([\s\S]*?)\\\]|(?<!\\)\\\(([\s\S]*?)\\\)|(?<![\\$])\$\$([\s\S]*?)(?<!\\)\$\$|(?<![\\$])\$(?![\s$])((?:\\.|[^$\\\r\n])+?)(?<!\s)\$(?!\$)/g)) {
    const formula = (match[1] ?? match[2] ?? match[3] ?? match[4]).trim();
    if (formula && formula.length <= maxFormulaLength) formulas.add(formula);
    if (formulas.size === maxFormulas) break;
  }
  return [...formulas];
}

const latexCharacters: Record<string, string> = {
  "π": "\\pi ", "θ": "\\theta ", "φ": "\\phi ", "α": "\\alpha ", "β": "\\beta ", "γ": "\\gamma ",
  "Δ": "\\Delta ", "λ": "\\lambda ", "μ": "\\mu ", "ω": "\\omega ", "ρ": "\\rho ", "∞": "\\infty ",
  "∂": "\\partial ", "∫": "\\int ", "∑": "\\sum ", "∏": "\\prod ", "×": "\\times ", "÷": "\\div ",
  "·": "\\cdot ", "−": "-", "±": "\\pm ", "≤": "\\le ", "≥": "\\ge ", "≠": "\\ne ", "≈": "\\approx ",
  "→": "\\to ", "⇒": "\\Rightarrow ", "∈": "\\in ", "√": "\\sqrt ", "ⅆ": "d",
};
const exponents: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-", "⁺": "+" };
const subscripts: Record<string, string> = { "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9", "₋": "-", "₊": "+" };

function asLatex(text: string) {
  return text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, value => "^{" + Array.from(value, character => exponents[character]).join("") + "}")
    .replace(/[₀₁₂₃₄₅₆₇₈₉₋₊]+/g, value => "_{" + Array.from(value, character => subscripts[character]).join("") + "}")
    .replace(/[πθφαβγΔλμωρ∞∂∫∑∏×÷·−±≤≥≠≈→⇒∈√ⅆ]/g, symbol => latexCharacters[symbol]).trim();
}

function equationLines(text: string) {
  return text.split("\n").map(line => line.trim()).filter(line => {
    if (line.length < 3 || line.length > 180 || !/^(?:[A-Za-zα-ωΑ-Ω\d(\\∫∑√-])/.test(line) || !/[=≤≥≈∫∑√]/.test(line)) return false;
    return /^[\p{Script=Greek}A-Za-z\d⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺₀₁₂₃₄₅₆₇₈₉₋₊∞∂∫∑∏×÷·−±≤≥≠≈→⇒∈√ⅆ+*/=().,[\]{}|^_\-\\ \t]+$/u.test(line);
  }).map(asLatex);
}

function uniqueFormulas(...groups: string[][]) {
  return [...new Set(groups.flat().filter(formula => formula && formula.length <= maxFormulaLength))].slice(0, maxFormulas);
}

export function parseMarkdown(source: string, name: string): MaterialExtraction {
  const lines = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (!lines.some(line => line.trim())) throw new Error("Markdown 文件没有可导入的内容。");

  const boundaries: { start: number; title: string; level: number }[] = [];
  const formulaLines: string[] = [];
  let fence: { marker: string; length: number } | null = null;
  let previousCanBeHeading = false;
  for (const [index, line] of lines.entries()) {
    const mark = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence.marker && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      formulaLines.push("");
      previousCanBeHeading = false;
      continue;
    }
    if (mark) {
      fence = { marker: mark[1][0], length: mark[1].length };
      formulaLines.push("");
      previousCanBeHeading = false;
      continue;
    }
    formulaLines.push(line);
    const atx = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/.exec(line);
    const setext = /^ {0,3}(=+|-+)\s*$/.exec(line);
    const heading: string = atx ? plainTitle(atx[2].replace(/[ \t]+#+\s*$/, "")) :
      setext && previousCanBeHeading ? plainTitle(lines[index - 1]) : "";
    if (heading) {
      boundaries.push({ start: atx ? index : index - 1, title: heading, level: atx ? atx[1].length : setext?.[1][0] === "=" ? 1 : 2 });
    }
    previousCanBeHeading = !heading && /^\S/.test(line) && !/^(?:[>*_~\x60#]|[-+]\s|\d+[.)]\s)/.test(line);
  }

  const title = boundaries.find(heading => heading.level === 1)?.title ?? boundaries[0]?.title ?? basename(name);
  if (boundaries.length === 0 || (boundaries[0].start > 0 && lines.slice(0, boundaries[0].start).some(line => line.trim()))) {
    boundaries.unshift({ start: 0, title: boundaries.length ? "导言" : title, level: 0 });
  }
  if (boundaries.length > materialMaxBlocks) throw new Error("讲义章节超过 " + materialMaxBlocks + " 个，请拆分后再导入。");

  const blocks: MaterialBlock[] = boundaries.map((heading, index) => {
    const end = boundaries[index + 1]?.start ?? lines.length;
    const text = lines.slice(heading.start, end).join("\n").trimEnd();
    const math = formulaLines.slice(heading.start, end).join("\n").slice(0, maxText);
    return { id: "lines-" + (heading.start + 1), title: heading.title, location: { kind: "lines", start: heading.start + 1, end },
      text: text.slice(0, maxText), formulas: uniqueFormulas(formulasIn(math), equationLines(math)) };
  });
  return { title, blocks };
}

const previewRequests = new WeakMap<HTMLCanvasElement, symbol>();
const olderDecks = new WeakMap<File, Promise<MaterialBlock[]>>();

export function restoreSlidePreview(file: File, id: string) {
  let pages = olderDecks.get(file);
  if (!pages) {
    pages = extractMaterial(file, "pptx").then(result => result.blocks).catch(error => {
      olderDecks.delete(file);
      throw error;
    });
    olderDecks.set(file, pages);
  }
  return pages.then(blocks => blocks.find(block => block.id === id));
}

async function openPdf(file: Blob) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  }
  return pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true,
    enableXfa: false, maxImageSize: 16_777_216,
  });
}

type MathTextLine = {
  text: string; baseline: number; height: number; end: number;
  script?: { sign: "^" | "_"; start: number; baseline: number };
};

function pdfEquationLines(items: TextItem[]) {
  const lines: string[] = [];
  let line: MathTextLine | undefined;
  for (const item of items) {
    const glyphs = item.str.trim();
    if (!glyphs || item.height <= 0) continue;
    const [scale, skew, , , x, baseline] = item.transform;
    const end = x + item.width;
    if (scale <= 0 || Math.abs(skew) > scale * 0.2 || item.dir !== "ltr") {
      if (line) lines.push(line.text);
      lines.push(glyphs);
      line = undefined;
      continue;
    }
    if (line) {
      const offset = baseline - line.baseline;
      const gap = x - line.end;
      const normal = Math.abs(offset) <= Math.max(1, line.height * 0.13);
      if (normal && gap >= -line.height * 0.2 && gap <= line.height * 2) {
        const separator = gap > line.height * 0.19 || /^\s/.test(item.str) ? " " : "";
        line.text += separator + glyphs;
        line.end = Math.max(line.end, end);
        line.script = undefined;
        continue;
      }
      const sign = offset > 0 ? "^" : "_";
      const previous = line.script;
      const overlap = previous && previous.sign !== sign && Math.abs(x - previous.start) <= line.height * 0.2;
      const attached = gap >= -line.height * 0.18 && gap <= line.height * 0.42;
      if (item.height <= line.height * 0.83 && Math.abs(offset) >= line.height * 0.17 && Math.abs(offset) <= line.height * 0.78 &&
        /^[A-Za-z0-9+\-−]+$/.test(glyphs) && /[\p{L}\d)\]}∫∑∏]$/u.test(line.text) && (attached || overlap)) {
        if (previous?.sign === sign && Math.abs(previous.baseline - baseline) <= 1 && gap <= line.height * 0.16) {
          line.text = line.text.slice(0, -1) + glyphs + "}";
        } else {
          line.text += sign + "{" + glyphs + "}";
          line.script = { sign, start: x, baseline };
        }
        line.end = Math.max(line.end, end);
        continue;
      }
      lines.push(line.text);
    }
    line = { text: glyphs, baseline, height: item.height, end };
  }
  if (line) lines.push(line.text);
  return equationLines(lines.join("\n"));
}

async function parsePdf(file: Blob, name: string, kind: "page" | "slide", full = false, signal?: AbortSignal) {
  const task = await openPdf(file);
  try {
    const document = await task.promise;
    if (!full && document.numPages > materialMaxBlocks) throw new Error("材料超过 " + materialMaxBlocks + " 页，请拆分后再导入。");
    const blocks: MaterialBlock[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      signal?.throwIfAborted();
      const page = await document.getPage(number);
      try {
        const content = await page.getTextContent();
        const items: TextItem[] = [];
        let text = "";
        let previousY: number | undefined;
        let previousEnd: number | undefined;
        for (const item of content.items) {
          if (!("str" in item)) continue;
          items.push(item);
          const [, , , , x, y] = item.transform;
          const threshold = Math.max(1, item.height * 0.55);
          if (text && !text.endsWith("\n") && previousY !== undefined && Math.abs(previousY - y) > threshold) text += "\n";
          if (text && !/\s$/.test(text) && !/^\s/.test(item.str) && previousEnd !== undefined && x - previousEnd > Math.max(1, item.height * 0.26)) text += " ";
          text += item.str + (item.hasEOL ? "\n" : "");
          previousY = item.hasEOL ? undefined : y;
          previousEnd = item.hasEOL ? undefined : x + item.width;
          if (!full && text.length > maxText) break;
        }
        text = full ? text.trim() : text.trim().slice(0, maxText);
        blocks.push({
          id: kind + "-" + number, title: "第 " + number + (kind === "page" ? " 页" : " 张幻灯片"),
          location: { kind, number }, text, formulas: uniqueFormulas(formulasIn(text), pdfEquationLines(items)),
        });
      } finally {
        page.cleanup();
      }
    }
    return { title: basename(name), blocks };
  } finally {
    await task.destroy();
  }
}

export async function renderPdfPage(file: Blob, pageNumber: number, canvas: HTMLCanvasElement, recognitionSide?: number) {
  const revision = Symbol();
  previewRequests.set(canvas, revision);
  const task = await openPdf(file);
  try {
    const documentProxy = await task.promise;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > documentProxy.numPages) throw new Error("预览页不在材料范围内。");
    const page = await documentProxy.getPage(pageNumber);
    const source = page.getViewport({ scale: 1 });
    const scale = recognitionSide ? recognitionSide / Math.max(source.width, source.height) :
      Math.min(1.6, 1200 / source.width, 1600 / source.height);
    const viewport = page.getViewport({ scale });
    const buffer = document.createElement("canvas");
    buffer.width = Math.max(1, Math.round(viewport.width));
    buffer.height = Math.max(1, Math.round(viewport.height));
    const context = buffer.getContext("2d");
    if (!context) throw new Error("当前浏览器不能显示 PDF 页预览。");
    await page.render({ canvas: buffer, canvasContext: context, viewport }).promise;
    if (previewRequests.get(canvas) !== revision) return;
    canvas.width = buffer.width;
    canvas.height = buffer.height;
    canvas.getContext("2d")?.drawImage(buffer, 0, 0);
  } catch (error) {
    if (previewRequests.get(canvas) === revision) throw error;
  } finally {
    await task.destroy();
    if (previewRequests.get(canvas) === revision) previewRequests.delete(canvas);
  }
}

function xml(data: Uint8Array | undefined, hint: string) {
  if (!data) throw new Error("课件缺少" + hint + "。");
  const encoding = data[0] === 0xff && data[1] === 0xfe ? "utf-16le" :
    data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : "utf-8";
  const text = new TextDecoder(encoding, { fatal: true }).decode(data);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("课件包含不支持的 XML 声明。");
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.getElementsByTagNameNS("*", "parsererror").length) throw new Error("课件中" + hint + "的格式无效。");
  return document.documentElement;
}

function direct(element: Element | undefined, name: string) {
  return element && Array.from(element.children).find(child => child.localName === name);
}

function descendants(element: Element, name: string) {
  return Array.from(element.getElementsByTagNameNS("*", name));
}

/** Text-only import for the notebook, including when no desktop converter is installed. */
export async function wordParagraphs(file:File,signal:AbortSignal){
  const {unzipSync}=await import("fflate");
  const bytes=new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  let size=0;
  const path="word/document.xml";
  const parts=unzipSync(bytes,{filter:entry=>{
    if(entry.name!==path)return false;
    size+=entry.originalSize;
    if(size>maxArchiveXmlBytes)throw new Error("讲义过大，请拆分后导入。");
    return true;
  }});
  const root=xml(parts[path],"Word 正文");
  return descendants(root,"p").map(p=>descendants(p,"t").map(t=>t.textContent).join("").trim()).filter(Boolean).join("\n\n");
}

function attr(element: Element | undefined, name: string) {
  return element?.getAttribute(name) ?? "";
}

function localAttr(element: Element | undefined, name: string) {
  return Array.from(element?.attributes ?? []).find(item => item.localName === name)?.value ?? "";
}

function metric(element: Element | undefined, name: string) {
  const value = Number(attr(element, name));
  return Number.isFinite(value) ? value : 0;
}

function enabled(element: Element | undefined, name: string) {
  return ["1", "true"].includes(attr(element, name));
}

const mathNamespaces = new Set(["http://schemas.openxmlformats.org/officeDocument/2006/math", "http://purl.oclc.org/ooxml/officeDocument/math"]);
const relationshipNamespaces = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships", "http://purl.oclc.org/ooxml/officeDocument/relationships",
]);

function relationshipId(element: Element | undefined, name: "id" | "embed") {
  return Array.from(element?.attributes ?? []).find(item => item.localName === name && relationshipNamespaces.has(item.namespaceURI ?? ""))?.value ?? "";
}

function officeMath(element: Element | undefined): string {
  if (!element) return "";
  const child = (name: string) => officeMath(direct(element, name));
  switch (element.localName) {
    case "f": return "\\frac{" + child("num") + "}{" + child("den") + "}";
    case "sSup": return "{" + child("e") + "}^{" + child("sup") + "}";
    case "sSub": return "{" + child("e") + "}_{" + child("sub") + "}";
    case "sSubSup": return "{" + child("e") + "}_{" + child("sub") + "}^{" + child("sup") + "}";
    case "rad": {
      const degree = child("deg");
      return "\\sqrt" + (degree ? "[" + degree + "]" : "") + "{" + child("e") + "}";
    }
    case "bar": return "\\overline{" + child("e") + "}";
    case "d": {
      const props = direct(element, "dPr");
      const opening = localAttr(direct(props, "begChr"), "val") || "(";
      const closing = localAttr(direct(props, "endChr"), "val") || ")";
      return opening + child("e") + closing;
    }
    case "nary": {
      const operator = localAttr(direct(direct(element, "naryPr"), "chr"), "val") || "∑";
      const lower = child("sub");
      const upper = child("sup");
      return asLatex(operator) + (lower ? "_{" + lower + "}" : "") + (upper ? "^{" + upper + "}" : "") + " {" + child("e") + "}";
    }
    case "t": return asLatex((element.textContent ?? "").replace(/[%#$&]/g, "\\$&"));
    default: return Array.from(element.children).filter(item => !item.localName.endsWith("Pr")).map(officeMath).join("");
  }
}

type Frame = { x: number; y: number; sx: number; sy: number };

function textIn(element: Element) {
  return descendants(element, "p").filter(paragraph => !mathNamespaces.has(paragraph.namespaceURI ?? ""))
    .map(paragraph => Array.from(paragraph.children).map(run => {
      if (run.localName === "br") return "\n";
      if (run.localName === "t") return run.textContent ?? "";
      return direct(run, "t")?.textContent ?? "";
    }).join("").trim()).filter(Boolean).join("\n");
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

function imageCrop(fill: Element | undefined): [number, number, number, number] {
  const source = direct(fill, "srcRect");
  const offset = (name: string) => {
    const raw = attr(source, name);
    const value = raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw) / 100000;
    return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
  };
  const left = offset("l"), top = offset("t"), right = offset("r"), bottom = offset("b");
  const width = 1 - left - right, height = 1 - top - bottom;
  return width > 0 && height > 0 ? [left, top, width, height] : [0, 0, 1, 1];
}

function slideShapes(tree: Element, slideWidth: number, slideHeight: number, imageFor: (id: string) => Blob | undefined) {
  const shapes: SlideShape[] = [];
  function add(shape: SlideShape) {
    if (shapes.length < maxShapes) shapes.push(shape);
  }
  function line(x1: number, y1: number, x2: number, y2: number) {
    add({ kind: "line", x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), flipX: x1 > x2, flipY: y1 > y2 });
  }
  function visit(container: Element, frame: Frame, depth = 0) {
    if (depth > 15) return;
    for (const shape of Array.from(container.children)) {
      if (shapes.length >= maxShapes) return;
      if (shape.localName === "grpSp") {
        const xfrm = direct(direct(shape, "grpSpPr"), "xfrm");
        const off = direct(xfrm, "off");
        const ext = direct(xfrm, "ext");
        const childOff = direct(xfrm, "chOff");
        const childExt = direct(xfrm, "chExt");
        const sx = metric(ext, "cx") / (metric(childExt, "cx") || 1) || 1;
        const sy = metric(ext, "cy") / (metric(childExt, "cy") || 1) || 1;
        visit(shape, { x: frame.x + (metric(off, "x") - metric(childOff, "x") * sx) * frame.sx,
          y: frame.y + (metric(off, "y") - metric(childOff, "y") * sy) * frame.sy, sx: frame.sx * sx, sy: frame.sy * sy }, depth + 1);
        continue;
      }
      if (shape.localName !== "sp" && shape.localName !== "cxnSp" && shape.localName !== "pic") continue;
      const props = direct(shape, "spPr");
      const transform = direct(props, "xfrm");
      const off = direct(transform, "off");
      const ext = direct(transform, "ext");
      if (!off || !ext) continue;
      const flipX = enabled(transform, "flipH");
      const flipY = enabled(transform, "flipV");
      if (shape.localName === "pic") {
        const fill = direct(shape, "blipFill");
        const image = imageFor(relationshipId(direct(fill, "blip"), "embed"));
        const width = metric(ext, "cx") * frame.sx / slideWidth;
        const height = metric(ext, "cy") * frame.sy / slideHeight;
        if (image && width > 0 && height > 0) {
          const metadata = direct(direct(shape, "nvPicPr"), "cNvPr");
          const description = (attr(metadata, "descr") || attr(metadata, "title")).trim().slice(0, 500);
          add({ kind: "picture", image, description, rotation: metric(transform, "rot") % 21600000 / 60000,
            x: (frame.x + metric(off, "x") * frame.sx) / slideWidth, y: (frame.y + metric(off, "y") * frame.sy) / slideHeight,
            width, height, flipX, flipY, crop: imageCrop(fill) });
        }
        continue;
      }
      const x = clamp((frame.x + metric(off, "x") * frame.sx) / slideWidth);
      const y = clamp((frame.y + metric(off, "y") * frame.sy) / slideHeight);
      const right = clamp((frame.x + (metric(off, "x") + metric(ext, "cx")) * frame.sx) / slideWidth);
      const bottom = clamp((frame.y + (metric(off, "y") + metric(ext, "cy")) * frame.sy) / slideHeight);
      const width = Math.max(0, right - x);
      const height = Math.max(0, bottom - y);
      const geometry = attr(direct(props, "prstGeom"), "prst");
      if (shape.localName === "cxnSp" || geometry === "line" || geometry === "lineInv" || geometry.endsWith("Connector1")) {
        const flippedY = flipY !== (geometry === "lineInv");
        line(flipX ? right : x, flippedY ? bottom : y, flipX ? x : right, flippedY ? y : bottom);
      } else if (geometry === "ellipse") {
        add({ kind: "ellipse", x, y, width, height });
      } else if ((geometry === "rect" || geometry === "roundRect") && !(enabled(direct(direct(shape, "nvSpPr"), "cNvSpPr"), "txBox"))) {
        add({ kind: "rect", x, y, width, height });
      } else if (geometry === "triangle") {
        add({ kind: "triangle", x, y, width, height, flipY });
      } else if (geometry === "rtTriangle") {
        const top = flipY ? bottom : y;
        const base = flipY ? y : bottom;
        const peak = flipX ? right : x;
        line(x, base, peak, top);
        line(peak, top, right, base);
        line(right, base, x, base);
      }
      const value = textIn(shape).replace(/\s+/g, " ").trim().slice(0, 100);
      if (value) add({ kind: "label", x, y, width, height, text: value });
    }
  }
  visit(tree, { x: 0, y: 0, sx: 1, sy: 1 });
  return shapes;
}

const slidePart = /^ppt\/slides\/[a-z\d_.-]+\.xml$/i;
const slideRelationshipsPart = /^ppt\/slides\/_rels\/[a-z\d_.-]+\.xml\.rels$/i;
const mediaPart = /^ppt\/media\/[^/\\\u0000-\u001f]+\.(?:png|jpe?g|gif|webp)$/i;

function slidePath(target: string) {
  const path = target.startsWith("/") ? target.slice(1) : "ppt/" + target;
  return slidePart.test(path) ? path : null;
}

function imagePath(slide: string, target: string) {
  if (!target || /[\\#?]|%2f|%5c/i.test(target)) return null;
  try {
    const root = "https://package.invalid";
    const resolved = new URL(target, root + "/" + slide);
    const path = decodeURIComponent(resolved.pathname.slice(1));
    return resolved.origin === root && mediaPart.test(path) ? path : null;
  } catch { return null; }
}

function imageMime(data: Uint8Array) {
  const signature = (offset: number, value: string) => Array.from(value).every((character, index) => data[offset + index] === character.charCodeAt(0));
  if (signature(0, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (signature(0, "\xff\xd8\xff")) return "image/jpeg";
  if (signature(0, "GIF87a") || signature(0, "GIF89a")) return "image/gif";
  if (signature(0, "RIFF") && signature(8, "WEBP")) return "image/webp";
  return null;
}

async function parsePptx(file: File, full: boolean): Promise<MaterialExtraction> {
  const { unzipSync } = await import("fflate");
  const buffer = new Uint8Array(await file.arrayBuffer());
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new Error("文件不是可读取的 PPTX 课件。");
  let total = 0;
  let selected = 0;
  const archive = unzipSync(buffer, { filter: item => {
    if (!slidePart.test(item.name) && !slideRelationshipsPart.test(item.name) && item.name !== "ppt/presentation.xml" &&
      item.name !== "ppt/_rels/presentation.xml.rels" && item.name !== "docProps/core.xml") return false;
    total += item.originalSize;
    selected += 1;
    if ((!full && selected > materialMaxBlocks * 2 + 3) || item.originalSize > maxXmlBytes || total > maxArchiveXmlBytes) {
      throw new Error("课件的文字或图形结构过大，请拆分后再导入。");
    }
    return true;
  } });

  const presentation = xml(archive["ppt/presentation.xml"], "演示文稿");
  const relationships = xml(archive["ppt/_rels/presentation.xml.rels"], "幻灯片顺序");
  const targets = new Map(descendants(relationships, "Relationship")
    .filter(item => attr(item, "Type").endsWith("/slide") && attr(item, "TargetMode").toLowerCase() !== "external")
    .map(item => [attr(item, "Id"), slidePath(attr(item, "Target"))]));
  const listing = direct(presentation, "sldIdLst");
  const slides = Array.from(listing?.children ?? []).filter(item => item.localName === "sldId");
  if (slides.length === 0) throw new Error("课件没有可读取的幻灯片。");
  if (!full && slides.length > materialMaxBlocks) throw new Error("课件超过 " + materialMaxBlocks + " 张幻灯片，请拆分后再导入。");
  const size = direct(presentation, "sldSz");
  const slideWidth = Math.max(1, metric(size, "cx") || 9144000);
  const slideHeight = Math.max(1, metric(size, "cy") || 6858000);

  const requestedImages = new Set<string>();
  const pages = slides.map((item, index) => {
    const path = targets.get(relationshipId(item, "id"));
    if (!path) throw new Error("第 " + (index + 1) + " 张幻灯片的位置无法读取。");
    const slide = xml(archive[path], "第 " + (index + 1) + " 张幻灯片");
    const tree = direct(direct(slide, "cSld"), "spTree") ?? slide;
    const imageIds = new Set(descendants(tree, "pic").map(picture => relationshipId(direct(direct(picture, "blipFill"), "blip"), "embed")).filter(Boolean));
    const images = new Map<string, string>();
    const rels = archive["ppt/slides/_rels/" + path.slice("ppt/slides/".length) + ".rels"];
    if (rels && imageIds.size) {
      const relationships = xml(rels, "第 " + (index + 1) + " 张幻灯片的图片关系");
      for (const item of descendants(relationships, "Relationship")) {
        const id = attr(item, "Id");
        if (!imageIds.has(id) || !attr(item, "Type").endsWith("/image") || attr(item, "TargetMode").toLowerCase() === "external") continue;
        const image = imagePath(path, attr(item, "Target"));
        if (image) { images.set(id, image); requestedImages.add(image); }
      }
    }
    return { tree, images };
  });
  const images = new Map<string, Blob>();
  if (requestedImages.size > 0) {
    let bytes = 0;
    const media = unzipSync(buffer, { filter: item => {
      if (!requestedImages.has(item.name) || item.originalSize <= 0 || item.originalSize > materialFileLimit ||
        bytes + item.originalSize > maxArchiveImageBytes) return false;
      bytes += item.originalSize;
      return true;
    } });
    for (const [path, data] of Object.entries(media)) {
      const type = imageMime(data);
      if (type) images.set(path, new Blob([data.slice()], { type }));
    }
  }
  const blocks = pages.map(({ tree, images: references }, index): MaterialBlock => {
    const text = textIn(tree).slice(0, full ? Infinity : maxText);
    const officeFormulas = descendants(tree, "oMath").filter(element => mathNamespaces.has(element.namespaceURI ?? "")).map(officeMath);
    const placeholder = descendants(tree, "sp").find(shape => descendants(shape, "ph")
      .some(ph => ["title", "ctrTitle"].includes(attr(ph, "type"))));
    const number = index + 1;
    return {
      id: "slide-" + number, title: plainTitle((placeholder ? textIn(placeholder) : text).split("\n")[0]) || "第 " + number + " 张幻灯片",
      location: { kind: "slide", number }, text,
      formulas: uniqueFormulas(officeFormulas, formulasIn(text), equationLines(text)),
      shapes: slideShapes(tree, slideWidth, slideHeight, id => images.get(references.get(id) ?? "")),
      slideAspectRatio: slideWidth / slideHeight,
    };
  });
  const title = archive["docProps/core.xml"] && plainTitle(direct(xml(archive["docProps/core.xml"], "文档属性"), "title")?.textContent ?? "");
  return { title: title || basename(file.name), blocks };
}

async function readMarkdown(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function extractMaterial(file: File, format: MaterialFormat, { full = false, signal }: { full?: boolean; signal?: AbortSignal } = {}): Promise<MaterialExtraction> {
  if (!file.size) throw new Error("文件为空，请选择含内容的材料。");
  if (file.size > materialFileLimit) throw new Error("文件超过 16 MB，请拆分后再导入。");
  if (format !== detectFormat(file.name)) throw new Error("文件扩展名与选择的材料格式不一致。");
  try {
    signal?.throwIfAborted();
    switch (format) {
      case "markdown": return parseMarkdown(await readMarkdown(file), file.name);
      case "pdf": return await parsePdf(file, file.name, "page", full, signal);
      case "pptx": return await parsePptx(file, full);
      case "image": {
        const image = await openMaterialImage(file);
        image.close();
        const title = basename(file.name);
        return { title, blocks: [{ id: "page-1", title, location: { kind: "page", number: 1 }, text: "", formulas: [] }] };
      }
      case "ppt": {
        const data = new FormData();
        data.set("file", file);
        const response = await fetch("/api/material/convert", { method: "POST", body: data, signal: AbortSignal.timeout(60000) });
        if (!response.ok) {
          const details: { message?: string; error?: string } = await response.json().catch(() => ({}));
          throw new Error(details.message || details.error || "PPT 转换失败，可以稍后重试或改为 PPTX 格式。");
        }
        const previewPdf = await response.blob();
        if (!previewPdf.size || previewPdf.size > 32 * 1024 * 1024) throw new Error("转换得到的课件预览过大或没有内容。");
        return { ...await parsePdf(previewPdf, file.name, "slide"), previewPdf };
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === "TimeoutError") throw new Error("材料转换超时，请稍后重试。");
    if (error instanceof Error && error.name === "PasswordException") throw new Error("PDF 需要密码，请导入已解锁的副本。");
    if (error instanceof Error && /[一-鿿]/.test(error.message)) throw error;
    throw new Error(format === "markdown" ? "无法读取 Markdown，请保存为 UTF-8 后重试。" : "无法解析材料，请确认文件完整并重试。");
  }
}
