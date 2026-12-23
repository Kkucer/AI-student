"use client";

import { useDeferredValue } from "react";
import { MarkdownView } from "@/components/markdown";
import { liveMathSource, mathRanges } from "@/lib/markdown-math";
import "./editor.css";

/** Local preview only. The composer continues to send the original Markdown. */
export function MathPreview({value}:{value:string}){
  const text=useDeferredValue(value);
  if(!value.trim() || !/[$]|\\[[(]/.test(text))return null;
  const source=liveMathSource(text);
  if(!mathRanges(source).length)return null;
  return <div className="wb-math-preview" aria-label="公式预览"><MarkdownView source={source}/></div>;
}
