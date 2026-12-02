import katex from "katex";

export function renderFormula(source: string) {
  const content = source.trim().replace(/^\$\$([\s\S]*)\$\$$|^\$([\s\S]*)\$$|^\\\[([\s\S]*)\\\]$|^\\\(([\s\S]*)\\\)$/, "$1$2$3$4");
  try {
    return katex.renderToString(content, { displayMode: true, trust: false, maxExpand: 200, maxSize: 20 });
  } catch {
    return null;
  }
}

export function MathPreview({ source }: { source: string }) {
  if (!source.trim()) return null;
  const html = renderFormula(source);
  return html === null ? (
    <div className="formula-error" role="status">
      <span>公式暂时无法预览，请检查 LaTeX 格式。</span>
      <code>{source}</code>
    </div>
  ) : (
    <div className="formula-preview" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
