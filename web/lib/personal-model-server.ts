import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { NextResponse } from "next/server";
import { protectCredential, recoverCredential } from "./credential-protection-server";
import type { ModelConfig } from "./tutor-provider";

const lifetime = 365 * 86400;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// The browser holds a random secret. Only its site-bound digest and the
// authenticated, encrypted provider key are kept on the server.
export function personalAccess(request: Request, origin: string, local: boolean, account?: string, purpose="personal", create=false) {
  const site = local ? [new URL(origin).hostname, process.env.WHYBOARD_DESKTOP_ID || process.cwd()] : [origin, account ?? "guest"];
  const namespace = digest(JSON.stringify([`whyboard-${purpose}-v1`, ...site]));
  const secure = origin.startsWith("https:");
  const name = (secure ? "__Secure-" : "") + `whyboard_${purpose}_` + namespace.slice(0, 16);
  const raw = request.headers.get("cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith(name + "="))?.slice(name.length + 1);
  const token = raw && /^[\w-]{43}$/.test(raw) ? raw : create ? randomBytes(32).toString("base64url") : undefined;
  return { name, namespace, secure, token, id: token ? digest(namespace + token) : undefined };
}

export type PersonalAccess = ReturnType<typeof personalAccess>;

export function personalCookie(response: NextResponse, access: PersonalAccess, token?: string) {
  response.cookies.set(access.name, token ?? "", {
    httpOnly: true, secure: access.secure, sameSite: "strict", path: "/api", maxAge: token ? lifetime : 0,
  });
}

async function openDatabase() {
  const dir = join(homedir(), ".whyboard");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "personal-models.sqlite"));
  try {
    db.exec(`PRAGMA busy_timeout=3000;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS personal_models (
        id TEXT PRIMARY KEY, config TEXT NOT NULL, encrypted_key TEXT NOT NULL, expires INTEGER NOT NULL
      );`);
    return db;
  } catch (error) { db.close(); throw error; }
}

export async function readPersonal(access: PersonalAccess) {
  if (!access.id || !access.token) return null;
  const db = await openDatabase();
  try {
    const row = db.prepare("SELECT config, encrypted_key FROM personal_models WHERE id=? AND expires>?")
      .get(access.id, Date.now());
    if (!row || typeof row.config !== "string") return null;
    const apiKey = recoverCredential(Buffer.from(access.token, "base64url"), Buffer.from(access.id + row.config), row.encrypted_key);
    return { config: JSON.parse(row.config) as ModelConfig, apiKey };
  } finally { db.close(); }
}

export async function savePersonal(access: PersonalAccess, config: ModelConfig, apiKey: string) {
  const secret = randomBytes(32);
  const token = secret.toString("base64url");
  const id = digest(access.namespace + token);
  const metadata = JSON.stringify(config);
  const encrypted = protectCredential(secret, Buffer.from(id + metadata), apiKey);
  const db = await openDatabase();
  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare("DELETE FROM personal_models WHERE expires<=? OR id=?").run(Date.now(), access.id ?? "");
    db.prepare("INSERT INTO personal_models(id,config,encrypted_key,expires) VALUES (?,?,?,?)")
      .run(id, metadata, encrypted, Date.now() + lifetime * 1000);
    db.exec("COMMIT");
    return token;
  } finally { db.close(); }
}

export async function removePersonal(access: PersonalAccess) {
  if (!access.id) return;
  const db = await openDatabase();
  try { db.prepare("DELETE FROM personal_models WHERE id=?").run(access.id); }
  finally { db.close(); }
}
