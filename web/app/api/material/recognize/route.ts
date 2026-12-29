import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { applicationOrigin, authClient, privateResponse } from "@/lib/account-server";
import { bodyFailure } from "@/lib/bounded-body";
import { credentialLoopback } from "@/lib/credential-protection-server";
import { materialFileLimit, materialMaxBlocks, type MaterialOcrEngine } from "@/lib/material-types";
import { isMaterialRecognitionPng, materialRequestLimit, readMaterialForm } from "@/lib/material-upload-server";

export const runtime = "nodejs";
export const maxDuration = 120;

const run = promisify(execFile);
let pending = false;

type Processor = { command: string; engine: MaterialOcrEngine; script?: string };

async function processors(request: Request): Promise<Processor[]> {
  const vision = process.env.WHYBOARD_DESKTOP_VISION;
  if (vision && process.platform === "darwin" && credentialLoopback(request, applicationOrigin(request), true)) {
    return [{ command: vision, engine: "vision" }];
  }
  const localHosts = ["localhost", "127.0.0.1", "[::1]", "::1"];
  const host = new URL(applicationOrigin(request)).hostname;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map(value => value.trim()) ?? [];
  const local = process.env.NODE_ENV === "development" && localHosts.includes(host) &&
    forwarded.every(value => localHosts.includes(value) || value === "::ffff:127.0.0.1");
  const configured = process.env.DOCLING_PYTHON?.trim();
  if (!local) {
    if (!configured) return [];
    const client = await authClient();
    const { data, error } = await client?.auth.getUser() ?? {};
    if (error || !data?.user) return [];
  }
  const python = configured || join(process.cwd(), ".venv-docling", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const probe = "import importlib.util as u; raise SystemExit(0 if all(u.find_spec(m) for m in ('docling', 'onnxruntime')) else 1)";
  const docling = await run(python, ["-c", probe], { timeout: 4000, maxBuffer: 4096 }).then(() => true, () => false);
  const result: Processor[] = docling ? [{ command: python, engine: "docling", script: "recognize_pdf.py" }] : [];
  if (local && process.platform === "darwin") {
    const swift = await run("/usr/bin/xcrun", ["--find", "swift"], { timeout: 4000, maxBuffer: 4096 }).then(result => result.stdout.trim(), () => "");
    if (swift) result.push({ command: swift, engine: "vision", script: "recognize_pdf.swift" });
  }
  return result;
}

export async function GET(request: Request) {
  return privateResponse({ available: (await processors(request).catch(() => [])).length > 0 });
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== applicationOrigin(request)) return privateResponse({ message: "请从工作台重试识别。" }, 403);
  const [worker, fallback] = await processors(request).catch(() => []);
  if (!worker) return privateResponse({ message: "当前工作台未启用自动识别，可继续手动转录。" }, 503);
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;")) return privateResponse({ message: "请选择要识别的 PDF 页或幻灯片。" }, 400);
  if (Number(request.headers.get("content-length")) > materialRequestLimit) return privateResponse({ message: "文件超过 16 MB，请拆分后再试。" }, 413);
  if (pending) return privateResponse({ message: "正在识别另一页，请稍后重试。" }, 429);

  pending = true;
  let folder: string | undefined;
  try {
    let form: FormData;
    try { form = await readMaterialForm(request); }
    catch (error) { return bodyFailure(error, "上传格式无效，请重新选择要识别的材料。", "文件超过 16 MB，请拆分后再试。"); }
    const file = form.get("file");
    const page = Number(form.get("page"));
    const kind = form.get("source");
    if (kind !== null && kind !== "slide" && kind !== "page-image") return privateResponse({ message: "无法识别此来源。" }, 400);
    const image = kind !== null;
    const fullText = image && form.get("scope") === "atlas";
    if (!(file instanceof File) || !file.size || file.size > materialFileLimit || !Number.isInteger(page) || page < 1 || (!fullText && page > materialMaxBlocks)) {
      return privateResponse({ message: "请选择 16 MB 以内的材料和有效页码。" }, 400);
    }
    const header = Buffer.from(await file.slice(0, 1024).arrayBuffer());
    if (image) {
      if (!isMaterialRecognitionPng(header)) {
        return privateResponse({ message: kind === "slide" ? "幻灯片识别图无效或尺寸超出范围。" : "页图无效或尺寸超出范围。" }, 422);
      }
    } else if (!header.includes("%PDF-")) {
      return privateResponse({ message: "文件不是可识别的 PDF。" }, 422);
    }
    folder = await mkdtemp(join(tmpdir(), "feynman-ocr-"));
    const source = join(folder, image ? "page.png" : "source.pdf");
    const output = join(folder, "result.json");
    const processingPage = image ? 1 : page;
    await writeFile(source, Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
    const execute = (selected: Processor, timeout: number) => run(selected.command,
      [...(selected.script ? [join(process.cwd(), "scripts", selected.script)] : []), source, output, String(processingPage), image || form.get("force") === "1" ? "1" : "0"], {
        maxBuffer: 256 * 1024, timeout, signal: request.signal,
        env: { ...process.env, DO_NOT_TRACK: "1", HF_HUB_DISABLE_TELEMETRY: "1", TOKENIZERS_PARALLELISM: "false", OMP_NUM_THREADS: "4" },
      });
    let selected = worker;
    try {
      await execute(worker, fallback ? 78_000 : 108_000);
    } catch (error) {
      if (!fallback || request.signal.aborted) throw error;
      selected = fallback;
      await rm(output, { force: true });
      await execute(fallback, 25_000);
    }
    const size = (await stat(output)).size;
    if (!size || size > (fullText ? materialFileLimit : 180_000)) throw new Error("Invalid OCR data size");
    const { page: actualPage, text, formulas } = JSON.parse(await readFile(output, "utf-8")) as {
      page?: number; text?: unknown; formulas?: unknown;
    };
    if (actualPage !== processingPage || typeof text !== "string" || !Array.isArray(formulas)) throw new Error("Invalid OCR data shape");
    const excerpts = fullText ? text.trim() : text.trim().slice(0, 6000);
    const expressions = formulas.filter((formula): formula is string => typeof formula === "string" && formula.trim().length > 0 && formula.length <= 1000).slice(0, 24);
    if (!excerpts && !expressions.length) return privateResponse({ code: "no-content", message: "这一页未识别出可用的文字或公式，可手动转录。" }, 422);
    return privateResponse({ page, engine: selected.engine, text: excerpts, formulas: expressions });
  } catch (error) {
    const cause = error as NodeJS.ErrnoException & { killed?: boolean };
    if (cause.code === "ENOENT") return privateResponse({ message: "Docling 环境不可用，可先手动转录。" }, 503);
    if (cause.killed) return privateResponse({ message: "识别超时，请稍后重试或手动转录。" }, 504);
    return privateResponse({ message: "当前识别失败，请检查材料或手动转录。" }, 422);
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
    pending = false;
  }
}
