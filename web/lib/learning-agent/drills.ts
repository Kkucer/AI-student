import { getTopic } from "../knowledge-atlas/topics";
import { evidence, equationKey } from "../whyboard/equations";
import { asksAboutHistory } from "../whyboard/memory";
import { lessons } from "../whyboard/lessons";
import { crossProductOrder, localPrerequisiteMistakes, type PrerequisiteMistake } from "../whyboard/prerequisite-mistakes";
import type { ExampleId } from "../whyboard/examples";
import { latestMistake, type LearningEvent, type RecallQuality, type TopicMemory } from "./state";

export type Drill = {key:string;prompt:string;focus:string};
export type ReviewResult = {passed:boolean;feedback:string;reference:string;quality?:RecallQuality;prerequisiteMistakes?:PrerequisiteMistake[]};
interface Rule extends Drill {
  reference:string;
  matches:RegExp;
  equations?:string[];
  accepted?:string[];
  numeric?:number;
  vector?:boolean;
  statement?:RegExp;
}
const stepQuestions: Record<ExampleId,Record<string,[string,RegExp]>> = {
  "angular-momentum": {
    definition:["关于固定点 O，位矢为 r、动量为 p。请用一个等式写出角动量，保留叉积次序。",/定义|叉乘的?顺序|叉积次序|反向|p\s*[×x]\s*r/i],
    product:["给 L = r × p 求时间导数。用 v 表示位矢的变化率，写出等式右边的两项。",/乘积|求导法则|两个因子/],
    parallel:["经典质点的速度与动量平行。请用一个等式写出这两者的叉积。",/平行|速度与动量|消去速度/],
    "torque-rate":["在惯性系中取固定点 O。角动量的变化率与合外力矩满足哪个等式？",/力矩|变化率/],
    impulse:["合外力矩随时间变化。请写出角冲量与角动量增量的关系式。",/角冲量|积分|积累/],
    component:["在右手坐标系中，写出 L 的 z 分量与 x、y、pₓ、pᵧ 的关系式。",/分量|xp_y/],
    "component-rate":["已知合力的两个分量 Fₓ、Fᵧ。L 的 z 分量的时间导数等于什么？",/配对分量|速度项/],
  },
  "geometric-series": {
    series:["首项是 a₁、公比是 q。把有限和 Sₙ 展开到第 n 项。",/展开|通项|指数/],
    shift:["把等比数列的有限和 Sₙ 乘以 q 后，写出首、末两端在内的和式。",/错开|错位|同乘/],
    difference:["不用从头求和。写出 Sₙ 与 qSₙ 相减、抵消中间项后得到的等式。",/抵消|相减|中间项/],
    quotient:["公比 q ≠ 1，首项为 a₁。写出前 n 项和 Sₙ。",/分式|解出|商式/],
    equal:["当 q = 1 时，有限和 Sₙ 应怎样用 n 和 a₁ 表示？",/公比.{0,4}[1一]|q\s*=\s*1|分母|为零/],
    telescope:["不用错位相减。怎样把 (1−q)aₖ 写成相邻两项的差？",/逐项|裂项|相邻/],
    endpoints:["对相邻项之差逐项求和后，只留下两个端点。请写出结果。",/端点|相邻差/],
  },
  "simple-harmonic": {
    restoring:["理想弹簧向右伸长 x，取向右为正方向。弹性回复力与 x 满足哪个等式？",/负号|回复力|胡克|方向/],
    motion:["无阻尼弹簧振子质量为 m，劲度系数为 k。用 x 的二阶导数写出运动方程。",/二阶|运动方程|加速度/],
    frequency:["已知质量 m 和劲度系数 k，写出理想弹簧振子的角频率或角频率平方。",/频率|根号|劲度/],
    displacement:["角频率为 ω。用振幅和初相位写出简谐振动的位移通解。",/相位|振幅|通解|初始/],
  },
};
function lessonRules(topicId:ExampleId):Rule[] {
  const lesson = lessons[topicId];
  return [...lesson.steps,...(lesson.alternative?.steps || [])].map(step=>({key:`${topicId}/${step.id}`,prompt:stepQuestions[topicId][step.id][0],focus:step.title,
    reference:step.result,matches:stepQuestions[topicId][step.id][1],equations:step.equations,vector:topicId==="angular-momentum",statement:step.statement}));
}
function card(topicId:string,focus:string,prompt:string,reference:string,options:Partial<Rule>):Rule {
  return {key:`${topicId}/recall`,focus,prompt,reference,matches: /$^/, ...options};
}
const fundamentals:Record<string,Rule[]> = {
  vectors:[card("vectors","向量的模","某位移向量的两个垂直分量分别是 3 m 和 4 m。位移大小是多少米？请填数值。","两个垂直分量合成的大小是 $\\sqrt{3^2+4^2}=5$ 米。",{numeric:5})],
  "cross-product":[card("cross-product","右手定则","在右手直角坐标系中，x 轴正方向的单位向量叉乘 y 轴正方向的单位向量，结果指向哪一轴的哪个方向？","结果指向 z 轴正方向。交换两个因子，结果方向相反。",{accepted:["z轴正方向","z轴正向","正z轴","沿z轴正方向","+z","+z轴","z正向"]}),
    card("cross-product","交换叉积因子的次序",crossProductOrder.prompt,crossProductOrder.reference,
      {key:"cross-product/order",accepted:["z轴负方向","z轴负向","负z轴","沿z轴负方向","-z","-z轴","z负向","反方向","相反方向"]})],
  momentum:[card("momentum","动量与速度","经典质点的质量为 m、速度为 v。用等式写出动量。","经典质点的动量为 $\\mathbf p=m\\mathbf v$。",{equations:["p=mv","p=vm","v=p/m"]})],
  torque:[card("torque","力矩的方向","位置矢量从固定点 O 指向力的作用点。请用 r 和 F 写出力矩 τ 的定义。","$\\boldsymbol\\tau_O=\\mathbf r\\times\\mathbf F$。力臂的位矢位于叉号左边。",{equations:["τ=r×F","τ=-(F×r)"],vector:true})],
  derivative:[card("derivative","瞬时变化率","位移为 x(t)。用时间导数写出瞬时速度 v 的定义。","瞬时速度是位移的时间导数，$v=dx/dt$。",{equations:["v=dx/dt","v=x'","v(t)=x'(t)"]})],
  "hookes-law":[card("hookes-law","回复力的符号","取伸长方向为正，形变量为 x。在线性弹性范围内，写出弹簧对物体的回复力。","$F=-kx$。负号指回复力朝着平衡位置。",{equations:["F=-kx","F=-xk"]})],
  "angular-frequency":[card("angular-frequency","周期与角频率","一个简谐振子的周期为 T。请写出角频率 ω 与 T 的关系。","一个周期相位增加 $2\\pi$，所以 $\\omega=2\\pi/T$。",{equations:["ω=2pi/T","ω=2π/T","T=2pi/ω","T=2π/ω"],accepted:["ω=2π/t","t=2π/ω"]})],
  sequence:[card("sequence","按序号取项","给定数列的通项 aₙ = 2n + 1，从 n = 1 起编号。第 4 项等于多少？请填数值。","将 $n=4$ 代入通项，得到 $a_4=9$。",{numeric:9})],
  "common-ratio":[card("common-ratio","相邻两项之比","数列 2，−6，18，−54 的公比是多少？请填数值。","用后一项除以前一项，得到 $q=-6/2=-3$。",{numeric:-3})],
  "index-shift":[card("index-shift","错位相减的端点","若 S = 1 + q + ⋯ + qⁿ⁻¹，把 qS 从 S 中减去，写出含 S 的等式。","相同的中间项抵消，留下 $(1-q)S=1-q^n$。",{equations:["S-qS=1-q^n","(1-q)S=1-q^n","S(1-q)=1-q^n"]})],
};
const angularChecks:Rule[] = [
  card("angular-momentum", "角动量的类型", "质点关于固定点的角动量，需要大小和方向才能确定。它是标量还是向量？", "角动量是向量（矢量），其方向由位矢与动量的叉积确定。", {key:"angular-momentum/vector",matches:/标量|矢量性质|只有大小/,accepted:["矢量","向量","是矢量","是向量","角动量是矢量","角动量是向量","角动量是一个向量","需要大小和方向的矢量"]}),
  card("angular-momentum", "角动量守恒的条件", "相对于同一惯性系固定点，如果一段时间内合外力矩始终为零，角动量的变化量是多少？可直接填写数值。", "合外力矩的时间积分为零，因此 $\\Delta\\mathbf L_O=\\mathbf 0$。角动量的大小和方向都保持不变。", {key:"angular-momentum/conservation",matches:/守恒|力矩.{0,5}(?:等于零|为零|=0)/,numeric:0}),
  card("angular-momentum", "固定参考点", "在惯性系中取固定点 O，质点相对 O 的位矢为 r。写出位矢对时间的导数与质点速度 v 的关系。", "因为参考点在惯性系中固定，有 $d\\mathbf r/dt=\\mathbf v$。", {key:"angular-momentum/origin",matches:/惯性|固定参考点|为什么取.*固定点|移动的?点/,equations:["dr/dt=v"]}),
];
const lessonIds:ExampleId[]=["angular-momentum","geometric-series","simple-harmonic"];
const cards = new Map<string,Rule[]>(Object.entries(fundamentals));
for (const id of lessonIds) cards.set(id, id==="angular-momentum" ? [...angularChecks,...lessonRules(id)] : lessonRules(id));
const defaultKey:Record<string,string>={"angular-momentum":"torque-rate","geometric-series":"equal","simple-harmonic":"restoring"};
export const localTopic = (id:string) => cards.has(getTopic(id)?.id ?? id);

