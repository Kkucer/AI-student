import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { applicationOrigin, privateResponse } from "@/lib/account-server";
import { bodyFailure } from "@/lib/bounded-body";
import { materialFileLimit } from "@/lib/material-types";
import { materialRequestLimit, readMaterialForm } from "@/lib/material-upload-server";

export const runtime = "nodejs";

const signature = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const runner = promisify(execFile);
const registry = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
</oor:items>`;
let converting = false;

export async function POST(request: Request) {
  if (request.headers.get("origin") !== applicationOrigin(request)) return privateResponse({ message: "请从工作台重试转换。" }, 403);
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;")) return privateResponse({ message: "请选择旧版 PPT 文件。" }, 400);
  if (Number(request.headers.get("content-length")) > materialRequestLimit) return privateResponse({ message: "文件超过 16 MB，请拆分后再试。" }, 413);
  if (converting) return privateResponse({ message: "另一份 PPT 正在转换，请稍后重试。" }, 429);
  converting = true;
  let folder: string | undefined;
  try {
    let data: FormData;
    try { data = await readMaterialForm(request); }
    catch (error) { return bodyFailure(error, "上传格式无效，请重新选择旧版 PPT。", "文件超过 16 MB，请拆分后再试。"); }
    const file = data.get("file");
    if (!(file instanceof File) || !/\.ppt$/i.test(file.name) || file.size > materialFileLimit) {
      return privateResponse({ message: "仅可转换 16 MB 以内的旧版 PPT。" }, 400);
    }
    if (!Buffer.from(await file.slice(0, 8).arrayBuffer()).equals(signature)) {
      return privateResponse({ message: "文件不是可识别的旧版 PPT。请确认扩展名和文件内容。" }, 422);
    }
    folder = await mkdtemp(join(tmpdir(), "feynman-ppt-"));
    const source = join(folder, "source.ppt");
    const output = join(folder, "source.pdf");
    const profile = join(folder, "profile");
    await mkdir(join(profile, "user"), { recursive: true, mode: 0o700 });
    await writeFile(join(profile, "user", "registrymodifications.xcu"), registry, { mode: 0o600 });
    await writeFile(source, Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
    await runner(process.env.SOFFICE_PATH || "soffice", [
      "-env:UserInstallation=" + pathToFileURL(profile).href, "--headless", "--invisible", "--norestore", "--nodefault",
      "--convert-to", "pdf:impress_pdf_Export", "--outdir", folder, source,
    ], { timeout: 42000, signal: request.signal, killSignal: "SIGTERM", maxBuffer: 128 * 1024 });
    const result = await stat(output).catch(() => null);
    if (!result?.size || result.size > 32 * 1024 * 1024) return privateResponse({ message: "未得到可预览的文件，或转换结果超过 32 MB。" }, 422);
    return new Response(new Uint8Array(await readFile(output)), { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") {
      return privateResponse({ message: "旧版 PPT 转换器不可用。可将课件另存为 PPTX 或 PDF 后导入。" }, 503);
    }
    return privateResponse({ message: "转换失败或超时。请确认文件可打开后重试。" }, 422);
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
    converting = false;
  }
}
