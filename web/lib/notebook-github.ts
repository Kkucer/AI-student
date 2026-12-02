import { githubSha } from "./github";
import { isMarkdownPath, markdownBytes, notebookFileCount, reservedDirectory, type MarkdownFiles } from "./notebook-sync";

export type GitHubNotebookSnapshot = {
  connectionId: string;
  repository: string;
  branch: string;
  notesDirectory: string;
  allowWrite: boolean;
  head: string;
  files: MarkdownFiles;
  shas: Record<string, string>;
};

async function responseData(response: Response) {
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = data && typeof data === "object" && "error" in data && typeof data.error === "string"
      ? data.error : "暂时无法访问 GitHub 笔记。";
    throw new Error(error);
  }
  if (!data || typeof data !== "object") throw new Error("GitHub 笔记响应无效。");
  return data;
}

const githubNoteLimit = 64 * 1024;

export async function scanGitHubNotes(): Promise<GitHubNotebookSnapshot> {
  const data = await responseData(await fetch("/api/github/notes", { cache: "no-store" })) as {
    connectionId?: unknown; repository?: unknown; branch?: unknown; notesDirectory?: unknown;
    allowWrite?: unknown; head?: unknown; truncated?: unknown; files?: unknown;
  };
  if (data.truncated) throw new Error("GitHub 目录结果不完整。请在设置中选择更小的笔记目录。");
  const { connectionId, repository, branch, notesDirectory, allowWrite, head } = data;
  if (typeof connectionId !== "string" || !/^[a-f0-9]{64}$/.test(connectionId) || typeof repository !== "string" ||
    typeof branch !== "string" || typeof notesDirectory !== "string" || typeof allowWrite !== "boolean" ||
    typeof head !== "string" || !githubSha.test(head) || !Array.isArray(data.files)) {
    throw new Error("GitHub 笔记响应无效。");
  }
  if (data.files.length > notebookFileCount) throw new Error("GitHub 目录超过 200 篇 Markdown，请指定更小的目录。");
  const files: MarkdownFiles = {};
  const shas: Record<string, string> = {};
  for (const item of data.files) {
    if (item && typeof item.path === "string" && item.path.split("/").some(reservedDirectory)) continue;
    if (!item || typeof item.path !== "string" || !isMarkdownPath(item.path) ||
      typeof item.text !== "string" || Object.hasOwn(files, item.path) ||
      typeof item.sha !== "string" || !githubSha.test(item.sha)) throw new Error("GitHub 目录包含不能同步的文件或路径。");
    if (markdownBytes(item.text) > githubNoteLimit) throw new Error(item.path + " 超过 64 KB。请拆分后再同步。");
    files[item.path] = item.text;
    shas[item.path] = item.sha;
  }
  return { connectionId, repository, branch, notesDirectory, allowWrite, head, files, shas };
}

export async function writeGitHubNote(connection: GitHubNotebookSnapshot, path: string, expectedSha: string | null, text: string) {
  if (markdownBytes(text) > githubNoteLimit) throw new Error("单篇 GitHub 笔记超过 64 KB。请拆分后再推送。");
  await responseData(await fetch("/api/github/notes", {
    method: "PUT", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ connectionId: connection.connectionId, path, text, expectedSha }),
  }));
}

