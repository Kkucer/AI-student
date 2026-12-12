import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { applicationOrigin, authClient, privateResponse } from "@/lib/account-server";
import { bodyFailure } from "@/lib/bounded-body";
import { materialRequestLimit, readMaterialForm } from "@/lib/material-upload-server";
import { materialFileLimit } from "@/lib/material-types";
import { attachmentTextLimit, convertible, fileExtension } from "@/lib/whyboard/attachments";

export const runtime = "nodejs";
export const maxDuration = 120;
const run = promisify(execFile);
const loopback = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1"]);
let converting = false;

async function converterPython(request: Request) {
  const configured = process.env.MARKITDOWN_PYTHON?.trim();
  const forwarded = request.headers.get("x-forwarded-for")?.split(",") ?? [];
  const local = process.env.NODE_ENV === "development" && loopback.has(new URL(applicationOrigin(request)).hostname) &&
    forwarded.every(value => loopback.has(value.trim()));
  if (local) {
    return configured || join(process.cwd(), ".venv-markitdown",
      process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  }
  if (!configured) return;
  const client = await authClient();
  const result = await client?.auth.getUser();
  if (result?.data.user && !result.error) return configured;
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== applicationOrigin(request) || request.headers.get("sec-fetch-site") === "cross-site") {
    return privateResponse({ message: "请从当前学习页导入材料。" }, 403);
  }
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
    return privateResponse({ message: "请选择要导入的文档。" }, 400);
  }
  if (Number(request.headers.get("content-length")) > materialRequestLimit) {
    return privateResponse({ message: "文档超过 16 MB，请拆分后导入。" }, 413);
  }

  const python = await converterPython(request).catch(() => undefined);
  if (!python) return privateResponse({ message: "当前工作台未启用文档转换。" }, 503);
  if (converting) return privateResponse({ message: "正在转换另一份文档，请稍后重试。" }, 429);

  converting = true;
  let folder: string | undefined;
  try {
    let form: FormData;
    try { form = await readMaterialForm(request); }
    catch (error) { return bodyFailure(error, "无法读取上传的文档。", "文档超过 16 MB。"); }
    const file = form.get("file");
    if (form.getAll("file").length !== 1 || !(file instanceof File) || !file.size || file.size > materialFileLimit) {
      return privateResponse({ message: "请选择 16 MB 以内且非空的文档。" }, 400);
    }
    const extension = fileExtension(file.name);
    if (!convertible.some(value => value === extension)) {
      return privateResponse({ message: "当前转换器不支持这种文件格式。" }, 415);
    }
    request.signal.throwIfAborted();
    folder = await mkdtemp(join(tmpdir(), "whyboard-markdown-"));
    const input = join(folder, "source." + extension);
    await writeFile(input, Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
    const script = await readFile(join(process.cwd(), "scripts/material_markdown.py"), "utf8");
    const full = form.get("scope") === "atlas";
    const output = join(folder, "material.md");
    const { stdout } = await run(python, ["-c", script, input, String(attachmentTextLimit), ...(full ? [output] : [])],
      {
        timeout: full ? 105_000 : 45_000, maxBuffer: 128 * 1024, signal: request.signal, cwd: folder,
        env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, PYTHONUTF8: "1", OMP_NUM_THREADS: "2", DO_NOT_TRACK: "1" },
      });
    if (full) return new Response(await readFile(output), { headers: {
      "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
    const result = JSON.parse(stdout) as { text?: unknown; truncated?: unknown };
    if (typeof result.text !== "string" || typeof result.truncated !== "boolean") throw new Error("Invalid conversion result");
    const text = result.text.slice(0, attachmentTextLimit).trim();
    return privateResponse({ text, truncated: result.truncated || result.text.length > attachmentTextLimit });
  } catch (cause) {
    const error = cause as NodeJS.ErrnoException & { stderr?: string; killed?: boolean };
    if (error.code === "ENOENT" || error.stderr?.includes("No module named 'markitdown'")) {
      return privateResponse({ message: "文档转换环境未就绪。可先导入纯文本、PDF 或图片。" }, 503);
    }
    if (error.killed) return privateResponse({ message: "文档转换超时，请拆分后重试。" }, 504);
    return privateResponse({ message: "无法转换这份文档，请确认文件完整且未加密。" }, 422);
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
    converting = false;
  }
}
