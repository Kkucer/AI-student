// Match Markdown code before math and keep escaped dollar signs inside formulas.
const tokens = /^ {0,3}(\x60{3,})(?!\x60)[^\r\n]*\r?\n[\s\S]*?(?:^ {0,3}\1\x60*[ \t]*(?=\r?$)|(?![\s\S]))|^ {0,3}(~{3,})(?!~)[^\r\n]*\r?\n[\s\S]*?(?:^ {0,3}\2~*[ \t]*(?=\r?$)|(?![\s\S]))|(?<![\\\x60])(\x60+)(?!\x60)[\s\S]*?(?<!\x60)\3(?!\x60)|(?<![\\$])\$\$(?!\$)([ \t]*\r?\n(?:(?!\r?\n[ \t]*\r?\n)(?:\\[^\r\n]|[^$\\]))+?)\$\$(?=[ \t]*\r?$)|(?<![\\$])\$\$(?!\$)((?:\\[^\r\n]|[^$\\\r\n])+?)\$\$(?!\$)|(?<![\\$])\$(?![\s$])(?:\\[^\r\n]|[^$\x60\\\r\n])+?(?<!\s)\$(?!\$)|(?<!\\)\\\[((?:(?!\n[ \t]*\r?\n)[\s\S])*?)(?<!\\)\\\]|(?<!\\)\\\(((?:(?!\n[ \t]*\r?\n)[\s\S])*?)(?<!\\)\\\)|(?<![\\$])(\$\$)(?!\$)/gm;

// Some replies contain the two characters "\n" around display math. Only
// unwrap a matched pair: a global replacement would corrupt \ne, \nu, etc.
function displayBody(body:string) {
  const wrapped = /^\s*(?:\\r)?\\n([\s\S]+?)(?<!\\)(?:\\r)?\\n\s*$/.exec(body);
  return wrapped?.[1].trim() || body;
}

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
    if (formula?.trim()) {
      const body=displayBody(formula);
      replacement = displayLayout(source, start, start + original.length, body, multiline !== undefined && body===formula, newline) ?? original;
    }
    // An open flow marker otherwise consumes the rest of the document as math.
    if (recoverIncomplete && unclosed) replacement = "\\$\\$";
    result.push(source.slice(end, start), replacement);
    end = start + original.length;
  }
  return result.join("") + source.slice(end);
}

/** Titles may contain several formulas, but must remain phrasing content inside headings and buttons. */
export function labelParts(source:string) {
  const parts: Array<{text:string; math:boolean}> = [];
  let end=0;
  function plain(text:string) {
    if (text) parts.push({text:text.replace(/\\\$/g,"$"),math:false});
  }
  for (const match of source.matchAll(tokens)) {
    const [raw, , , , multiline, compact, display, inline, unclosed]=match;
    if (unclosed || (!raw.startsWith("$") && display === undefined && inline === undefined)) continue;
    const block=display ?? compact ?? multiline;
    const tex=(block===undefined ? inline ?? raw.slice(1,-1) : displayBody(block)).trim();
    if (!tex) continue;
    plain(source.slice(end,match.index));
    parts.push({text:tex,math:true});
    end=match.index+raw.length;
  }
  plain(source.slice(end));
  return parts;
}

export function labelText(source:string) {
  return labelParts(source).map(part=>part.math ? part.text.replace(/\\([a-zA-Z]+)/g,"$1") : part.text).join("");
}

/** Map the rendered formulas back to the exact input, including the original delimiters. */
export function mathRanges(source:string) {
  return Array.from(source.matchAll(tokens)).flatMap(match=>{
    const [raw, , , , multiline, compact, display, inline, unclosed]=match;
    if(unclosed || (!raw.startsWith("$") && display===undefined && inline===undefined))return [];
    const block=display ?? compact ?? multiline;
    const tex=(block===undefined ? inline ?? raw.slice(1,-1) : displayBody(block)).trim();
    return tex ? [{start:match.index,end:match.index+raw.length,tex,display:display!==undefined||compact!==undefined||multiline!==undefined}] : [];
  });
}

/** Hold only the unfinished formula while streaming. Closed math, code and
 * escaped delimiters retain their exact source positions. */
export function streamingMarkdown(source:string){
  let cursor=0;
  for(const match of source.matchAll(tokens)){
    if(!match[8])cursor=match.index+match[0].length;
  }
  const suffix=source.slice(cursor);
  const open=/(?<![\\$])\${1,2}(?!\$)|(?<!\\)\\[[(]/.exec(suffix);
  if(!open)return source;
  const tail=suffix.slice(open.index+open[0].length);
  if(/\n\s*\n/.test(tail) || (open[0]==="$" && /\n/.test(tail)))return source;
  return source.slice(0,cursor+open.index);
}

/** Close an in-progress delimiter for display only. Never modify the stored source. */
export function liveMathSource(source:string){
  const end=source.trimEnd();
  // Ignore delimiters already paired, escaped or inside code.
  let cursor=0;
  for(const match of end.matchAll(tokens)){
    if(!match[8])cursor=match.index+match[0].length;
  }
  const suffix=end.slice(cursor);
  const opening=/(?<![\\$])(\${1,2})(?!\$)|(?<!\\)\\([[(])/g.exec(suffix);
  if(!opening || !suffix.slice(opening.index+opening[0].length).trim())return source;
  const close=opening[1] || (opening[2]==="(" ? "\\)" : "\\]");
  const last=suffix.slice(opening.index+opening[0].length);
  if((close==="$" && /[\r\n]/.test(last)) || last.includes(close))return source;
  return end+close;
}
