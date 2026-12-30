import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { cookies } from "next/headers";
import { applicationOrigin, privateResponse } from "./account-server";
import { allowedModelHost } from "./custom-model-server";
import { personalAccess } from "./personal-model-server";
import { readBoundedBody } from "./bounded-body";
import { isOfficialModel, type ModelCredential } from "./tutor-provider";
import { streamType } from "./whyboard/stream";
import { publicStudySite } from "../whyboard.config";

const deepseekModel = "deepseek-flash";
const gptModel = "gpt-6.2-sol";
const gateway = {provider:"custom",providerName:"Whyboard 官方",baseUrl:"https://xhyapi.com/v1",protocol:"responses"} as const;
const modelHeader = "x-whyboard-model";
const guestCookie = "whyboard_shared_visitor";
const guestPattern = /^[a-zA-Z0-9_-]{43}$/;
export const relayHeader = "x-whyboard-visitor";
const routes = new Set(["/api/whyboard", "/api/exam-paper", "/api/exam-work", "/api/atlas/import", "/api/learning-review"]);
type Catalog = { models:string[]; dailyLimits:Record<string,number> };
type Hosted = Catalog & { kind: "host"; connections:ModelCredential[] };
type Download = { kind: "download"; site: string };
export type SharedSource = Hosted | Download;

function limit(value: string | undefined, fallback: number) {
  return value === undefined ? fallback : /^[1-9]\d{0,6}$/.test(value) ? Number(value) : 0;
}

function validModels(models:unknown):models is string[]{
  return Array.isArray(models) && models.length>0 && models.length<=2 && models.every(isOfficialModel) && new Set(models).size===models.length;
}

// Only GPT uses xhyapi. Keep the existing DeepSeek key on its native endpoint.
function hostedSource():Hosted|null {
  const gpt=process.env.WHYBOARD_XHY_GPT_KEY?.trim();
  const direct=process.env.WHYBOARD_SHARED_DEEPSEEK_KEY?.trim();
  const deepseekLimit = limit(process.env.WHYBOARD_SHARED_PER_USER, 40);
  const gptLimit = limit(process.env.WHYBOARD_XHY_GPT_PER_USER, 20);
  const validKey=(key?:string):key is string=>!!key && /^[!-~]{8,1024}$/.test(key);
  const connections:ModelCredential[]=[];
  if(deepseekLimit && validKey(direct))connections.push({provider:"deepseek",model:deepseekModel,apiKey:direct});
  if(gptLimit && validKey(gpt) && gpt!==direct)connections.push({...gateway,model:gptModel,apiKey:gpt});
  if(!connections.length)return null;
  const models=connections.map(c=>c.model);
  const dailyLimits=Object.fromEntries(models.map(id=>[id,id===deepseekModel ? deepseekLimit : gptLimit]));
  return {kind:"host",connections,models,dailyLimits};
}

export function allowedSharedCredential(credential:ModelCredential){
  const selected=hostedSource()?.connections.find(c=>c.model===credential.model);
  if(!selected || selected.apiKey!==credential.apiKey)return false;
  return selected.provider==="custom" ? credential.provider==="custom" && credential.baseUrl===selected.baseUrl &&
    credential.protocol===selected.protocol : credential.provider===selected.provider;
}

export function sharedSource(request: Request, local: boolean): SharedSource | null {
  if(process.env.WHYBOARD_DISABLE_OFFICIAL==="1")return null;
  const origin = applicationOrigin(request);
  if (!local && !origin.startsWith("https://")) return null;
  const host=hostedSource();
  if(host)return host;
  if(process.env.WHYBOARD_XHY_GPT_KEY || process.env.WHYBOARD_SHARED_DEEPSEEK_KEY)return null;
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

// Only the public model ID is stored here; it grants no access to the upstream API.
export function basicPreference(request:Request, local:boolean, account?:string){
  const access=personalAccess(request,applicationOrigin(request),local,account,"basic");
  const value=request.headers.get("cookie")?.split(";").map(part=>part.trim())
    .find(part=>part.startsWith(access.name+"="))?.slice(access.name.length+1);
  return {...access,model:value ? isOfficialModel(value) ? value : "" : undefined};
}

export function relayedModel(request:Request){
  const value=request.headers.get(modelHeader);
  return value===null ? undefined : isOfficialModel(value) ? value : "";
}

export async function officialCatalog(source:SharedSource,signal:AbortSignal):Promise<Catalog>{
  if(source.kind==="host")return {models:source.models,dailyLimits:source.dailyLimits};
  const response=await fetch(source.site+"/api/tutor/settings/official",{cache:"no-store",redirect:"error",credentials:"omit",
    signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  if(!response.ok)throw new Error();
  const {models,dailyLimits}=JSON.parse((await readBoundedBody(response,32768,8000)).toString("utf8"));
  if(!validModels(models) || !models.every(id=>Number.isSafeInteger(dailyLimits?.[id]) && dailyLimits[id]>0))throw new Error();
  return {models,dailyLimits:Object.fromEntries(models.map(id=>[id,dailyLimits[id]]))};
}

export function basicInfo(source: SharedSource | null) {
  if (!source) return {};
  return { basic: source.kind === "download" ? { site:source.site } : { dailyLimits:source.dailyLimits,models:source.models } };
}

export function sharedSettings(request: Request, scope: string, source: SharedSource | null, model:string) {
  const configured=!!source && !!model && (source.kind==="download" || source.models.includes(model));
  const response = privateResponse({ scope, configured, shared: true, model,
    ...(model===deepseekModel && {provider:"deepseek"}),
    ...basicInfo(source), ...(!source ? {reason:"Whyboard 基础模型暂未开放，请切换接入方式。"} :
      source.kind === "download" ? { sharedSite: source.site } : { sharedDailyLimit: source.dailyLimits[model] }) });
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
export async function relayStudy(request: Request, site: string, owner: string, input: unknown, model:string, send = fetch) {
  const path = new URL(request.url).pathname;
  if (!routes.has(path) || request.headers.has(relayHeader)) return privateResponse({ message: "该操作不支持基础模型。" }, 403);
  const accept = request.headers.get("accept")?.includes(streamType) ? streamType : "application/json";
  try {
    const upstream = await send(site + path, {
      method: "POST", cache: "no-store", redirect: "error", credentials: "omit",
      headers: { Origin: site, Accept: accept, "Content-Type": "application/json", [relayHeader]: digest(site + "|" + owner),[modelHeader]:model },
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
    return privateResponse({ message: "暂时连不上 Whyboard 基础模型，请稍后重试或在设置里切换接入方式。" }, 503);
  }
}

// Reserve each provider request, including retries, against this user's model only.
export async function reserveSharedCall(owner: string, perUser: number, now = Date.now()) {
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
    const result = db.prepare(`INSERT INTO usage(day,visitor,calls) VALUES(?,?,1)
      ON CONFLICT(day,visitor) DO UPDATE SET calls=calls+1 WHERE calls < ?`)
      .run(day, digest(day + "|" + owner), perUser);
    db.exec("COMMIT");
    return result.changes === 1;
  } finally { db.close(); }
}
