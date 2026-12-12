import { normalizeMarkdownMath } from "../markdown-math";

export function normalizeExamMath(source:string) {
  return normalizeMarkdownMath(source,true);
}
