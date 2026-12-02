import type { Assessment, PhysicalCheck, TutorHint } from "./tutor";
import { featuredLesson, type LessonId } from "./lessons";

export type Evidence = "force" | "substitution" | "integration";
type Reply = Assessment & { text: string };

export const demoFormula = String.raw`dW = F\,dx = ma\,dx = mv\,dv`;
export const demoQuestion = "为什么这里可以把 a dx 写成 v dv？";

function compact(text: string) {
  return text.toLowerCase().normalize("NFKC").replace(/\\(?:left|right|,|;|!|quad|cdot|times)|[\s{}$·×]/g, "");
}

export function identifyPoint(formula: string, ...texts: string[]): Evidence | undefined {
  const source = compact([formula, ...texts].join(" "));
  if (/a\\?dx|v\\?dv|换元/.test(source)) return "substitution";
  if (/积分|\\int/.test(source)) return "integration";
  if (/合力|质量恒定|质量不变|f=ma/.test(source)) return "force";
}

export function assessmentGap(formula: string, stepText: string, explanation: string, assessment: Pick<Assessment, "outcome" | "hint">) {
  if (assessment.outcome !== "needs-explanation") return undefined;
  if (assessment.hint === "assumptions") return "force";
  if (assessment.hint === "integration") return "integration";
  return identifyPoint(formula, stepText, explanation);
}

export function flawedPhysics(lessonId: LessonId, formula: string, explanation: string): PhysicalCheck | undefined {
  if (lessonId !== featuredLesson.id && lessonId !== "kinetic-energy") return;
  const equation = compact(formula);
  const source = compact(explanation);
  if (/mv(?:\^?2|\^\(2\))dv/.test(equation) ||
    /(?:madx|fdx|dw)=.*(?:=|^)vdv(?:[.,;，。]|$)/.test("=" + equation) ||
    /(?:^|=)(?:madx|fdx|dw)=vdv(?:[.,;，。]|$)/.test(equation) ||
    /(?:e_?k|deltae_?k)=(?:1\/2|\\t?frac12)?v\^2$/.test(equation)) return "dimension";
  if (/(?:^|=)(?:w|w_合|w_\\mathrm合)=(?:1\/2|\\t?frac12)?m(?:v_(?:i|0|初)\^2|v_(?:i|0)v_(?:f|末))$/.test(equation) ||
      /(?:从静止出发|初速(?:度)?为零|初速度为0|v_i=0).{0,25}(?:所以|就|则|因此)(?:合力|总|整个过程)?(?:做功|功)(?:为|等于)?[零0]/.test(source)) return "limit";
}

export function asksForAnswer(text: string) {
  return /(直接|先|标准).{0,10}(答案|推导|解法)|告诉我.{0,5}(答案|结果)|给我.{0,4}(标准答案|完整推导)/.test(compact(text));
}

const spatialProduct = String.raw`(?:\(?dv/dx\)?(?:v|\(?dx/dt\)?)|(?:v|\(?dx/dt\)?)\(?dv/dx\)?)`;
const chainEquality = new RegExp(String.raw`(?<![a-z0-9+*/^-])(?:(?:a|dv/dt)=${spatialProduct}|${spatialProduct}=(?:a|dv/dt))(?![a-z0-9+*/^-])`);

function explainsSubstitution(source: string) {
  const math = source.replace(/\\(?:mathrm|text)(d[txv]?)/g, "$1")
    .replace(/\\(?:frac|tfrac|dfrac)(d[xv])(d[tx])/g, "$1/$2");
  const assertions = math.split(/[。,;!?]/).filter(clause => !/不能(?:直接)?(?:写|说|认为)|并非|并不是|等式不成立/.test(clause));
  const proof = assertions.join("。");
  const displacement = /dx=vdt|vdt=dx|位移(?:的)?微分(?:是|为|等于|(?:可)?写成)vdt/.test(proof);
  const velocity = /dv=adt|adt=dv|速度(?:的)?微分(?:是|为|等于|(?:可)?写成)adt/.test(proof);
  const timeDerivatives = /v=dx\/dt|dx\/dt=v/.test(proof) && /a=dv\/dt|dv\/dt=a/.test(proof);
  const combinesDerivatives = /同一(?:个)?时间|等于avdt|乘以dt|相乘/.test(proof);
  const chainRule = /(?<![不非无])可(?:微|导|求导)/.test(proof) && chainEquality.test(proof);
  return (displacement && velocity) || (timeDerivatives && combinesDerivatives) || chainRule;
}

export function evaluate(lessonId: LessonId, formula: string, text: string, stepText: string): Reply {
  const source = compact(text);
  const equation = compact(formula);
  const result = (outcome: Reply["outcome"], reply: string, evidence: Evidence[] = [], hint: TutorHint = "justification"): Reply => ({
    outcome, text: reply, evidence, hint: outcome === "explained" ? "understood" : hint,
    ...(evidence.length || outcome === "explained" ? { quote: text.trim().slice(0, 240) } : {}),
  });

  if (asksForAnswer(text)) return result("needs-explanation", "你能先指出这一步用到了哪个定义吗？", [], "answer-request");
  const check = flawedPhysics(lessonId, formula, text);
  if (check) return {
    ...result("needs-explanation", check === "dimension"
      ? "请比较等号两侧的量纲，哪一项的质量因子或速度次数需要重新检查？"
      : "若物体从静止出发但末速度非零，你的式子会给出什么，和实际做功是否相符？", [], check),
    checks: [check],
  };
  if (lessonId !== featuredLesson.id) {
    const expected = {
      work: /夹角.{0,8}(余弦|cos|九十|90)|垂直|沿位移.{0,6}分量|点积|力和位移同向|力与位移同向/,
      "kinetic-energy": /速率.{0,5}平方|速度.{0,5}平方|倍.{0,6}(四|4)倍|v\^2/,
      "mechanical-energy": /只.{0,6}(重力|保守力|弹力).{0,3}做功|非保守力.{0,10}(为零|不做功)|无摩擦.{0,9}(重力|势能)/,
    }[lessonId];
    return expected.test(source)
      ? result("explained", "我听清楚了这一步的依据。")
      : result("needs-explanation", "你能用一个具体例子说明这一步成立的条件吗？", [], "example");
  }

  const evidence: Evidence[] = [];
  if (/质量恒定|质量不变|质量为常量/.test(source) && /合力.{0,10}(分量|方向)|沿.{0,8}(合力|力的分量)/.test(source)) {
    evidence.push("force");
  }
  if (/积分/.test(source) && /动能.{0,6}(差|变化|之差)|末动能.{0,6}初动能/.test(source) && /始末|初末|终点|初态|上下限/.test(source)) {
    evidence.push("integration");
  }
  const currentSubstitution = /a\\?dx|v\\?dv|ma.*dx|mv.*dv|换元/.test(equation + source + compact(stepText));
  if (currentSubstitution) {
    if (explainsSubstitution(source)) {
      return result("explained", "我明白这次换元的依据了。你可以继续讲下一步。", [...evidence, "substitution"]);
    }
    if (/单位(相同|相等|一样|一致)|量纲(相同|一致)/.test(source) && !/不足以|不代表|不能/.test(source)) {
      return result("needs-explanation", "单位相同就足以判断这两个量相等吗？", evidence, "units-alone");
    }
    return result("needs-explanation", demoQuestion, evidence, "substitution");
  }
  if (evidence.length) return result("explained", "这一步的理由我听明白了。你可以继续讲下一步。", evidence);
  return result("needs-explanation", "你能解释这一步用了哪个定义或条件吗？");
}
