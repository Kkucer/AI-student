export type CodeSource =
  | { kind: "local"; path: string; revision: string }
  | { kind: "github"; repository: string; path: string; commit: string };

export type GitHubCodeHistory = {
  sha: string;
  path: string;
  line: number;
  endLine: number;
  excerpt: string;
  question: string;
};

export type CodeDraft =
  | { kind: "local"; path: string }
  | { kind: "github"; repository: string; path: string; commit: string; history: GitHubCodeHistory[] };

type RelatedLine = { reportId: string; line: number };
export type CodeFinding = {
  id: string;
  line: number;
  source: string;
  question: string;
  code: { title: string; previous?: RelatedLine; history?: GitHubCodeHistory };
};
type CodeSnapshot = { id: string; text: string };

export const maxCodeBytes = 256 * 1024;
export const maxCodeLines = 6000;
export const maxFolderCandidates = 160;
export const codeFileAccept = ".py,.js,.jsx,.ts,.tsx,.c,.h,.cc,.cpp,.hpp,.java,.rs,.go,.cs,.kt,.swift,.rb,.lua,.sql,.sh,.m,.r";
const codeExtensions = new Set(codeFileAccept.split(","));
const ignoredFolders = new Set(["node_modules", "vendor", "dist", "build", "__pycache__"]);
const shaPattern = /^[0-9a-f]{40}$/i;
const repositoryPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;

export function isCodePath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 480 && !/[\\\p{Cc}]/u.test(value) &&
    value.split("/").every(part => part !== "" && part !== "." && part !== "..");
}

export function isCodeFile(path: string) {
  if (!isCodePath(path)) return false;
  const parts = path.split("/");
  const name = parts.at(-1) ?? "";
  return !parts.some(part => part.startsWith(".") || ignoredFolders.has(part)) && codeExtensions.has(name.slice(name.lastIndexOf(".")).toLowerCase());
}

export function isGitHubCodeCommit(repository: unknown, sha: unknown): repository is string {
  return typeof repository === "string" && repositoryPattern.test(repository) &&
    ![".", ".."].includes(repository.split("/")[1]) && typeof sha === "string" && shaPattern.test(sha);
}

export function isCodeSource(value: unknown): value is CodeSource {
  if (!value || typeof value !== "object" || !("kind" in value) || !("path" in value) || !isCodePath(value.path)) return false;
  if (value.kind === "local" && "revision" in value) return typeof value.revision === "string" && /^[0-9a-f]{64}$/.test(value.revision);
  return value.kind === "github" && "repository" in value && "commit" in value && isGitHubCodeCommit(value.repository, value.commit);
}

export function isGitHubCodeHistory(value: unknown): value is GitHubCodeHistory {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<GitHubCodeHistory>;
  return typeof item.sha === "string" && shaPattern.test(item.sha) && isCodePath(item.path) &&
    typeof item.line === "number" && Number.isSafeInteger(item.line) && item.line > 0 &&
    typeof item.endLine === "number" && Number.isSafeInteger(item.endLine) && item.endLine >= item.line &&
    typeof item.excerpt === "string" && item.excerpt.length <= 8000 && typeof item.question === "string" && item.question.length <= 1000;
}

export async function localCodeSource(path: string, text: string): Promise<CodeSource> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const revision = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  return { kind: "local", path, revision };
}

export function sameCodePath(left: CodeSource, right: CodeSource) {
  return left.path === right.path && (left.kind === "local" ? right.kind === "local" :
    right.kind === "github" && left.repository.toLowerCase() === right.repository.toLowerCase());
}

export function sameCodeRevision(left: CodeSource, right: CodeSource) {
  return sameCodePath(left, right) && (left.kind === "local" ? right.kind === "local" && left.revision === right.revision :
    right.kind === "github" && left.commit === right.commit);
}

export function gitHubCodeHref(repository: string, sha: string, path: string, line?: number, endLine = line) {
  if (!isGitHubCodeCommit(repository, sha) || !isCodePath(path)) return undefined;
  const file = path.split("/").map(encodeURIComponent).join("/");
  const anchor = line ? `#L${line}${endLine && endLine > line ? `-L${endLine}` : ""}` : "";
  return `https://github.com/${repository}/blob/${sha}/${file}${anchor}`;
}

export function diagnosticLineHref(reportId: string, line: number) {
  return `/diagnostics?report=${encodeURIComponent(reportId)}#line-${line}`;
}

const codeRows = (text: string) => text.split(/\r\n?|\n/);
export const codeLineCount = (text: string) => codeRows(text).length;

