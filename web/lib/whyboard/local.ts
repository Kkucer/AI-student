import { identifyConcept, startLocalConcept } from "./concepts";
import { lessonLinks } from "./concept-lessons";
import { asksAboutHistory, localReminder, recallMistake, withReminder } from "./memory";
import { EXAMPLES, type ExampleId } from "./examples";
import { equationKey, evidence, notation } from "./equations";
import { lessons, type Lesson } from "./lessons";
import { localPrerequisiteMistakes } from "./prerequisite-mistakes";
import { advance, branchReply, position, retry, writtenAnswer } from "./path";
import type { AskReply, AskRequest, CheckReply, CheckRequest, Plan, StartReply, Step, StudyMode } from "./types";
import { BoardError } from "./validation";

const configure = "这道题超出了本地示例。请在设置中配置模型，然后选择「联网模型」重新提交，或选择一道本地示例。";
const conceptCue = /是什么|什么是|什么意思|怎么理解|怎样理解|如何理解|概念理解|解释|直观|物理意义|几何意义|含义|区别|为什么|为何|wh(?:at|y)\b/i;
const deriveCue = /推导|推演|证明|推证|怎么推|如何推|求证|怎么求|如何求|derive|prove/i;
const topicCues: Record<ExampleId, RegExp> = {
  "angular-momentum": /角动量定理|角动量.*(?:力矩|角冲量|变化率)|(?:合外力矩|角冲量).*角动量|angular momentum theorem/i,
  "geometric-series": /等比(?:数列|级数).*(?:前.{0,5}项|和|求和)|(?:求和|有限和).*等比|geometric series/i,
  "simple-harmonic": /简谐(?:运动|振动).*(?:位移|通解|运动方程)|弹簧振子.*位移|(?:位移公式).*简谐|simple harmonic motion/i,
};
function publicStep({ id, title, hint, result, conclusion }: Step): Step { return { id, title, hint, result, conclusion }; }
function localPath(id: string) {
  const [base, offset, extra] = id.split(":");
  const example = EXAMPLES.find(candidate => candidate.id === base);
  if (!example || extra !== undefined) throw new BoardError(404, "找不到这个本地题目，请重新选择示例。");
  const lesson = lessons[example.id];
  let rules = lesson.steps;
  let join: string | undefined;
  if (offset !== undefined) {
    const alt = lesson.alternative;
    const start = Number(offset);
    const end = lesson.steps.findIndex(step => step.id === alt?.rejoin);
    if (!alt || !/^\d$/.test(offset) || start >= end) throw new BoardError(404, "找不到这个本地分支，请重新打开题目。");
    rules = [...lesson.steps.slice(0, start), ...alt.steps, ...lesson.steps.slice(end)];
    join = alt.rejoin;
  }
  const steps = rules.map(publicStep);
  const plan: Plan = { id, question: example.question, title: example.title, subject: example.subject, source: "local", steps,
    answer: writtenAnswer(steps, lesson.introduction), suggestions: [...lesson.suggestions], links:[...lessonLinks[base]] };
  return { plan, rules, lesson, base: example.id, join };
}

export function startLocal(question: string, mode: StudyMode = "auto", memory?: string): StartReply {
  const text = question.trim();
  const exact = EXAMPLES.find(example => example.id === text || example.title === text || example.question === text);
  const concept = identifyConcept(text);
  const derivation = deriveCue.test(text);
  const readConcept = mode === "concept" || (mode === "auto" && !exact && !derivation && (conceptCue.test(text) || Boolean(concept)));
  if (readConcept) {
    if (!concept) throw new BoardError(422, configure);
    return startLocalConcept(text, concept, memory);
  }
  const target = text.match(/(?:推导|证明|推演|推证|求证|导出|求出)(?:一下|出)?([^？，。！？?.,!;；]*)/)?.[1]?.trim();
  const topic = exact ?? EXAMPLES.find(example => topicCues[example.id].test(text) &&
    (!target || topicCues[example.id].test(target) || /^(?:过程|公式|一下|它|这个公式|出来|的)?$/.test(target))) ??
    (mode === "derivation" && !derivation && EXAMPLES.find(example => example.id === concept));
  if (!topic || (!exact && /无限|无穷|阻尼|强迫|相对论|变质量|数值|已知|求\w*第\d+项/.test(text))) throw new BoardError(422, configure);
  const {plan} = localPath(topic.id);
  if (localReminder(topic.id,memory)) plan.suggestions = ["我上次在哪里需要多检查一步？", ...plan.suggestions];
  return {kind:"derivation",plan};
}

const auxiliary: Record<ExampleId, string[]> = {
  "angular-momentum": ["p=mv", "v=dr/dt", "dp/dt=F", "τ=r×F", "v×(mv)=0", "v×v=0", "vxpy-vypx=0", "τ_z=xF_y-yF_x", "ΔL=L(t_2)-L(t_1)"],
  "geometric-series": ["q=1", "ak=a1q^(k-1)", "a(k+1)=qak", "a(n+1)=a1q^n"],
  "simple-harmonic": ["F=ma", "a=x''", "x=0", "t=0", "x0=Acos(φ)", "v0=-Aωsin(φ)"],
};
function ruleIndex(base: ExampleId, lesson: Lesson) {
  const key = (formula: string) => equationKey(formula, base === "angular-momentum");
  const all = [...lesson.steps, ...(lesson.alternative?.steps ?? [])];
  const byId = new Map(all.map(step => [step.id, new Set(step.equations.map(key))]));
  // A chain A=B=C also supplies B=C when both forms are independently known to equal A.
  const sides = new Map<string, Set<string>>();
  const known = new Set<string>();
  for (const equation of [...all.flatMap(step => step.equations), ...auxiliary[base]]) {
    const [a, b] = key(equation).split("=");
    known.add(key(equation));
    const aGroup = sides.get(a) ?? new Set<string>();
    aGroup.add(b); sides.set(a, aGroup);
    const bGroup = sides.get(b) ?? new Set<string>();
    bGroup.add(a); sides.set(b, bGroup);
  }
  for (const group of sides.values()) {
    for (const a of group) for (const b of group) if (a !== b) known.add(key(`${a}=${b}`));
  }
  return { byId, known };
}
const indices = new Map(EXAMPLES.map(({ id }) => [id, ruleIndex(id, lessons[id])]));

