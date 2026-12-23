import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import { applicationOrigin, authClient, privateResponse } from "./account-server";
import { BodyReadError, readBoundedJson } from "./bounded-body";
import { credentialKey, credentialLoopback, protectCredential, recoverCredential } from "./credential-protection-server";
import { isModelId, isModelProvider, readTarget, targetIdentity, type ModelConfig, type ModelCredential } from "./tutor-provider";
import { allowedModelHost } from "./custom-model-server";

type Settings = { scope: "local" | "account" | "unavailable"; configured: boolean; reason?: string }
  & Partial<ModelConfig>;
type SettingInput = ModelConfig & {apiKey?:string};
type AccountVault = { scope: "account"; owner: string; key: Buffer; client: ReturnType<typeof databaseClient> };
type LocalVault = { scope: "local"; origin: string; cookieName: string; legacyName: string; token?: string; legacyToken?: string };
type Vault = AccountVault | LocalVault | { scope: "unavailable"; reason: string };
type LocalEntry = { origin: string; expires: number; timer: NodeJS.Timeout; credential: ModelCredential };
type TestBudget = { expires: number; count: number };

const localLifetime = 12 * 60 * 60 * 1000;
const localReason = "密钥仅保存在本机服务内存中，12 小时后或服务重启时清除。";
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const keyPattern = /^[!-~]{8,1024}$/;
const maxInputBytes = 4096;

const cache = globalThis as typeof globalThis & {
  feynmanTutorCredentialMemory?: {
    local: Map<string, LocalEntry>;
    tests: Map<string, TestBudget>;
    activeTests: Set<string>;
  };
};
const memory = cache.feynmanTutorCredentialMemory ??= { local: new Map(), tests: new Map(), activeTests: new Set() };

class SettingsError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function tutorSettingsFailure(error: unknown) {
  return error instanceof SettingsError
    ? privateResponse({ error: error.message }, error.status)
    : privateResponse({ error: "模型配置暂时无法读取或保存，请稍后重试。" }, 503);
}

function trustedOrigin(request: Request, requireOrigin = false) {
  const origin = applicationOrigin(request);
  const incoming = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin" && site !== "none") || (incoming && incoming !== origin) || (requireOrigin && incoming !== origin)) {
    throw new SettingsError(403, "请在当前工作台内操作。");
  }
  return origin;
}

