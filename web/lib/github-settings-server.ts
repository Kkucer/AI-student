import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import { applicationOrigin, authClient, isSameOrigin, privateResponse } from "./account-server";
import { credentialKey, credentialLoopback, protectCredential, recoverCredential } from "./credential-protection-server";
import { githubToken, readGitHubProfile, type GitHubSettings } from "./github";
import { GitHubError, readLimitedBytes, verifyGitHubProfile, type GitHubConnection } from "./github-server";

type LocalScope = { scope: "local"; origin: string; cookie: string; session?: string };
type HostedScope = { scope: "account"; owner: string; key: Buffer; client: ReturnType<typeof vaultClient> };
type Scope = LocalScope | HostedScope | { scope: "unavailable"; reason: string };
type LocalEntry = { origin: string; connection: GitHubConnection; until: number; timer: NodeJS.Timeout };

const lifetime = 12 * 60 * 60 * 1000;
const cache = globalThis as typeof globalThis & { feynmanGitHubConnections?: Map<string, LocalEntry> };
const locals = cache.feynmanGitHubConnections ??= new Map();
const localReason = "GitHub 令牌仅保存在本机开发服务的内存中，12 小时后或重启服务时清除。";

export function githubFailure(error: unknown) {
  return error instanceof GitHubError ? privateResponse({ error: error.message, code: error.code, remote: error.remote }, error.status)
    : privateResponse({ error: "暂时无法处理 GitHub 连接，请稍后重试。", code: "unavailable" }, 503);
}

export async function readGitHubBody(request: Request, maxBytes = 4096) {
  const bytes = await readLimitedBytes(request, maxBytes);
  try {
    return JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    throw new GitHubError(400, "invalid-request", "请求格式无效。");
  }
}

