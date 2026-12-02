import { privateResponse } from "@/lib/account-server";
import { isGitHubPath } from "@/lib/github";
import { getGitHubCode, GitHubError, listGitHubCode } from "@/lib/github-server";
import { githubFailure, loadGitHubConnection, readGitHubBody } from "@/lib/github-settings-server";

export async function GET(request: Request) {
  try { return privateResponse(await listGitHubCode(await loadGitHubConnection(request))); }
  catch (error) { return githubFailure(error); }
}

export async function POST(request: Request) {
  try {
    const connection = await loadGitHubConnection(request, true);
    const input = await readGitHubBody(request);
    const path = (input as { path?: unknown } | null)?.path;
    if (!isGitHubPath(path)) throw new GitHubError(400, "invalid-path", "请选择授权目录中的代码文件。");
    return privateResponse(await getGitHubCode(connection, path));
  } catch (error) { return githubFailure(error); }
}
