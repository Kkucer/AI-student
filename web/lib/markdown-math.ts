// Match Markdown code before math and keep escaped dollar signs inside formulas.
const tokens = /^ {0,3}(\x60{3,})(?!\x60)[^\r\n]*\r?\n[\s\S]*?(?:^ {0,3}\1\x60*[ \t]*(?=\r?$)|(?![\s\S]))|^ {0,3}(~{3,})(?!~)[^\r\n]*\r?\n[\s\S]*?(?:^ {0,3}\2~*[ \t]*(?=\r?$)|(?![\s\S]))|(?<![\\\x60])(\x60+)(?!\x60)[\s\S]*?(?<!\x60)\3(?!\x60)|(?<![\\$])\$\$(?!\$)([ \t]*\r?\n(?:(?!\r?\n[ \t]*\r?\n)(?:\\[^\r\n]|[^$\\]))+?)\$\$(?=[ \t]*\r?$)|(?<![\\$])\$\$(?!\$)((?:\\[^\r\n]|[^$\\\r\n])+?)\$\$(?!\$)|(?<![\\$])\$(?![\s$])(?:\\[^\r\n]|[^$\\\r\n])+?(?<!\s)\$(?!\$)|(?<!\\)\\\[((?:(?!\n[ \t]*\r?\n)[\s\S])*?)(?<!\\)\\\]|(?<!\\)\\\(((?:(?!\n[ \t]*\r?\n)[\s\S])*?)(?<!\\)\\\)|(?<![\\$])(\$\$)(?!\$)/gm;

function displayLayout(source: string, start: number, end: number, body: string, multiline: boolean, newline: string) {
  const lineStart = start === 0 ? 0 : source.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = source.indexOf("\n", end);
  const before = source.slice(lineStart, start);
  const after = source.slice(end, lineEnd < 0 ? source.length : lineEnd);
  const quote = before.match(/^(?:[ \t]*>[ \t]?)+/)?.[0] ?? "";
  const rest = before.slice(quote.length);
  const list = rest.match(/^[ \t]*(?:\d{1,9}[.)]|[-*+])[ \t]+/)?.[0] ?? "";
  const hasTextBefore = Boolean(rest.slice(list.length).trim());
  const indent = quote + (list ? " ".repeat(list.length) : rest.match(/^[ \t]*/)?.[0] ?? "");

  // A model may put its entire display formula on one line. Only leave
  // existing dollar math alone when both delimiters already have their own lines.
  if (multiline && !hasTextBefore && !after.trim() && /\n[ \t]*(?:>[ \t]*)*$/.test(body)) return;

  const sectionBreak = newline + quote.trimEnd() + newline + indent;
  const lines = body.split(/\r?\n/).map((line, index) =>
    index > 0 && quote && line.startsWith(quote) ? line.slice(quote.length) : line);
  const formula = lines.join("\n").trim().replace(/\n/g, newline + indent);
  if (!formula) return;
  return (hasTextBefore ? sectionBreak : "") + "$$" + newline + indent + formula +
    newline + indent + "$$" + (after.trim() ? sectionBreak : "");
}

export function normalizeMarkdownMath(source: string, recoverIncomplete = false) {
  const result: string[] = [];
  let end = 0;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  for (const match of source.matchAll(tokens)) {
    const [original, , , , multiline, compact, display, inline, unclosed] = match;
    const start = match.index;
    let replacement = original;
    if (inline?.trim()) replacement = "$" + inline.trim().replace(/\r?\n[ \t]*/g, " ") + "$";
    const formula = display ?? compact ?? multiline;
    if (formula?.trim()) replacement = displayLayout(source, start, start + original.length, formula, multiline !== undefined, newline) ?? original;
    // An open flow marker otherwise consumes the rest of the document as math.
    if (recoverIncomplete && unclosed) replacement = "\\$\\$";
    result.push(source.slice(end, start), replacement);
    end = start + original.length;
  }
  return result.join("") + source.slice(end);
}