// Clear only the evidence a successful, independent review actually checked.
export function focusEvent(topic:TopicMemory): LearningEvent | undefined {
  const active:LearningEvent[]=[];
  const reviewed = new Set<string>();
  const reviewedSteps = new Set<string>();
  const corrected = new Set<string>();
  for (const e of [...topic.events].reverse()) {
    const step = e.stepId ? JSON.stringify([e.sessionId ?? "", e.stepId]) : undefined;
    if (e.kind==="exam-corrected") {
      if (e.reviewOf) corrected.add(e.reviewOf);
      continue;
    }
    if (e.kind==="review-pass" && !e.assisted) {
      if (e.reviewOf) reviewed.add(e.reviewOf);
      if (step) reviewedSteps.add(step);
      continue;
    }
    if (e.kind==="exam-mistake") {
      if (!corrected.has(e.id)) active.push(e);
      continue;
    }
    if (reviewed.has(e.id) || (e.reviewOf && reviewed.has(e.reviewOf))) continue;
    if (step && reviewedSteps.has(step) && e.kind!=="question") continue;
    if (e.kind==="question" && asksAboutHistory(e.detail ?? "")) continue;
    active.push(e);
  }
  return latestMistake(active) ?? active.find(e=>e.kind==="hint" || (e.kind==="solution" && e.stepId))
    ?? active.find(e=>e.kind==="question") ?? active.find(e=>!!e.reviewPrompt && e.kind!=="review-pass");
}
export function chooseDrill(topicId:string, focus?: Pick<LearningEvent,"detail"|"evidence"|"reviewPrompt"|"reviewAnswer"|"stepId"|"stepTitle"> & {kind?:LearningEvent["kind"]}, advance=0):Drill | null {
  const id=getTopic(topicId)?.id ?? topicId;
  const options=cards.get(id);
  if (!options?.length) return null;
  const clue = [focus?.detail,focus?.evidence,focus?.reviewPrompt,focus?.reviewAnswer].filter(Boolean).join(" ");
  const questionMatch = focus?.kind==="question" ? options.find(rule=>rule.matches.test(focus.detail ?? "")) : undefined;
  const choice = options.find(rule=>rule.prompt===focus?.reviewPrompt) ?? questionMatch
    ?? options.find(rule=>rule.key===`${id}/${focus?.stepId}`)
    ?? options.find(rule=>focus?.stepTitle===rule.focus || focus?.detail?.includes(rule.focus))
    ?? options.find(rule=>rule.matches.test(clue));
  const first = options.findIndex(rule=>rule.key.endsWith("/"+defaultKey[id]));
  const next = choice ?? options[(Math.max(0,first)+advance)%options.length];
  return {key:next.key,focus:next.focus,prompt:next.prompt};
}
const shortAnswer = (value:string) => value.normalize("NFKC").toLowerCase().replace(/\$|\s/g,"").replace(/[−–]/g,"-").replace(/\\pi/g,"π").replace(/\\omega/g,"ω").replace(/[。！!.，,]+$/g,"");
function correct(rule:Rule,input:string) {
  const text=shortAnswer(input);
  if (rule.numeric!==undefined) {
    const value=text.replace(/^(?:公比|第4项|位移大小|答案)(?:是|为|等于)/,"").replace(/^(?:q|a_?4|r)=/,"").replace(/(?:米|m)$/i,"");
    return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number(value)===rule.numeric;
  }
  if (rule.accepted?.some(value=>shortAnswer(value)===text)) return true;
  if (!rule.equations) return false;
  const response=evidence(input.replace(/\\pi|π/g,"pi"),rule.vector);
  if (response.invalid || /不确定|不知道|不是|不等于|也可能|或者|[?？]/.test(input)) return false;
  const allowed=new Set(rule.equations.map(eq=>equationKey(eq.replace(/π/g,"pi"),rule.vector)));
  if (response.pairs.size) return [...response.pairs].every(pair=>allowed.has(pair));
  return rule.statement?.test(input.replace(/\s/g,"")) ?? false;
}
export function gradeLocal(topicId:string,key:string,answer:string):ReviewResult | null {
  const rule=cards.get(getTopic(topicId)?.id ?? topicId)?.find(item=>item.key===key);
  if (!rule || !answer.trim() || answer.length>2000) return null;
  const passed=correct(rule,answer);
  const prerequisiteMistakes=!passed && rule.vector ? localPrerequisiteMistakes(getTopic(topicId)?.id ?? topicId,answer) : [];
  return {passed,reference:rule.reference,...(prerequisiteMistakes.length && {prerequisiteMistakes}),feedback:passed ? `你已能正确回答「${rule.focus}」。` : `再核对「${rule.focus}」。${rule.numeric!==undefined ? "请根据题目重新计算，用一个数值作答。" : rule.equations ? "可以直接写出本题要求的等式，再检查符号和方向。" : "可以按参考答案检查具体方向。"}`};
}
