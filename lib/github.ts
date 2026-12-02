export type GitHubProfile = {
  repository: string;
  branch: string;
  codeDirectory: string;
  notesDirectory: string;
  allowWrite: boolean;
};

export type GitHubSettings = { scope: "local" | "account" | "unavailable"; configured: boolean; profile?: GitHubProfile; reason?: string };

export const githubSha = /^[a-f0-9]{40}$/i;
export const githubToken = /^github_pat_[A-Za-z0-9_]{16,240}$/;

export function isGitHubPath(value: unknown, root = false): value is string {
  if (value === "") return root;
  if (typeof value !== "string" || value.length > 480 || !value.isWellFormed() || /[\x00-\x1f\x7f\\]/.test(value)) return false;
  const parts = value.split("/");
  return parts.length <= 16 && parts.every(part => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

export function inGitHubDirectory(path: string, directory: string) {
  return !directory || path.startsWith(directory + "/");
}

export function readGitHubProfile(input: unknown): GitHubProfile | null {
  if (!input || typeof input !== "object") return null;
  const { repository, branch, codeDirectory, notesDirectory, allowWrite } = input as Partial<GitHubProfile>;
  if (typeof repository !== "string" || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/.test(repository) ||
    /\/(?:\.{1,2}|\.git)$/i.test(repository) || typeof branch !== "string" || branch.length > 160 ||
    !isGitHubPath(branch) || /[\s~^:?*\[\]]|\.\.|@\{|(?:^|\/)\.|\.lock(?:\/|$)|\.$/.test(branch) || branch === "@" ||
    !isGitHubPath(codeDirectory, true) || !isGitHubPath(notesDirectory, true) || typeof allowWrite !== "boolean") return null;
  return { repository, branch, codeDirectory, notesDirectory, allowWrite };
}
