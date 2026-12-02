import "server-only";
import { createHash } from "node:crypto";
import { BodyReadError, readBoundedBody } from "./bounded-body";
import { githubSha, inGitHubDirectory, isGitHubPath, type GitHubProfile } from "./github";

export type GitHubConnection = { profile: GitHubProfile; repositoryId: number; token: string };
export type GitHubFile = { path: string; text: string; sha: string };

export class GitHubError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly remote?: GitHubFile | null) {
    super(message);
  }
}

type RequestOptions = { method?: "GET" | "PUT"; body?: object; optional?: boolean; maxBytes?: number };
type Repository = { id: number; full_name: string; permissions?: { push?: boolean } };
type TreeEntry = { path: string; sha: string; type: string; mode: string; size?: number };
type Source = { sha: string; text: string };
type CodeEvidence = { sha: string; path: string; line: number; endLine: number; excerpt: string; question: string };

const maxFileBytes = 64 * 1024;
const maxNoteTotal = 512 * 1024;
const codeExtensions = /\.(?:c|cc|cpp|h|hpp|cs|go|java|js|jsx|kt|kts|lua|m|mjs|php|py|rb|rs|r|scala|sh|sql|swift|ts|tsx|zig)$/i;
const ignoredCodeParts = new Set(["node_modules", "vendor", "dist", "build", ".next", ".venv", "__pycache__"]);
const noteExtension = /\.(?:md|markdown)$/i;

const rejectedContent = () => new GitHubError(502, "github-response", "GitHub 返回的数据格式无效。");
const missingSource = () => new GitHubError(404, "file-not-found", "这个文件不在当前授权范围内，或已从分支移除。");
const tooLarge = () => new GitHubError(413, "size-limit", "读取范围超出限制，请缩小目录或选用较小的文本文件。");
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
const isSha = (value: unknown): value is string => typeof value === "string" && githubSha.test(value);

export async function readLimitedBytes(source: Response | Request, limit: number) {
  try {
    return await readBoundedBody(source, limit);
  } catch (error) {
    if (error instanceof BodyReadError) throw error.status === 413 ? tooLarge() : new GitHubError(408, "request-timeout", error.message);
    throw error;
  }
}

async function requestGitHub<T>(token: string, endpoint: string, fetcher: typeof fetch, options: RequestOptions = {}): Promise<T | null> {
  let response: Response;
  const signal = AbortSignal.timeout(9000);
  try {
    response = await fetcher("https://api.github.com" + endpoint, {
      method: options.method ?? "GET", body: options.body && JSON.stringify(options.body), cache: "no-store", redirect: "error", signal,
      headers: {
        Accept: "application/vnd.github+json", Authorization: "Bearer " + token, "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2026-03-10", "User-Agent": "Feynman-Workbench",
      },
    });
  } catch {
    throw new GitHubError(503, "github-unavailable", signal.aborted ? "连接 GitHub 超时，请重试。" : "暂时无法连接 GitHub。");
  }
  if (response.status === 404 && options.optional) return null;
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    throw new GitHubError(429, "rate-limit", "GitHub 暂时限制了请求频率，请稍后重试。");
  }
  if (response.status === 401) throw new GitHubError(401, "credential-expired", "GitHub 令牌无效或已过期，请更新连接。");
  if (response.status === 403) throw new GitHubError(403, "permission", "GitHub 拒绝了操作，请检查令牌权限或分支规则。");
  if (response.status === 404) throw new GitHubError(404, "scope-not-found", "未找到指定的 GitHub 仓库、分支或目录，请核对地址及令牌授权。");
  if (response.status === 409 || response.status === 422) throw new GitHubError(response.status, "github-write-rejected", "GitHub 拒绝了提交，请刷新后检查版本或分支保护。");
  if (!response.ok) throw new GitHubError(502, "github-unavailable", "GitHub 暂时无法处理请求。");
  try {
    return JSON.parse((await readLimitedBytes(response, options.maxBytes ?? 2 * 1024 * 1024)).toString("utf8")) as T;
  } catch (error) {
    if (error instanceof GitHubError) throw error;
    throw rejectedContent();
  }
}