export function checkLocal(request: CheckRequest): CheckReply {
  const response = evaluateLocal(request);
  if (response.verdict === "retry") {
    const topicId=request.planId.split(":")[0];
    response.message=withReminder(response.message,topicId,request.memory);
    const prerequisiteMistakes=localPrerequisiteMistakes(topicId,request.text);
    if (prerequisiteMistakes.length) response.prerequisiteMistakes=prerequisiteMistakes;
  }
  return response;
}

function evaluateLocal({ planId, stepId, text }: CheckRequest): CheckReply {
  const { plan, rules, base, lesson, join } = localPath(planId);
  const current = position(plan, stepId);
  const answer = evidence(text, base === "angular-momentum");
  const index = indices.get(base)!;
  if (base === "angular-momentum") {
    const has = (equation: string) => answer.pairs.has(equationKey(equation, true));
    if (has("L=p×r") || has("dL/dt=F×r") || has("τ=F×r")) {
      return retry(stepId, "请核对叉乘的顺序。两个因子交换后，所得矢量方向相反。关于 O 的位矢应放在左边。");
    }
    if (has("L=r·p") || has("L=rp")) return retry(stepId, "请核对运算符。角动量是矢量，要用叉积并保留因子的次序。");
  }
  if (base === "geometric-series" && answer.pairs.has(equationKey("q=1")) &&
      [...answer.pairs].some(key => index.byId.get("quotient")?.has(key)) && !/q≠1|否则|其[他余]/.test(notation(text))) {
    return retry(stepId, "公比等于 1 时，分母也等于 0。请先说明商式的适用条件，再单独讨论这一种情形。");
  }
  const valid = !answer.invalid && [...answer.pairs].every(key => index.known.has(key));
  function matches(rule: Lesson["steps"][number]) {
    return valid && ([...answer.pairs].some(key => index.byId.get(rule.id)?.has(key)) || rule.statement?.test(text.replace(/\s/g, "")));
  }
  const alt = lesson.alternative;
  if (!join && alt && current < rules.findIndex(step => step.id === alt.rejoin) && matches(alt.steps[0])) {
    const path = localPath(`${base}:${current}`);
    return branchReply(path.plan, current, alt.rejoin, `你选用了${alt.name}。沿这条路线继续，看看它在哪里接回原来的推导。`);
  }
  let target = -1;
  for (let i = current; i < rules.length; i++) {
    const step = rules[i];
    if (step.id === "equal" && i !== current && !(target === i - 1 && answer.pairs.has(equationKey("q=1")))) continue;
    if (matches(step)) target = i;
  }
  if (target >= current) return advance(plan, current, target, join ? [join] : []);
  const earlier = rules.slice(0, current).some(matches);
  return retry(stepId, earlier ? `这确实是前面得到的结论。接下来：${rules[current].hint}` : `这一步还需要核对。${rules[current].hint}`);
}

export function askLocal(request: AskRequest): AskReply {
  const reply = answerLocal(request);
  const topic = request.planId.split(":")[0];
  return {kind:"answer",message:asksAboutHistory(request.question) ? recallMistake(topic,request.memory) : withReminder(reply.message,topic,request.memory)};
}

function answerLocal(request: AskRequest): AskReply {
  const { plan, lesson, base } = localPath(request.planId);
  const step = request.stepId ? plan.steps[position(plan, request.stepId)] : plan.steps[0];
  if (request.draft) {
    const check = checkLocal({ action: "check", planId: plan.id, stepId: step.id, text: request.draft });
    const faq = lesson.questions.find(([pattern]) => pattern.test(request.question) || pattern.test(notation(request.question, base === "angular-momentum")));
    const feedback = check.verdict === "retry" ? check.message : `草稿里已得到「${(check.plan ?? plan).steps.find(item => item.id === check.completedStepIds.at(-1))?.title}」的结论。`;
    return { kind: "answer", message: feedback + "\n\n" + (faq?.[1] ?? `核对这一行时，可从这里入手：${step.hint}`) };
  }
  const faq = lesson.questions.find(([pattern]) => pattern.test(request.question) || pattern.test(notation(request.question, base === "angular-momentum")));
  if (faq) return { kind: "answer", message: faq[1] };
  if (/提示|这一步|怎么(?:写|做|开始)|下一步|给.{0,3}线索/.test(request.question)) return { kind: "answer", message: step.hint };
  if (/这.{0,3}结果|子结论|这一行/.test(request.question)) return { kind: "answer", message: step.result };
  return { kind: "answer", message: `本地讲解可回答「${plan.title}」的预设追问。你可以问「${plan.suggestions[0]}」，或附上当前草稿一起核对。其他问题可以在配置模型后选用联网模式。` };
}