function databaseClient(url: string, serviceRole: string) {
  return createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

async function selectVault(request: Request, requireOrigin = false): Promise<Vault> {
  const origin = trustedOrigin(request, requireOrigin);
  if (credentialLoopback(request, origin, true)) {
    const suffix = createHash("sha256").update(origin).digest("hex").slice(0, 12);
    const cookieName = "feynman_tutor_api_" + suffix;
    const legacyName = "feynman_tutor_" + suffix;
    const cookies = request.headers.get("cookie")?.split(";").map(part => part.trim()) ?? [];
    function tokenFor(name: string) {
      const token = cookies.find(part => part.startsWith(name + "="))?.slice(name.length + 1);
      return token && tokenPattern.test(token) ? token : undefined;
    }
    const legacyToken = tokenFor(legacyName);
    return { scope: "local", origin, cookieName, legacyName, token: tokenFor(cookieName) ?? legacyToken, legacyToken };
  }
  if (new URL(origin).protocol !== "https:") return { scope: "unavailable", reason: "账户模型配置需要通过 HTTPS 访问。" };
  const auth = await authClient();
  if (!auth) return { scope: "unavailable", reason: "当前部署尚未配置账户模型设置。" };
  const { data, error } = await auth.auth.getUser();
  if (error && (!error.status || error.status >= 500) && error.name !== "AuthSessionMissingError") {
    return { scope: "unavailable", reason: "暂时无法验证登录状态，请稍后重试。" };
  }
  if (error || !data.user) return { scope: "unavailable", reason: "登录后可以保存账户模型配置。" };
  const url = process.env.SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const key = credentialKey(process.env.TUTOR_CREDENTIAL_ENCRYPTION_KEY);
  if (!url || !serviceRole || !key) return { scope: "unavailable", reason: "当前部署尚未配置账户密钥保管。" };
  return { scope: "account", owner: data.user.id, key, client: databaseClient(url, serviceRole) };
}

function getLocal(vault: LocalVault) {
  const entry = vault.token && memory.local.get(vault.token);
  return entry && entry.expires > Date.now() && entry.origin === vault.origin ? entry.credential : null;
}

function writeCookie(response: NextResponse, vault: LocalVault, token?: string) {
  const expires = token ? memory.local.get(token)?.expires : undefined;
  const maxAge = expires ? Math.max(0, Math.ceil((expires - Date.now()) / 1000)) : 0;
  const options = { httpOnly: true, sameSite: "strict" as const, secure: new URL(vault.origin).protocol === "https:" };
  response.cookies.set(vault.cookieName, token ?? "", { ...options, path: "/api", maxAge });
  if (vault.legacyToken) response.cookies.set(vault.legacyName, "", { ...options, path: "/api/tutor", maxAge: 0 });
}

function writeLocal(vault: LocalVault, credential: ModelCredential) {
  const previous = vault.token && getLocal(vault) ? vault.token : undefined;
  const token = previous ?? randomBytes(32).toString("base64url");
  if (!previous && memory.local.size >= 256) throw new SettingsError(429, "本机模型配置暂时繁忙，请稍后重试。");
  if (previous) clearTimeout(memory.local.get(previous)?.timer);
  const timer = setTimeout(() => memory.local.delete(token), localLifetime).unref();
  memory.local.set(token, { origin: vault.origin, credential, timer, expires: Date.now() + localLifetime });
  return token;
}

function clearLocal(vault: LocalVault) {
  if (!vault.token || !getLocal(vault)) return;
  clearTimeout(memory.local.get(vault.token)?.timer);
  memory.local.delete(vault.token);
}

function associatedData(vault: AccountVault, config: ModelConfig) {
  return Buffer.from(JSON.stringify(["feynman-tutor-key-v1", vault.owner, targetIdentity(config)]));
}

function protect(vault: AccountVault, credential: ModelCredential) {
  return protectCredential(vault.key, associatedData(vault, credential), credential.apiKey);
}

function publicTarget(config: ModelConfig) {
  return config.provider==="custom" ?
    {providerName:config.providerName,baseUrl:config.baseUrl,protocol:config.protocol} : undefined;
}

function parseConfig(provider:unknown,model:unknown,fields:unknown,local:boolean,listOnly=false):ModelConfig {
  if (!isModelProvider(provider) || (!isModelId(model) && !(listOnly && model===""))) throw new SettingsError(400,"请检查供应商和模型 ID。");
  if (provider!=="custom") return {provider,model};
  const target=fields && typeof fields==="object" ? readTarget(fields,local) : undefined;
  if (!target || !allowedModelHost(new URL(target.baseUrl).hostname,local)) {
    throw new SettingsError(400,local ? "请检查供应商、接口格式和 API 地址。仅本机回环地址可用 HTTP。" : "请填写有效的供应商和公网 HTTPS 接口地址。");
  }
  return {provider,model,...target};
}

function recover(vault: AccountVault, row: unknown): ModelCredential | null {
  if (!row) return null;
  const { provider, model, target, encrypted_key: encrypted } = row as Record<string,unknown>;
  try {
    const config=parseConfig(provider,model,target,false);
    const apiKey = recoverCredential(vault.key, associatedData(vault, config), encrypted);
    if (!keyPattern.test(apiKey)) throw new Error();
    return { ...config, apiKey };
  } catch {
    throw new SettingsError(409, "已保存的密钥无法读取，请重新填写并保存。");
  }
}

async function readCredential(vault: Vault) {
  if (vault.scope === "unavailable") return null;
  if (vault.scope === "local") return getLocal(vault);
  const { data, error } = await vault.client.rpc("read_tutor_credentials", { p_owner: vault.owner });
  if (error) throw new SettingsError(503, "暂时无法读取账户模型配置。");
  return recover(vault, data);
}

export async function loadTutorCredentialSession(request: Request): Promise<{ owner: string; credential: ModelCredential } | null> {
  const vault = await selectVault(request);
  if (vault.scope === "unavailable") return null;
  const credential = await readCredential(vault);
  if (!credential) return null;
  const owner = vault.scope === "account" ? "account:" + vault.owner :
    "local:" + createHash("sha256").update(vault.token ?? "").digest("hex");
  return { owner, credential };
}

function settings(vault: Vault, credential?: ModelCredential | null, reason?: string): Settings {
  return {
    scope: vault.scope, configured: !!credential,
    ...credential ? { provider: credential.provider, model: credential.model, ...publicTarget(credential) } : {},
    reason: reason ?? (vault.scope === "unavailable" ? vault.reason : vault.scope === "local" ? localReason : undefined),
  };
}

export async function getTutorSettings(request: Request) {
  const vault = await selectVault(request);
  try {
    const credential = await readCredential(vault);
    const response = privateResponse(settings(vault, credential));
    if (vault.scope === "local" && vault.legacyToken) writeCookie(response, vault, credential ? vault.token : undefined);
    return response;
  } catch (error) {
    if (error instanceof SettingsError && error.status === 409) return privateResponse(settings(vault, null, error.message));
    throw error;
  }
}

async function readInput(request: Request, optional: boolean, local:boolean, listOnly=false): Promise<SettingInput | undefined> {
  if (!request.body) {
    if (optional) return;
    throw new SettingsError(400, "请填写服务商和模型。");
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new SettingsError(415, "请提交 JSON 格式的模型设置。");
  }
  let value: Record<string, unknown> | null;
  try {
    value = (await readBoundedJson(request, maxInputBytes)).value as typeof value;
  } catch (error) {
    if (error instanceof BodyReadError) throw new SettingsError(error.status, error.status === 413 ? "模型设置内容过长。" : error.message);
    throw new SettingsError(400, "模型配置格式无效。");
  }
  if (optional && value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length) return;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).some(key => !["provider","model","apiKey"].includes(key) &&
      (value.provider!=="custom" || !["providerName","baseUrl","protocol"].includes(key))) ||
    (value.apiKey !== undefined && (typeof value.apiKey !== "string" || !keyPattern.test(value.apiKey)))) {
    throw new SettingsError(400, "请检查服务商、模型名和 API 密钥格式。");
  }
  return { ...parseConfig(value.provider,listOnly ? "" : value.model,value,local,listOnly), apiKey: value.apiKey };
}