function repositoryAPI(profile: GitHubProfile) {
  return "/repos/" + encodePath(profile.repository);
}

async function readRepository(profile: GitHubProfile, token: string, fetcher: typeof fetch) {
  const repository = await requestGitHub<Repository>(token, repositoryAPI(profile), fetcher);
  if (!repository || !Number.isSafeInteger(repository.id) || repository.id < 1 || typeof repository.full_name !== "string" ||
    repository.full_name.toLowerCase() !== profile.repository.toLowerCase()) throw rejectedContent();
  return repository;
}

async function commitTree(connection: GitHubConnection, commit: string, fetcher: typeof fetch) {
  const result = await requestGitHub<{ tree?: { sha?: string } }>(connection.token, repositoryAPI(connection.profile) + "/git/commits/" + commit, fetcher);
  if (!isSha(result?.tree?.sha)) throw rejectedContent();
  return result.tree.sha;
}

async function branchTree(connection: GitHubConnection, fetcher: typeof fetch) {
  const { profile, token } = connection;
  const result = await requestGitHub<{ commit?: { sha?: string; commit?: { tree?: { sha?: string } } } }>(token,
    repositoryAPI(profile) + "/branches/" + encodeURIComponent(profile.branch), fetcher);
  if (!isSha(result?.commit?.sha)) throw rejectedContent();
  const head = result.commit.sha;
  const tree = result.commit.commit?.tree?.sha;
  return { head, tree: isSha(tree) ? tree : await commitTree(connection, head, fetcher) };
}

async function readTree(connection: GitHubConnection, tree: string, fetcher: typeof fetch, recursive = false) {
  const result = await requestGitHub<{ tree?: TreeEntry[]; truncated?: boolean }>(connection.token,
    repositoryAPI(connection.profile) + "/git/trees/" + tree + (recursive ? "?recursive=1" : ""), fetcher);
  if (!Array.isArray(result?.tree)) throw rejectedContent();
  return {
    entries: result.tree.filter(item => item && isGitHubPath(item.path) && isSha(item.sha)),
    truncated: result.truncated === true,
  };
}

async function resolveDirectory(connection: GitHubConnection, tree: string, directory: string, fetcher: typeof fetch) {
  let current = tree;
  for (const segment of directory ? directory.split("/") : []) {
    const { entries, truncated } = await readTree(connection, current, fetcher);
    const entry = entries.find(item => item.path === segment);
    if (!entry && truncated) throw tooLarge();
    if (!entry) return null;
    if (entry.type !== "tree" || entry.mode !== "040000") throw new GitHubError(409, "directory-overlap", "配置目录包含同名文件或符号链接，请更换目录。");
    current = entry.sha;
  }
  return current;
}

function isRegular(entry: TreeEntry) {
  return entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");
}

function isReadableSize(entry: TreeEntry) {
  return Number.isSafeInteger(entry.size) && entry.size! >= 0 && entry.size! <= maxFileBytes;
}

async function findBlob(connection: GitHubConnection, root: string, path: string, fetcher: typeof fetch) {
  const parts = path.split("/");
  const filename = parts.pop()!;
  const folder = await resolveDirectory(connection, root, parts.join("/"), fetcher);
  if (!folder) return null;
  const { entries, truncated } = await readTree(connection, folder, fetcher);
  const entry = entries.find(item => item.path === filename);
  if (!entry && truncated) throw tooLarge();
  if (!entry) return null;
  if (!isRegular(entry)) throw new GitHubError(404, "not-regular-file", "仅支持读取普通文本文件。");
  if (!isReadableSize(entry)) throw tooLarge();
  return entry;
}

