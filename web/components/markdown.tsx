import katex from "katex";

const token = (index: number) => "\u0000" + index + "\u0000";
const tokenPattern = /\u0000(\d+)\u0000/g;

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function math(source: string, display: boolean) {
  try {
    return katex.renderToString(source.trim(), { displayMode: display, trust: false, maxExpand: 200, maxSize: 20, throwOnError: true });
  } catch {
    return `<code class="formula-error-inline">${escapeHtml((display ? "$$" : "$") + source + (display ? "$$" : "$"))}</code>`;
  }
}

/** 渲染一段公式。失败时返回 KaTeX 的错误说明，供书写时即时提示。 */
export function tryMath(source: string, display: boolean): { html: string; error?: undefined } | { html?: undefined; error: string } {
  try {
    return { html: katex.renderToString(source.trim(), { displayMode: display, trust: false, maxExpand: 200, maxSize: 20, throwOnError: true }) };
  } catch (error) {
    return { error: (error instanceof Error ? error.message : "无法渲染").replace(/^KaTeX parse error:\s*/, "").slice(0, 160) };
  }
}

function inline(text: string) {
  return escapeHtml(text)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
}

export type MarkdownMark = { id: string; quote: string; asked?: boolean };

/**
 * 小型 Markdown 渲染器：标题、列表、引用、粗体、斜体、行内代码，以及用 $ 或 $$ 包裹的 LaTeX。
 * 所有文本先转义，公式交给 KaTeX（trust 关闭），因此不会注入 HTML。
 * 每个非空行单独成块，便于把标黄对应到具体的一行。
 */
export function renderMarkdown(source: string, marks: MarkdownMark[] = []) {
  const raws: string[] = [];
  const htmls: string[] = [];
  const keep = (raw: string, html: string) => {
    raws.push(raw);
    htmls.push(html);
    return token(raws.length - 1);
  };
  const tokenized = source
    .replace(/\$\$([\s\S]+?)\$\$/g, (raw, body: string) => keep(raw, math(body, true)))
    .replace(/\$([^$\n]+?)\$/g, (raw, body: string) => keep(raw, math(body, false)));
  const restoreRaw = (text: string) => text.replace(tokenPattern, (_, index) => raws[Number(index)]);

  const blocks: string[] = [];
  for (const line of tokenized.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const raw = restoreRaw(line);
    const plain = raw.replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)、]\s+|>\s*)/, "").trim();
    const mark = marks.find(item => plain.includes(item.quote) || raw.includes(item.quote));
    const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s{0,3}[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s{0,3}(\d+)[.)、]\s+(.*)$/.exec(line);
    const quote = /^\s{0,3}>\s?(.*)$/.exec(line);
    const body = (text: string) => inline(text).replace(tokenPattern, (_, index) => htmls[Number(index)]);
    let html: string;
    if (heading) html = `<h${heading[1].length + 1} class="md-heading">${body(heading[2])}</h${heading[1].length + 1}>`;
    else if (bullet) html = `<p class="md-item"><span class="md-bullet" aria-hidden="true">•</span>${body(bullet[1])}</p>`;
    else if (numbered) html = `<p class="md-item"><span class="md-bullet" aria-hidden="true">${numbered[1]}.</span>${body(numbered[2])}</p>`;
    else if (quote) html = `<blockquote>${body(quote[1])}</blockquote>`;
    else html = `<p>${body(line.trim())}</p>`;
    blocks.push(mark
      ? `<div class="note-mark${mark.asked ? " is-asked" : ""}" data-mark="${escapeHtml(mark.id)}">${html}</div>`
      : html);
  }
  return blocks.join("");
}

export function MarkdownView({ source, marks, className }: { source: string; marks?: MarkdownMark[]; className?: string }) {
  if (!source.trim()) return null;
  return <div className={"markdown-view" + (className ? " " + className : "")} dangerouslySetInnerHTML={{ __html: renderMarkdown(source, marks) }} />;
}