function available(vault: Vault): asserts vault is AccountVault | LocalVault {
  if (vault.scope === "unavailable") throw new SettingsError(403, vault.reason);
}

function completeCredential(input: SettingInput, previous: ModelCredential | null) {
  const apiKey = input.apiKey ?? (previous && targetIdentity(previous)===targetIdentity(input) ? previous.apiKey : undefined);
  if (!apiKey) throw new SettingsError(400, "请为该供应商和 API 地址填写密钥。");
  return { ...input, apiKey };
}

export async function saveTutorSettings(request: Request) {
  const vault = await selectVault(request, true);
  available(vault);
  const input = await readInput(request, false, vault.scope==="local");
  if (!input) throw new SettingsError(400, "请填写服务商和模型。");
  if (vault.scope === "local") {
    const credential = completeCredential(input, getLocal(vault));
    const token = writeLocal(vault, credential);
    const response = privateResponse(settings(vault, credential));
    writeCookie(response, vault, token);
    return response;
  }
  const encrypted = input.apiKey ? protect(vault, { ...input, apiKey: input.apiKey }) : null;
  const { data, error } = await vault.client.rpc("write_tutor_credentials", {
    p_owner: vault.owner, p_provider: input.provider, p_model: input.model, p_encrypted_key: encrypted,
    ...(input.provider==="custom" && {p_target:publicTarget(input)}),
  });
  if (error) throw new SettingsError(503, "暂时无法保存账户模型配置。");
  const credential = recover(vault, data);
  if (!credential) throw new SettingsError(400, "请填写该服务商的 API 密钥。");
  return privateResponse(settings(vault, credential));
}

export async function deleteTutorSettings(request: Request) {
  const vault = await selectVault(request, true);
  available(vault);
  if (vault.scope === "local") {
    clearLocal(vault);
    const response = privateResponse(settings(vault));
    writeCookie(response, vault);
    return response;
  }
  const { error } = await vault.client.rpc("delete_tutor_credentials", { p_owner: vault.owner });
  if (error) throw new SettingsError(503, "暂时无法删除账户模型配置。");
  return privateResponse(settings(vault));
}

export async function testTutorSettings(request: Request, run: (credential: ModelCredential) => Promise<void | string[]>, listOnly=false) {
  const vault = await selectVault(request, true);
  available(vault);
  const input = await readInput(request, true, vault.scope==="local",listOnly);
  const identity = vault.scope === "account" ? "account:" + vault.owner :
    "local:" + (vault.token && getLocal(vault) ? vault.token : vault.origin);
  const now = Date.now();
  for (const [id, budget] of memory.tests) if (budget.expires <= now) memory.tests.delete(id);
  const budget = memory.tests.get(identity);
  if (memory.activeTests.has(identity) || memory.activeTests.size >= 8 || (budget?.count ?? 0) >= 8 ||
    (!budget && memory.tests.size >= 256)) {
    throw new SettingsError(429, "连接测试次数过多，请稍后重试。");
  }
  memory.tests.set(identity, { count: (budget?.count ?? 0) + 1, expires: budget?.expires ?? now + 60_000 });
  memory.activeTests.add(identity);
  try {
    const saved = input?.apiKey ? null : await readCredential(vault);
    const credential = input ? completeCredential(input, saved) : saved;
    if (!credential) throw new SettingsError(400, "请填写模型配置后再测试。");
    const models=await run(credential);
    return privateResponse(models ? {models} : {ok:true});
  } finally {
    memory.activeTests.delete(identity);
  }
}

