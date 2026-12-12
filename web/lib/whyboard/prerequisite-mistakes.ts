import { normalizeMarkdownMath } from "../markdown-math";
import type { AtlasCandidate } from "../knowledge-atlas/placement";
import { equationKey, notation } from "./equations";
import { hasOnly, isRecord, readable } from "./validation";

export type PrerequisiteMistake = {
  topicId: string;
  quote: string;
  feedback: string;
  prompt: string;
  reference: string;
};

const fields = {topicId:200,quote:600,feedback:600,prompt:600,reference:600} as const;
const keys = Object.keys(fields);
export const prerequisiteMistakeSchema = {type:"array",items:{
  type:"object",additionalProperties:false,required:keys,
  properties:Object.fromEntries(keys.map(key=>[key,{type:"string"}])),
}};

export const prerequisiteInstructions = "prerequisites 是当前知识点在知识图谱中已有的前置知识。仅在学生的原文明确用错其中某项知识的定义、规则或成立条件时，在 prerequisiteMistakes 记录同一个前置知识点的一处错因。每项必须使用列表中的 id 填入 topicId，quote 必须逐字摘自作答，feedback 说明错法，prompt 提一个独立检验该前置知识的短问题，reference 写出参考答案。漏写、只提到、引用后否定、不确定、当前题特有的计算或结论错误都不能推定为前置知识错误。只有本次核对未通过且确有证据才返回条目，否则返回空数组。";

export function readPrerequisiteMistakes(
  input: unknown, submitted: string, prerequisites: readonly Pick<AtlasCandidate,"id">[],
): PrerequisiteMistake[] {
  if (!Array.isArray(input)) return [];
  const available = new Set(prerequisites.map(topic=>topic.id));
  const issues: PrerequisiteMistake[] = [];
  for (const value of input) {
    if (!isRecord(value) || !hasOnly(value,keys) || !readable(value.topicId,fields.topicId) ||
        !available.has(value.topicId) || !readable(value.quote,fields.quote) || !submitted.includes(value.quote) ||
        !readable(value.feedback,fields.feedback) || !readable(value.prompt,fields.prompt) || !readable(value.reference,fields.reference)) continue;
    issues.push({topicId:value.topicId,quote:value.quote,
      feedback:normalizeMarkdownMath(value.feedback.trim(),true),
      prompt:normalizeMarkdownMath(value.prompt.trim(),true),
      reference:normalizeMarkdownMath(value.reference.trim(),true),
    });
    available.delete(value.topicId);
  }
  return issues;
}

export const crossProductOrder = {
  prompt: "如果 $\\mathbf e_x\\times\\mathbf e_y=\\mathbf e_z$，交换前两个基矢后，结果指向哪个方向？",
  reference: "结果指向 z 轴负方向。叉积的两个因子互换后，结果取反。",
};

export function reversedCrossProduct(quote: string, feedback: string): PrerequisiteMistake {
  return {topicId:"cross-product",quote,feedback,...crossProductOrder};
}

export function localPrerequisiteMistakes(topicId: string, submitted: string): PrerequisiteMistake[] {
  const quote = submitted.trim();
  if (quote.length > fields.quote) return [];
  const equation = notation(quote,true).trim().replace(/[。.!！]$/,"");
  // Attribute standalone, unambiguous equations. A formula quoted in prose can be a counterexample.
  const known = topicId==="angular-momentum" ? ["L=p×r","dL/dt=F×r","τ=F×r"] : topicId==="torque" ? ["τ=F×r"] : [];
  if (equation.split("=").length===2 && known.some(wrong=>equationKey(equation,true)===equationKey(wrong,true))) {
    return [reversedCrossProduct(quote,"交换叉积的两个因子会使结果取反。这里位矢应放在叉号左边。")];
  }
  return [];
}