async function readBlob(connection: GitHubConnection, entry: TreeEntry, fetcher: typeof fetch) {
  const result = await requestGitHub<{ encoding?: string; content?: string }>(connection.token,
    repositoryAPI(connection.profile) + "/git/blobs/" + entry.sha, fetcher, { maxBytes: 120 * 1024 });
  if (!result || result.encoding !== "base64" || typeof result.content !== "string") throw rejectedContent();
  const encoded = result.content.replace(/\r?\n/g, "");
  if (!/^(?:[a-zA-Z0-9+/]{4})*(?:[a-zA-Z0-9+/]{2}==|[a-zA-Z0-9+/]{3}=)?$/.test(encoded)) throw rejectedContent();
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.byteLength !== entry.size) throw rejectedContent();
  try {
    if (bytes.includes(0)) throw new Error();
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new GitHubError(415, "not-text", "此文件不是可读的 UTF-8 文本。");
  }
}

function isCode(path: string) {
  return codeExtensions.test(path) && !path.split("/").some(part => ignoredCodeParts.has(part));
}

function isNote(path: string) {
  return noteExtension.test(path) && !path.split("/").some(part => part.toLowerCase() === ".obsidian");
}

export async function verifyGitHubProfile(profile: GitHubProfile, token: string, fetcher: typeof fetch = fetch): Promise<GitHubConnection> {
  const repository = await readRepository(profile, token, fetcher);
  const connection = { profile: { ...profile, repository: repository.full_name }, repositoryId: repository.id, token };
  const { tree } = await branchTree(connection, fetcher);
  const codeFolder = await resolveDirectory(connection, tree, profile.codeDirectory, fetcher);
  if (!codeFolder) throw new GitHubError(404, "code-directory-missing", "找不到该代码目录，请核对分支与路径。");
  await readTree(connection, codeFolder, fetcher);
  await resolveDirectory(connection, tree, profile.notesDirectory, fetcher);
  if (profile.allowWrite && repository.permissions?.push === false) throw new GitHubError(403, "permission", "当前 GitHub 账户无法向此仓库推送。");
  return connection;
}

async function pinnedBranch(connection: GitHubConnection, fetcher: typeof fetch) {
  const repository = await readRepository(connection.profile, connection.token, fetcher);
  if (repository.id !== connection.repositoryId) throw new GitHubError(409, "connection-changed", "仓库已变更，请重新验证连接。");
  return branchTree(connection, fetcher);
}

export async function listGitHubCode(connection: GitHubConnection, fetcher: typeof fetch = fetch) {
  const { profile } = connection;
  const { head, tree } = await pinnedBranch(connection, fetcher);
  const folder = await resolveDirectory(connection, tree, profile.codeDirectory, fetcher);
  if (!folder) throw new GitHubError(404, "code-directory-missing", "配置中的代码目录已移除。");
  const { entries, truncated } = await readTree(connection, folder, fetcher, true);
  const matches = entries.filter(entry => isRegular(entry) && isReadableSize(entry) && isCode(entry.path));
  const files = matches.slice(0, 160).map(entry => ({ path: profile.codeDirectory ? profile.codeDirectory + "/" + entry.path : entry.path }));
  return { repository: profile.repository, head, files, truncated: truncated || matches.length > files.length };
}

