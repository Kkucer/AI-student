import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { applicationOrigin, authClient, privateResponse } from "./account-server";
import { planAccess, PlanError, selectedPlan, signInAgain, withPlan } from "./chatgpt-server";
import { ModelProviderError } from "./tutor-provider-server";
import { BodyReadError, readBoundedJson } from "./bounded-body";
import { credentialKey, credentialLoopback, protectCredential, recoverCredential } from "./credential-protection-server";
import { isModelId, isModelProvider, readTarget, targetIdentity, type ModelConfig, type ModelCredential } from "./tutor-provider";
import { allowedModelHost } from "./custom-model-server";
import { readLocalDefault, removeLocalDefault, saveLocalDefault } from "./local-model-default-server";
import { personalAccess, personalCookie, readPersonal, removePersonal, savePersonal, type PersonalAccess } from "./personal-model-server";
import { basicInfo, basicPreference, officialCatalog, relayHeader, relayedModel, relayStudy, sharedOwner, sharedSettings, sharedSource } from "./shared-model-server";

type Settings = { scope: Vault["scope"]; configured: boolean; localDefault?: boolean; temporary?: boolean; reason?: string }
  & Partial<ModelConfig>;
type SettingInput = ModelConfig & {apiKey?:string};
type AccountVault = { scope: "account"; owner: string; key: Buffer; client: ReturnType<typeof databaseClient> };
type LocalVault = { scope: "local"; origin: string; personal: PersonalAccess; plan:PersonalAccess; cookieName: string; legacyName: string; token?: string; legacyToken?: string };
type BrowserVault = { scope: "browser"; personal: PersonalAccess; owner?: string; origin: string };
type AvailableVault = AccountVault | LocalVault | BrowserVault;
type Vault = AvailableVault | { scope: "unavailable"; reason: string; owner?: string };
type Saved = { credential: ModelCredential; storage: "account" | "browser" | "temporary" | "device" };
type LocalEntry = { origin: string; expires: number; timer: NodeJS.Timeout; credential: ModelCredential };
type TestBudget = { expires: number; count: number };

const localLifetime = 12 * 60 * 60 * 1000;
const personalReason = "密钥加密保存，仅此浏览器使用。清除站点 Cookie 后需要重新填写。";
const defaultReason = "默认密钥以明文保存在本机用户目录，重启后自动使用。本机其他浏览器也能使用此连接。";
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
    return { scope: "local", origin, personal: personalAccess(request, origin, true), plan:planAccess(request,origin), cookieName, legacyName, token: tokenFor(cookieName) ?? legacyToken, legacyToken };
  }
  if (new URL(origin).protocol !== "https:") return { scope: "unavailable", reason: "账户模型配置需要通过 HTTPS 访问。" };
  const browser = (owner?: string): BrowserVault => ({
    scope: "browser", origin, owner, personal: personalAccess(request, origin, false, owner),
  });
  const auth = await authClient();
  if (!auth) return browser();
  const { data, error } = await auth.auth.getUser();
  if (error && (!error.status || error.status >= 500) && error.name !== "AuthSessionMissingError") {
    return { scope: "unavailable", reason: "暂时无法验证登录状态，请稍后重试。" };
  }
  if (error || !data.user) return browser();
  const url = process.env.SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const key = credentialKey(process.env.TUTOR_CREDENTIAL_ENCRYPTION_KEY);
  if (!url || !serviceRole || !key) return browser(data.user.id);
  return { scope: "account", owner: data.user.id, key, client: databaseClient(url, serviceRole) };
}

function getLocal(vault: LocalVault) {
  const entry = vault.token && memory.local.get(vault.token);
  return entry && entry.expires > Date.now() && entry.origin === vault.origin ? entry.credential : null;
}

function cookieOptions(vault: LocalVault, token?: string) {
  const expires = token ? memory.local.get(token)?.expires ?? Date.now() + localLifetime : 0;
  const maxAge = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
  return { httpOnly: true, sameSite: "strict" as const, secure: new URL(vault.origin).protocol === "https:", path: "/api", maxAge };
}

