import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ModelCredential } from "./tutor-provider";

// Share across ports of this checkout, never across unrelated project copies.
function defaultFile() {
  const project = createHash("sha256").update(process.env.WHYBOARD_DESKTOP_ID || process.cwd()).digest("hex").slice(0, 16);
  return join(homedir(), ".whyboard", `model-${project}.json`);
}

export async function readLocalDefault(): Promise<unknown> {
  try {
    return JSON.parse(await readFile(defaultFile(), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function saveLocalDefault(credential: ModelCredential) {
  const file = defaultFile();
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + "." + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(credential), { flag: "wx", mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function removeLocalDefault() {
  await rm(defaultFile(), { force: true });
}