function changedCode(path: string, sources: Source[]): CodeEvidence[] {
  const changes: (CodeEvidence & { anchor: string })[] = [];
  for (let index = 1; index < sources.length; index++) {
    const newer = sources[index - 1];
    const older = sources[index];
    const current = newer.text.split(/\r?\n/);
    const previous = older.text.split(/\r?\n/);
    let start = 0;
    while (start < current.length && start < previous.length && current[start] === previous[start]) start++;
    if (start === current.length && start === previous.length) continue;
    let end = current.length;
    let oldEnd = previous.length;
    while (end > start && oldEnd > start && current[end - 1] === previous[oldEnd - 1]) { end--; oldEnd--; }
    if (end <= start || end - start > 28 || oldEnd - start > 28) continue;
    const meaningful = current.slice(start, end).findIndex(line => /\b(?:if|for|while|return|break|continue|switch|case)\b|(?:<|>)=?|\[[^\]]+\]/.test(line));
    const line = start + Math.max(0, meaningful);
    const context = current.slice(Math.max(0, line - 28), line + 1).reverse()
      .map(row => row.match(/\b(?:def|fn|function|func)\s+([A-Za-z0-9_$]+)/)?.[1]).find(Boolean);
    const before = current[start - 1]?.trim();
    const after = current[end]?.trim();
    const anchor = context ? "function:" + context : before || after ? "context:" + (before ?? "") + "|" + (after ?? "") : "region:" + start;
    const excerpt = current.slice(line, Math.min(end, line + 5)).join("\n").slice(0, 1000);
    if (!excerpt.trim()) continue;
    const question = /\b(?:if|case|switch)\b/.test(current[line]) ? "这个分支区分了哪些输入？遇到边界值时应该走哪边？"
      : /\b(?:for|while)\b/.test(current[line]) ? "每次迭代前后，哪一项应保持成立？循环何时结束？"
      : /\breturn\b/.test(current[line]) ? "这行返回值代表什么？如何用最小输入检查它符合预期？"
      : "这段逻辑对输入做了什么假设？可以用哪个小例子验证修改前后的区别？";
    changes.push({ sha: newer.sha, path, line: line + 1, endLine: Math.min(end, line + 5), excerpt, question, anchor });
  }
  const ranked = changes.map(change => ({ change, count: changes.filter(other => other.anchor === change.anchor).length }));
  return ranked.sort((left, right) => right.count - left.count)
    .filter(({ change }, index, ordered) => ordered.findIndex(item => item.change.anchor === change.anchor) === index)
    .slice(0, 3).map(({ change: { sha, path, line, endLine, excerpt, question }, count }) => ({
      sha, path, line, endLine, excerpt, question: count > 1 ? "这处逻辑在近期多次修改。" + question : question,
    }));
}

export async function getGitHubCode(connection: GitHubConnection, path: string, fetcher: typeof fetch = fetch) {
  const { profile, token } = connection;
  if (!isGitHubPath(path) || !inGitHubDirectory(path, profile.codeDirectory) || !isCode(path)) throw missingSource();
  const { head, tree } = await pinnedBranch(connection, fetcher);
  const entry = await findBlob(connection, tree, path, fetcher);
  if (!entry) throw missingSource();
  const text = await readBlob(connection, entry, fetcher);
  const query = new URLSearchParams({ sha: head, path, per_page: "6" });
  const history = await requestGitHub<{ sha?: string; commit?: { tree?: { sha?: string } } }[]>(token,
    repositoryAPI(profile) + "/commits?" + query, fetcher);
  if (!Array.isArray(history)) throw rejectedContent();
  const sources: Source[] = [{ sha: head, text }];
  let truncated = history.length >= 6;
  for (const commit of history.slice(0, 6)) {
    const sha = commit?.sha;
    if (!isSha(sha) || sources.some(source => source.sha === sha)) continue;
    try {
      const commitRoot = commit.commit?.tree?.sha;
      const olderEntry = await findBlob(connection, isSha(commitRoot) ? commitRoot : await commitTree(connection, sha, fetcher), path, fetcher);
      if (!olderEntry) { truncated = true; break; }
      sources.push({ sha, text: olderEntry.sha === entry.sha ? text : await readBlob(connection, olderEntry, fetcher) });
    } catch (error) {
      if (error instanceof GitHubError && [404, 413, 415].includes(error.status)) { truncated = true; break; }
      throw error;
    }
  }
  return { repository: profile.repository, head, path, text, history: changedCode(path, sources), truncated };
}

function connectionId(connection: GitHubConnection) {
  const { profile, repositoryId } = connection;
  return createHash("sha256").update(JSON.stringify([repositoryId, profile.branch, profile.notesDirectory])).digest("hex");
}

