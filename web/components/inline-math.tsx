import { memo } from "react";
import katex from "katex";
import { labelParts } from "@/lib/markdown-math";

/** Only KaTeX's restricted output can create HTML. All surrounding text stays ordinary React text. */
export const InlineMath = memo(function InlineMath({text, compact = false}: { text: string; compact?: boolean }) {
  if (!/[$\\]/.test(text)) return text;
  const parts = labelParts(text);
  return <>{parts.map((part, index) => {
    if (!part.math) return part.text;
    // Tiny, single-line nodes show the descriptive name instead of half of
    // a trailing equation. The full expression remains in the directory and inspector.
    if (compact && index === parts.length - 1 && part.text.length > 12 &&
        parts.some(item => !item.math && item.text.trim().length >= 4)) return "…";
    try {
      const html = katex.renderToString(part.text, {
        displayMode: false, trust: false, strict: "ignore", throwOnError: true, maxExpand: 200, maxSize: 20,
      });
      return <span key={index} className="wb-inline-math" dangerouslySetInnerHTML={{__html: html}}/>;
    } catch {
      return <span key={index}>{part.text}</span>;
    }
  })}</>;
});