function writeCookie(response: NextResponse, vault: LocalVault, token?: string) {
  const options = cookieOptions(vault, token);
  response.cookies.set(vault.cookieName, token ?? "", options);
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

async function defaultCredential(): Promise<ModelCredential | null> {
  try {
    const stored = await readLocalDefault();
    if (stored === null) return null;
    const { provider, model, apiKey } = stored as Record<string, unknown>;
    if (typeof apiKey !== "string" || !keyPattern.test(apiKey)) throw new Error();
    return { ...parseConfig(provider, model, stored, true), apiKey };
  } catch {
    throw new SettingsError(409, "无法读取本机默认连接，请重新填写密钥并保存为本机默认。");
  }
}

async function readSaved(vault: Vault): Promise<Saved | null> {
  if (vault.scope === "unavailable") return null;
  if (vault.scope !== "account") {
    const temporary = vault.scope === "local" && getLocal(vault);
    if (temporary) return { credential: temporary, storage: "temporary" };
    const personal = await readPersonal(vault.personal);
    if (personal) {
      const { config, apiKey } = personal;
      const target = parseConfig(config.provider, config.model, config, vault.scope === "local");
      return { credential: { ...target, apiKey }, storage: "browser" };
    }
    const device = vault.scope === "local" && await defaultCredential();
    return device ? { credential: device, storage: "device" } : null;
  }
  const { data, error } = await vault.client.rpc("read_tutor_credentials", { p_owner: vault.owner });
  if (error) throw new SettingsError(503, "暂时无法读取账户模型配置。");
  const credential = recover(vault, data);
  return credential ? { credential, storage: "account" } : null;
}

async function readCredential(vault: Vault) {
  return (await readSaved(vault))?.credential ?? null;
}

export async function loadTutorCredentialSession(request: Request) {
  const vault=await selectVault(request);
  if (basicModel(request,vault)!==undefined) throw new SettingsError(409,"此功能需要个人模型连接。");
  return personalSession(vault);
}

function basicModel(request:Request,vault:Vault){
  return basicPreference(request,vault.scope==="local",vault.scope==="local" ? undefined : vault.owner).model;
}

async function personalSession(vault: Vault): Promise<{ owner: string; credential: ModelCredential } | null> {
  if (vault.scope === "unavailable") return null;
  if(vault.scope==="local" && vault.plan.id){
    try {
      const plan=await selectedPlan(vault.plan,true);
      if(plan){
        if(!plan.model || !plan.apiKey)throw new PlanError(signInAgain,401);
        return {owner:`chatgpt:${vault.plan.id}:${plan.chatgpt}`,credential:{provider:"openai",model:plan.model,apiKey:plan.apiKey,chatgpt:plan.chatgpt}};
      }
    }catch(error){
      const failure=new ModelProviderError("openai",error instanceof PlanError && error.status<500 ? "authentication" : "unavailable");
      failure.message=error instanceof PlanError ? error.message : "暂时无法读取或续期 ChatGPT 授权，请稍后重试。";
      throw failure;
    }
  }
  const saved = await readSaved(vault);
  if (!saved) return null;
  const {credential} = saved;
  if (vault.scope === "account") return { owner: "account:" + vault.owner, credential };
  if (saved.storage === "browser" && vault.personal.id) {
    return { owner: vault.scope === "browser" && vault.owner ? "account:" + vault.owner : "browser:" + vault.personal.id, credential };
  }
  if (vault.scope !== "local") return null;
  // A direct API call can precede the settings GET. Never share learning state
  // between browsers just because they use the same default model.
  const token = vault.token ?? randomBytes(32).toString("base64url");
  if (!vault.token) (await cookies()).set(vault.cookieName, token, cookieOptions(vault, token));
  const owner = "local:" + createHash("sha256").update(vault.origin + "|" + token).digest("hex");
  return { owner, credential };
}

// Only the five validated study routes may use the sponsored model. Never
// expose it to settings writes, custom endpoint tests or model enumeration.
export async function loadStudySession(request: Request, input: unknown) {
  const relay=request.headers.has(relayHeader);
  if(process.env.WHYBOARD_RELAY_ONLY==="1" && !relay)return privateResponse({message:"请通过 Whyboard 客户端使用官方模型。"},403);
  const vault = await selectVault(request, true);
  const model=relay ? relayedModel(request) : basicModel(request,vault);
  if (model===undefined) return relay ? null : personalSession(vault);
  const source = sharedSource(request, vault.scope === "local");
  if (!source) return privateResponse({message:"Whyboard 基础模型暂未开放，请在设置里切换接入方式。"},503);
  if(!model || (source.kind==="host" && !source.models.includes(model)))return privateResponse({message:"此官方模型已不可用，请到设置中重新选择。"},409);
  const owner = await sharedOwner(request, vault.scope === "local" ? undefined : vault.owner);
  if (!owner) return null;
  if (source.kind === "download") return relayStudy(request, source.site, owner, input,model);
  const selectedConnection=source.connections.find(c=>c.model===model);
  if(!selectedConnection)return null;
  // Existing counters belong to DeepSeek. Scope new models separately without resetting today's usage.
  const quotaOwner=selectedConnection.provider==="deepseek" ? owner : model+":"+owner;
  const credential: ModelCredential = { ...selectedConnection,
    sharedQuota: { owner:quotaOwner, perUser:source.dailyLimits[model] } };
  return { owner:"basic:"+owner, credential };
}

function settings(request:Request, vault: Vault, credential?: ModelCredential | null, storage?: Saved["storage"], reason?: string): Settings {
  return {
    ...basicInfo(sharedSource(request,vault.scope==="local")),
    scope: vault.scope, configured: !!credential,
    ...(storage === "device" && { localDefault: true }),
    ...(storage === "temporary" && { temporary: true }),
    ...credential ? { provider: credential.provider, model: credential.model, ...publicTarget(credential) } : {},
    reason: reason ?? (vault.scope === "unavailable" ? vault.reason : vault.scope === "account" ? undefined :
      storage === "device" ? defaultReason : personalReason),
  };
}

export async function getTutorSettings(request: Request) {
  const vault = await selectVault(request);
  const source=sharedSource(request,vault.scope==="local");
  const selected=basicModel(request,vault);
  if(selected!==undefined)return sharedSettings(request,vault.scope,source,selected);
  try {
    if(vault.scope==="local"){
      const plan=await selectedPlan(vault.plan);
      if(plan)return privateResponse({...basicInfo(source),scope:"local",provider:"openai",chatgpt:plan.chatgpt,model:plan.model,configured:plan.configured,
        reason:plan.configured ? "正在使用 ChatGPT 订阅" : signInAgain});
    }
    const saved = await readSaved(vault);
    const response = privateResponse(settings(request,vault, saved?.credential, saved?.storage));
    if (vault.scope === "local" && (vault.legacyToken || (saved?.storage === "device" && !vault.token))) {
      writeCookie(response, vault, saved ? vault.token ?? randomBytes(32).toString("base64url") : undefined);
    }
    return response;
  } catch (error) {
    if (error instanceof SettingsError && error.status === 409) return privateResponse(settings(request,vault, null, undefined, error.message));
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

function available(vault: Vault): asserts vault is AvailableVault {
  if (vault.scope === "unavailable") throw new SettingsError(403, vault.reason);
}

export async function getOfficialCatalog(request:Request){
  const origin=trustedOrigin(request);
  const source=sharedSource(request,credentialLoopback(request,origin,true));
  if(!source)throw new SettingsError(409,"Whyboard 官方线路暂未开放。");
  try {return await officialCatalog(source,request.signal);}
  catch {throw new SettingsError(503,"暂时无法获取官方模型列表，请稍后重试。");}
}

export async function switchTutorSource(request: Request){
  const vault=await selectVault(request,true);
  available(vault);
  if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")throw new SettingsError(415,"请提交 JSON 格式的接入方式。");
  const input=await readBoundedJson(request,1024).catch(()=>null);
  const value=input?.value;
  if(!value || typeof value!=="object" || !("source" in value) || Object.keys(value).length!==(value.source==="basic" ? 2 : 1) ||
    (value.source!=="basic" && value.source!=="api"))throw new SettingsError(400,"请选择有效的接入方式。");
  const local=vault.scope==="local";
  const basic=value.source==="basic";
  const model="model" in value && isModelId(value.model) ? value.model : undefined;
  if(basic && (!model || !(await getOfficialCatalog(request)).models.includes(model)))throw new SettingsError(409,"请选择当前开放的官方模型，原连接已保留。");
  const preference=basicPreference(request,local,local ? undefined : vault.owner);
  if(!basic && local && vault.plan.id)await withPlan(vault.plan,state=>{delete state.active;});
  const response=privateResponse({ok:true});
  personalCookie(response,preference,basic ? model : undefined);
  return response;
}

async function requireApiMode(request:Request,vault:AvailableVault){
  if(basicModel(request,vault)!==undefined)throw new SettingsError(409,"当前已选择基础模型。请先在设置里切回原连接。");
  if(vault.scope==="local" && await selectedPlan(vault.plan))throw new SettingsError(409,"当前已选择 ChatGPT 订阅。请先在设置里切回原连接。");
}

function wantsLocalDefault(request: Request, vault: AvailableVault) {
  if (new URL(request.url).searchParams.get("default") !== "1") return false;
  if (vault.scope !== "local") throw new SettingsError(403, "请在本机工作台设置默认连接。");
  return true;
}

function completeCredential(input: SettingInput, previous: ModelCredential | null) {
  const apiKey = input.apiKey ?? (previous && targetIdentity(previous)===targetIdentity(input) ? previous.apiKey : undefined);
  if (!apiKey) throw new SettingsError(400, "请为该供应商和 API 地址填写密钥。");
  return { ...input, apiKey };
}

export async function saveTutorSettings(request: Request) {
  const vault = await selectVault(request, true);
  available(vault);
  await requireApiMode(request,vault);
  const device = wantsLocalDefault(request, vault);
  const input = await readInput(request, false, vault.scope==="local");
  if (!input) throw new SettingsError(400, "请填写服务商和模型。");
  if (vault.scope !== "account") {
    const previous = !input.apiKey || (device && vault.personal.id) ? await readSaved(vault) : null;
    if (device && previous?.storage === "browser") {
      throw new SettingsError(409, "请先移除个人连接，再单独设置本机默认。");
    }
    // A machine-wide credential must not survive its deletion as a private copy.
    const reuse = previous && (previous.storage !== "device" || device);
    const credential = completeCredential(input, reuse ? previous.credential : null);
    if (vault.scope === "local" && device) {
      await saveLocalDefault(credential);
      clearLocal(vault);
      const response = privateResponse(settings(request,vault, credential, "device"));
      writeCookie(response, vault, vault.token ?? randomBytes(32).toString("base64url"));
      return response;
    }
    if (vault.scope === "local" && new URL(request.url).searchParams.get("temporary") === "1") {
      const response = privateResponse(settings(request,vault, credential, "temporary"));
      writeCookie(response, vault, writeLocal(vault, credential));
      return response;
    }
    const { apiKey, ...config } = credential;
    const token = await savePersonal(vault.personal, config, apiKey);
    const response = privateResponse(settings(request,vault, credential, "browser"));
    personalCookie(response, vault.personal, token);
    if (vault.scope === "local" && vault.token) {
      clearLocal(vault);
      writeCookie(response, vault);
    }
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
  return privateResponse(settings(request,vault, credential));
}

export async function deleteTutorSettings(request: Request) {
  const vault = await selectVault(request, true);
  available(vault);
  await requireApiMode(request,vault);
  const device = wantsLocalDefault(request, vault);
  if (vault.scope !== "account") {
    const temporary = vault.scope === "local" && !!getLocal(vault);
    if (device) await removeLocalDefault();
    else if (temporary) clearLocal(vault);
    else await removePersonal(vault.personal);
    const fallback = await readSaved(vault);
    const response = privateResponse(settings(request,vault, fallback?.credential, fallback?.storage));
    if (!device && !temporary) personalCookie(response, vault.personal);
    if (vault.scope === "local" && (device || temporary)) {
      writeCookie(response, vault, fallback?.storage === "device" ? randomBytes(32).toString("base64url") : undefined);
    }
    return response;
  }
  const { error } = await vault.client.rpc("delete_tutor_credentials", { p_owner: vault.owner });
  if (error) throw new SettingsError(503, "暂时无法删除账户模型配置。");
  return privateResponse(settings(request,vault));
}

export async function testTutorSettings(request: Request, run: (credential: ModelCredential) => Promise<void | string[]>, listOnly=false) {
  const vault = await selectVault(request, true);
  available(vault);
  await requireApiMode(request,vault);
  const input = await readInput(request, true, vault.scope==="local",listOnly);
  const identity = vault.scope === "account" ? "account:" + vault.owner :
    "browser:" + (vault.personal.id ?? (vault.scope === "local" && vault.token && getLocal(vault) ? vault.token : vault.origin));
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