export async function listGitHubNotes(connection: GitHubConnection, fetcher: typeof fetch = fetch) {
  const { profile } = connection;
  const { head, tree } = await pinnedBranch(connection, fetcher);
  const folder = await resolveDirectory(connection, tree, profile.notesDirectory, fetcher);
  const listing = folder ? await readTree(connection, folder, fetcher, true) : { entries: [], truncated: false };
  const entries = listing.entries.filter(entry => isNote(entry.path));
  const files: GitHubFile[] = [];
  let bytes = 0;
  let truncated = listing.truncated;
  for (const entry of entries) {
    if (!isRegular(entry) || !isReadableSize(entry) || files.length >= 40 || bytes + entry.size! > maxNoteTotal) { truncated = true; continue; }
    try {
      const text = await readBlob(connection, entry, fetcher);
      files.push({ path: entry.path, text, sha: entry.sha });
      bytes += entry.size!;
    } catch (error) {
      if (error instanceof GitHubError && error.status === 415) { truncated = true; continue; }
      throw error;
    }
  }
  const { repository, branch, notesDirectory, allowWrite } = profile;
  return { repository, branch, notesDirectory, allowWrite, connectionId: connectionId(connection), head, files, truncated };
}

export async function pushGitHubNote(connection: GitHubConnection, input: { connectionId: string; path: string; text: string; expectedSha: string | null }, fetcher: typeof fetch = fetch) {
  const { profile } = connection;
  const { path, text, expectedSha } = input;
  if (!profile.allowWrite) throw new GitHubError(403, "read-only", "此连接为只读，请在设置中启用笔记推送。");
  if (input.connectionId !== connectionId(connection)) throw new GitHubError(409, "connection-changed", "笔记连接已更换，请重新拉取预览。");
  if (!isGitHubPath(path) || !isNote(path) || (expectedSha !== null && !isSha(expectedSha)) || typeof text !== "string" ||
    !text.isWellFormed() || Buffer.byteLength(text, "utf8") > maxFileBytes || text.includes("\0")) {
    throw new GitHubError(400, "invalid-note", "请提供 64 KiB 以内的 Markdown 和对应版本。");
  }
  const fullPath = profile.notesDirectory ? profile.notesDirectory + "/" + path : path;
  if (!isGitHubPath(fullPath)) throw new GitHubError(400, "invalid-note", "笔记路径超出允许的长度或目录层级。");

  async function readCurrent() {
    const { tree } = await pinnedBranch(connection, fetcher);
    const current = await findBlob(connection, tree, fullPath, fetcher);
    return current ? { path, sha: current.sha, text: await readBlob(connection, current, fetcher) } : null;
  }

  const current = await readCurrent();
  if (current?.text === text) return { path, sha: current.sha, commit: null };
  if ((current?.sha ?? null) !== expectedSha) throw new GitHubError(409, "conflict", "GitHub 笔记已有新版本，请比较双方内容。", current);

  try {
    const result = await requestGitHub<{ content?: { sha?: string }; commit?: { sha?: string } }>(connection.token,
      repositoryAPI(profile) + "/contents/" + encodePath(fullPath), fetcher, {
        method: "PUT", body: {
          branch: profile.branch, message: "Sync learning note", content: Buffer.from(text, "utf8").toString("base64"),
          ...(expectedSha ? { sha: expectedSha } : {}),
        },
      });
    if (!isSha(result?.content?.sha) || !isSha(result?.commit?.sha)) throw rejectedContent();
    return { path, sha: result.content.sha, commit: result.commit.sha };
  } catch (error) {
    if (error instanceof GitHubError && error.code === "github-write-rejected") {
      const remote = await readCurrent();
      if (remote?.text === text) return { path, sha: remote.sha, commit: null };
      if ((remote?.sha ?? null) !== expectedSha) throw new GitHubError(409, "conflict", "推送时远端版本发生变化，请比较双方内容。", remote);
    }
    throw error;
  }
}