function vaultClient(url: string, role: string) {
  return createClient(url, role, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

async function selectScope(request: Request, mutate = false): Promise<Scope> {
  const origin = applicationOrigin(request);
  const incoming = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin" && site !== "none") || (incoming && incoming !== origin) || (mutate && !isSameOrigin(request))) {
    throw new GitHubError(403, "wrong-origin", "请在当前工作台内操作。");
  }
  if (credentialLoopback(request, origin)) {
    const cookie = "feynman_github_" + createHash("sha256").update(origin).digest("hex").slice(0, 12);
    const session = request.headers.get("cookie")?.split(";").map(part => part.trim())
      .find(part => part.startsWith(cookie + "="))?.slice(cookie.length + 1);
    return { scope: "local", origin, cookie, session: session && /^[A-Za-z0-9_-]{43}$/.test(session) ? session : undefined };
  }
  const unavailable = (reason: string): Scope => ({ scope: "unavailable", reason });
  if (new URL(origin).protocol !== "https:") return unavailable("账户 GitHub 连接需要通过 HTTPS 访问。");
  const auth = await authClient();
  if (!auth) return unavailable("当前部署尚未配置账户 GitHub 连接。");
  const { data, error } = await auth.auth.getUser();
  if (error && (!error.status || error.status >= 500) && error.name !== "AuthSessionMissingError") return unavailable("暂时无法验证登录状态，请稍后重试。");
  if (error || !data.user) return unavailable("登录后可以保存账户 GitHub 连接。");
  const url = process.env.SUPABASE_URL;
  const role = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const key = credentialKey(process.env.GITHUB_CREDENTIAL_ENCRYPTION_KEY);
  if (!url || !role || !key) return unavailable("当前部署尚未配置 GitHub 令牌保管。");
  return { scope: "account", owner: data.user.id, key, client: vaultClient(url, role) };
}

function localConnection(scope: LocalScope) {
  const entry = scope.session && locals.get(scope.session);
  return entry && entry.origin === scope.origin && entry.until > Date.now() ? entry.connection : null;
}

function removeLocal(scope: LocalScope) {
  if (!scope.session || !localConnection(scope)) return;
  clearTimeout(locals.get(scope.session)?.timer);
  locals.delete(scope.session);
}

function setCookie(response: NextResponse, scope: LocalScope, session?: string) {
  response.cookies.set(scope.cookie, session ?? "", {
    path: "/api/github", httpOnly: true, sameSite: "strict", secure: new URL(scope.origin).protocol === "https:", maxAge: session ? lifetime / 1000 : 0,
  });
}

function associatedData(owner: string, repositoryId: number) {
  return Buffer.from(JSON.stringify(["feynman-github-token-v1", owner, repositoryId]));
}

async function readConnection(scope: Scope): Promise<GitHubConnection | null> {
  if (scope.scope === "unavailable") return null;
  if (scope.scope === "local") return localConnection(scope);
  const { data, error } = await scope.client.rpc("read_github_credentials", { p_owner: scope.owner });
  if (error) throw new GitHubError(503, "vault-unavailable", "暂时无法读取账户的 GitHub 连接。");
  if (!data) return null;
  try {
    const { profile: raw, repository_id, encrypted_token } = data as { profile?: unknown; repository_id?: number; encrypted_token?: unknown };
    const profile = readGitHubProfile(raw);
    if (!profile || !repository_id || !Number.isSafeInteger(repository_id) || repository_id < 1) throw new Error();
    const token = recoverCredential(scope.key, associatedData(scope.owner, repository_id), encrypted_token);
    if (!githubToken.test(token)) throw new Error();
    return { profile, repositoryId: repository_id, token };
  } catch {
    throw new GitHubError(409, "vault-invalid", "已保存的 GitHub 令牌无法读取，请重新填写并保存。");
  }
}

export async function loadGitHubConnection(request: Request, mutate = false) {
  const scope = await selectScope(request, mutate);
  const connection = await readConnection(scope);
  if (!connection) throw new GitHubError(404, "not-configured", "请先在设置中连接 GitHub 仓库。");
  return connection;
}

function settings(scope: Scope, connection?: GitHubConnection | null, reason?: string) {
  const result: GitHubSettings = {
    scope: scope.scope, configured: !!connection, profile: connection?.profile,
    reason: reason ?? (scope.scope === "unavailable" ? scope.reason : scope.scope === "local" ? localReason : undefined),
  };
  return privateResponse(result);
}

export async function getGitHubSettings(request: Request) {
  const scope = await selectScope(request);
  try {
    return settings(scope, await readConnection(scope));
  } catch (error) {
    if (error instanceof GitHubError && error.code === "vault-invalid") return settings(scope, null, error.message);
    throw error;
  }
}

export async function configureGitHub(request: Request, testOnly: boolean, fetcher: typeof fetch = fetch) {
  const scope = await selectScope(request, true);
  if (scope.scope === "unavailable") throw new GitHubError(403, "scope-unavailable", scope.reason);
  const input = await readGitHubBody(request);
  const profile = readGitHubProfile(input);
  if (!profile) throw new GitHubError(400, "invalid-profile", "请检查仓库、分支和目录格式。");
  const supplied = (input as { token?: unknown }).token;
  if (supplied !== undefined && typeof supplied !== "string") throw new GitHubError(400, "invalid-token", "请填写 GitHub 细粒度访问令牌。");
  const tokenInput = supplied?.trim();
  const previous = tokenInput ? null : await readConnection(scope);
  const token = tokenInput || (previous?.profile.repository.toLowerCase() === profile.repository.toLowerCase() ? previous.token : undefined);
  if (!token || !githubToken.test(token)) throw new GitHubError(400, "invalid-token", "请填写此仓库的 GitHub 细粒度访问令牌。");
  const connection = await verifyGitHubProfile(profile, token, fetcher);
  if (testOnly) return privateResponse({ ok: true, profile: connection.profile });

  if (scope.scope === "local") {
    const current = scope.session && localConnection(scope) ? scope.session : undefined;
    if (locals.size >= 256 && !current) throw new GitHubError(429, "vault-capacity", "本机 GitHub 连接已达上限，请稍后重试。");
    const session = current ?? randomBytes(32).toString("base64url");
    removeLocal(scope);
    const timer = setTimeout(() => locals.delete(session), lifetime).unref();
    locals.set(session, { origin: scope.origin, connection, until: Date.now() + lifetime, timer });
    const response = settings(scope, connection);
    setCookie(response, scope, session);
    return response;
  }

  const encryptedToken = protectCredential(scope.key, associatedData(scope.owner, connection.repositoryId), token);
  const { error } = await scope.client.rpc("write_github_credentials", {
    p_owner: scope.owner, p_profile: connection.profile, p_repository_id: connection.repositoryId, p_encrypted_token: encryptedToken,
  });
  if (error) throw new GitHubError(503, "vault-unavailable", "暂时无法保存账户的 GitHub 连接。");
  return settings(scope, connection);
}

export async function deleteGitHubSettings(request: Request) {
  const scope = await selectScope(request, true);
  if (scope.scope === "unavailable") throw new GitHubError(403, "scope-unavailable", scope.reason);
  if (scope.scope === "local") {
    removeLocal(scope);
    const response = settings(scope);
    setCookie(response, scope);
    return response;
  }
  const { error } = await scope.client.rpc("delete_github_credentials", { p_owner: scope.owner });
  if (error) throw new GitHubError(503, "vault-unavailable", "暂时无法移除账户的 GitHub 连接。");
  return settings(scope);
}
