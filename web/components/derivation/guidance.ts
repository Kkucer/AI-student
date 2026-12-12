import type { Step } from "@/lib/whyboard/types";

// Older browser sessions predate the separate result and method fields.
const oldMethods: Record<string, string> = {
  definition: "以固定点 O 为起点，将位矢写在叉号左边、动量写在右边。",
  parallel: "代入质点动量与速度的关系，消去两个平行向量的叉积。",
  difference: "用原和式减去乘以公比后的和式，抵消中间相同的各项。",
  quotient: "在公比不等于 1 的条件下，等式两侧同除以 $1-q$。",
  restoring: "取平衡点为原点，让回复力指向与位移相反的方向。",
};
export function methodFor(step: Step) {
  const hint = step.hint.trim();
  if (hint && !/[?？]|(?:为何|为什么|如何|能否|什么|哪(?:一|个|边|项)|是否)/.test(hint)) return hint;
  if (Object.hasOwn(oldMethods, step.id)) return oldMethods[step.id];
  const statements = hint.match(/[^。！？?!\n]+[。.!](?!\d)/g)?.filter(line => !/为何|为什么|如何|能否|什么|哪(?:一|个|边|项)|是否/.test(line));
  if (statements?.length) return statements.join("").trim();
  return /[?？]/.test(step.title) ? "列出本步的已知条件，再写出由这些条件得到的关系式。" : `从「${step.title}」入手，把所用条件写入等式。`;
}
export function conclusionFor(step: Step) {
  const conclusion = (step as Step & { conclusion?: string }).conclusion;
  if (typeof conclusion === "string" && conclusion.trim()) return conclusion.trim();
  const formulas = Array.from(step.result.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g), match => (match[1] ?? match[2]).trim());
  const equalities = formulas.filter(formula => /[=≠≤≥]|\\(?:leq|geq|ne|equiv|approx)\b/.test(formula));
  const selected = step.id === "definition" ? equalities[0] : equalities.at(-1);
  if (selected) return `$${selected}$`;
  const sentence = step.result.split(/[。\n]/).map(piece => piece.trim()).filter(Boolean).at(-1);
  return sentence && sentence.length <= 52 && !/^[将把令取代]|^[由于用]|^[由从].*[得再]/.test(sentence) ? sentence : "子结论已推出";
}
