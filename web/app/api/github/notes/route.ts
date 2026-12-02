import { privateResponse } from "@/lib/account-server";
import { githubSha, isGitHubPath } from "@/lib/github";
import { GitHubError, listGitHubNotes, pushGitHubNote } from "@/lib/github-server";
import { githubFailure, loadGitHubConnection, readGitHubBody } from "@/lib/github-settings-server";

export async function GET(request: Request) {
  try { return privateResponse(await listGitHubNotes(await loadGitHubConnection(request))); }
  catch (error) { return githubFailure(error); }
}

export async function PUT(request: Request) {
  try {
    const connection = await loadGitHubConnection(request, true);
    const input = await readGitHubBody(request, 400 * 1024);
    const { connectionId, path, text, expectedSha } = (input ?? {}) as { connectionId?: unknown; path?: unknown; text?: unknown; expectedSha?: unknown };
    if (typeof connectionId !== "string" || !/^[0-9a-f]{64}$/.test(connectionId) || !isGitHubPath(path) || typeof text !== "string" ||
      (expectedSha !== null && (typeof expectedSha !== "string" || !githubSha.test(expectedSha)))) {
      throw new GitHubError(400, "invalid-note", "请选择有效的笔记及远端版本。");
    }
    return privateResponse(await pushGitHubNote(connection, { connectionId, path, text, expectedSha }));
  } catch (error) { return githubFailure(error); }
}
