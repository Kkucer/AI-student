import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { cookies } from "next/headers";
import { applicationOrigin, privateResponse } from "./account-server";
import { allowedModelHost } from "./custom-model-server";
import { streamType } from "./whyboard/stream";
import { publicStudySite } from "../whyboard.config";

export const sharedModel = { provider: "deepseek", model: "deepseek-flash" } as const;
const guestCookie = "whyboard_shared_visitor";
const guestPattern = /^[a-zA-Z0-9_-]{43}$/;
export const relayHeader = "x-whyboard-visitor";
const routes = new Set(["/api/whyboard", "/api/exam-paper", "/api/exam-work", "/api/atlas/import", "/api/learning-review"]);
type Hosted = { kind: "host"; apiKey: string; perUser: number; total: number };
type Download = { kind: "download"; site: string };
export type SharedSource = Hosted | Download;

function limit(value: string | undefined, fallback: number) {
  return value === undefined ? fallback : /^[1-9]\d{0,6}$/.test(value) ? Number(value) : 0;
}

// A dedicated server secret is the only opt-in. Never reuse a personal key.
export function sharedSource(request: Request, local: boolean): SharedSource | null {
  const apiKey = process.env.WHYBOARD_SHARED_DEEPSEEK_KEY?.trim();
  const origin = applicationOrigin(request);
  if (apiKey) {
    if (!local && !origin.startsWith("https://")) return null;
    const perUser = limit(process.env.WHYBOARD_SHARED_PER_USER, 20);
    const total = limit(process.env.WHYBOARD_SHARED_DAILY, 200);
    if (!perUser || !total || !/^[!-~]{8,1024}$/.test(apiKey)) return null;
    return { kind: "host", apiKey, perUser: Math.min(perUser, total), total };
  }
  if (!local || request.headers.has(relayHeader)) return null;
  const site = (process.env.WHYBOARD_SHARED_SITE ?? publicStudySite).trim();
  if (!site) return null;
  try {
    const url = new URL(site);
    if (url.protocol !== "https:" || url.origin === origin || url.pathname !== "/" ||
        url.username || url.password || url.search || url.hash || !allowedModelHost(url.hostname, false)) return null;
    return { kind: "download", site: url.origin };
  } catch { return null; }
}

function visitor(request: Request) {
  const token = request.headers.get("cookie")?.split(";").map(c => c.trim())
    .find(c => c.startsWith(guestCookie + "="))?.slice(guestCookie.length + 1);
  return token && guestPattern.test(token) ? token : undefined;
}

function guestOptions(request: Request) {
  return { httpOnly: true, sameSite: "strict" as const, path: "/api",
    secure: applicationOrigin(request).startsWith("https://"), maxAge: 90 * 86400 };
}

export function sharedSettings(request: Request, scope: string, source: SharedSource) {
  const response = privateResponse({ scope, configured: true, shared: true, ...sharedModel,
    ...(source.kind === "download" ? { sharedSite: source.site } : { sharedDailyLimit: source.perUser }) });
  if (!visitor(request)) response.cookies.set(guestCookie, randomBytes(32).toString("base64url"), guestOptions(request));
  return response;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

export async function sharedOwner(request: Request, account?: string) {
  const relay = request.headers.get(relayHeader);
  if (relay !== null) return guestPattern.test(relay) ? "download:" + digest(relay) : null;
  if (account) return "account:" + account;
  const existing = visitor(request);
  const token = existing ?? randomBytes(32).toString("base64url");
  if (!existing) (await cookies()).set(guestCookie, token, guestOptions(request));
  return "visitor:" + digest(token);
}

// Only forward validated study actions. No local cookies, key, arbitrary URL or model endpoint.
export async function relayStudy(request: Request, site: string, owner: string, input: unknown, send = fetch) {
  const path = new URL(request.url).pathname;
  if (!routes.has(path) || request.headers.has(relayHeader)) return privateResponse({ message: "该操作不支持公共模型。" }, 403);
  const accept = request.headers.get("accept")?.includes(streamType) ? streamType : "application/json";
  try {
    const upstream = await send(site + path, {
      method: "POST", cache: "no-store", redirect: "error", credentials: "omit",
      headers: { Origin: site, Accept: accept, "Content-Type": "application/json", [relayHeader]: digest(site + "|" + owner) },
      body: JSON.stringify(input), signal: AbortSignal.any([request.signal, AbortSignal.timeout(150_000)]),
    });
    const type = upstream.headers.get("content-type")?.split(";")[0].trim();
    if (type !== "application/json" && type !== streamType) {
      await upstream.body?.cancel();
      throw new Error();
    }
    return new Response(upstream.body, { status: upstream.status, headers: {
      "Content-Type": type + "; charset=utf-8", "Cache-Control": "private, no-store, no-transform",
      "X-Content-Type-Options": "nosniff", "X-Accel-Buffering": "no",
    } });
  } catch {
    return privateResponse({ message: "暂时连不上公共模型站点，请稍后重试或在设置里使用自己的连接。" }, 503);
  }
}

// Reserve before each provider request, including retries. One write transaction
// enforces both limits across workers sharing the same persistent filesystem.
export async function reserveSharedCall(owner: string, perUser: number, total: number, now = Date.now()) {
  const dir = join(homedir(), ".whyboard");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "shared-usage.sqlite"));
  const day = Math.floor((now + 8 * 3600_000) / 86400_000);
  try {
    db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS usage (day INTEGER, visitor TEXT, calls INTEGER NOT NULL, PRIMARY KEY(day,visitor));
      BEGIN IMMEDIATE;`);
    db.prepare("DELETE FROM usage WHERE day < ?").run(day - 1);
    const result = db.prepare(`INSERT INTO usage(day,visitor,calls)
      SELECT ?,?,1 WHERE (SELECT COALESCE(SUM(calls),0) FROM usage WHERE day=?) < ?
      ON CONFLICT(day,visitor) DO UPDATE SET calls=calls+1 WHERE calls < ?`)
      .run(day, digest(day + "|" + owner), day, total, perUser);
    db.exec("COMMIT");
    return result.changes === 1;
  } finally { db.close(); }
}
