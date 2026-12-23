import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { normalizeMarkdownMath } from "@/lib/markdown-math";

/** Text and math share one parser, so code fences and escaped dollar signs remain literal. */
export const MarkdownView=memo(function MarkdownView({source, className = ""}: {source: string; className?: string}) {
  return <div className={`markdown-view ${className}`}>
    <Markdown skipHtml remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[[rehypeKatex, {trust:false, maxExpand:200, maxSize:20, strict:"ignore", errorColor:"#ffbcaa"}]]}
      disallowedElements={["img"]} components={{ a: ({children, href}) => <a href={href} rel="noopener noreferrer" target="_blank">{children}</a> }}>
      {normalizeMarkdownMath(source, true)}
    </Markdown>
  </div>;
});