// Match identical lines within the edited range. Pair unmatched runs by position
// only when both runs have the same size, so insertions do not acquire a false source line.
function changedLines(before: string[], after: string[]) {
  const changes = new Map<number, number | undefined>();
  let start = 0;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (start < beforeEnd && start < afterEnd && before[start] === after[start]) start++;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }

  const mark = (beforeStart: number, afterStart: number, previousEnd: number, currentEnd: number) => {
    const paired = previousEnd - beforeStart === currentEnd - afterStart;
    for (let line = afterStart; line < currentEnd; line++) {
      changes.set(line, paired ? beforeStart + line - afterStart : undefined);
    }
  };
  const height = beforeEnd - start + 1;
  const width = afterEnd - start + 1;
  if (height * width > 500_000) {
    const earlier = new Set(before.slice(start, beforeEnd));
    for (let line = start; line < afterEnd; line++) if (!earlier.has(after[line])) changes.set(line, undefined);
    return changes;
  }

  const lengths = new Uint16Array(height * width);
  for (let row = height - 2; row >= 0; row--) {
    for (let column = width - 2; column >= 0; column--) {
      const offset = row * width + column;
      lengths[offset] = before[start + row] === after[start + column] ? 1 + lengths[offset + width + 1] : Math.max(lengths[offset + width], lengths[offset + 1]);
    }
  }
  let row = 0;
  let column = 0;
  let markedRow = start;
  let markedColumn = start;
  while (row < height - 1 && column < width - 1) {
    if (before[start + row] === after[start + column]) {
      mark(markedRow, markedColumn, start + row, start + column);
      markedRow = start + ++row;
      markedColumn = start + ++column;
    } else if (lengths[(row + 1) * width + column] >= lengths[row * width + column + 1]) row++;
    else column++;
  }
  mark(markedRow, markedColumn, beforeEnd, afterEnd);
  return changes;
}

const topics = [
  { key: "loop", pattern: /^(?:for(?:each)?|while|repeat|loop)\b|\.(?:forEach|map|reduce|filter)\s*\(/i, title: "循环与状态", question: "选一个最小的有效输入，逐轮说明哪些变量会改变。循环何时结束，结果在哪一步形成？" },
  { key: "condition", pattern: /^(?:if|elif|else\s+if|unless|switch|match|case)\b|\s\?\s.+:/i, title: "分支条件", question: "各举一个使条件成立和不成立的输入。边界恰好等于阈值时，会走哪条分支，理由是什么？" },
  { key: "result", pattern: /^(?:return|yield)\b/i, title: "返回结果", question: "用一组具体输入推得这一行的输出，并说明在执行到这里之前必须满足什么条件。" },
  { key: "update", pattern: /(?:\+\+|--|[+\-*\/%]=)|\b(?:append|push|enqueue|insert|add)\s*\(/i, title: "状态更新", question: "这次更新依赖哪些旧值？请用一个小输入写出更新前后的状态，说明为什么更新顺序合理。" },
];

export function makeCodeFindings(text: string, previous?: CodeSnapshot, older?: CodeSnapshot, history: GitHubCodeHistory[] = []): CodeFinding[] {
  const rows = codeRows(text);
  const previousRows = previous ? codeRows(previous.text) : [];
  const changes = previous ? changedLines(previousRows, rows) : new Map<number, number | undefined>();
  const earlier = older ? changedLines(codeRows(older.text), previousRows) : undefined;
  const candidates: Array<{ rank: number; finding: CodeFinding }> = [];
  const seen = new Set<string>();

  rows.forEach((row, index) => {
    const line = row.trim().replace(/^\}\s*/, "");
    if (!line || /^(?:#|\/\*|\/\/|\*|[{}()[\];]+$)/.test(line)) return;
    const topic = topics.find(candidate => candidate.pattern.test(line));
    const previousIndex = changes.get(index);
    const repeated = previousIndex !== undefined && earlier?.has(previousIndex);
    const changed = changes.has(index);
    const key = topic?.key ?? "change";
    if ((!topic && !changed) || (!changed && seen.has(key))) return;
    seen.add(key);

    const title = repeated ? "反复修订" : changed ? "本次修改" : topic?.title ?? "算法步骤";
    const question = topic?.question ?? "用一个具体输入逐步说明这一行如何参与计算，举例比较这次调整前后的结果。";
    const prior = previous && previousIndex !== undefined ? { reportId: previous.id, line: previousIndex + 1 } : undefined;
    candidates.push({ rank: repeated ? 0 : changed ? 1 : 2, finding: { id: `code-${index + 1}`, line: index + 1, source: row, question, code: { title, previous: prior } } });
  });

  const local = candidates.sort((left, right) => left.rank - right.rank || left.finding.line - right.finding.line).slice(0, 8).map(item => item.finding);
  if (!local.length) {
    const index = rows.findIndex(row => row.trim());
    if (index >= 0) local.push({ id: `code-${index + 1}`, line: index + 1, source: rows[index], question: "从这段代码的入口开始，说明它接收什么输入、得到什么结果。请给出一个你会用来检验结果的例子。", code: { title: "输入与输出" } });
  }

  const seenHistory = new Set<string>();
  for (const entry of history.slice(0, 12)) {
    const id = `commit-${entry.sha}-${entry.line}`;
    if (seenHistory.has(id)) continue;
    seenHistory.add(id);
    local.push({ id, line: entry.line, source: entry.excerpt, question: entry.question, code: { title: "提交里的修改", history: entry } });
  }
  return local;
}
