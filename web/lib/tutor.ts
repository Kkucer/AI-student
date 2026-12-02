import type { Evidence } from "./demo";
import { inspectBoardSelection, type BoardObservation, type BoardSelection } from "./board-selection";
import type { ModelProvider } from "./tutor-provider";

export const studentRoles = {
  novice: "萌新",
  strict: "严苛教授",
  careless: "粗心同学",
  historian: "历史学者",
} as const;

export type StudentRole = keyof typeof studentRoles;
export type TutorMode = "local" | "model";
export type TutorOutcome = "needs-explanation" | "explained" | "unverified";
export type TutorHint = "substitution" | "units-alone" | "dimension" | "limit" | "assumptions" | "integration" | "example" | "justification" | "answer-request" | "understood";
export type PhysicalCheck = "dimension" | "limit";
export type Assessment = {
  outcome: TutorOutcome;
  evidence: Evidence[];
  hint: TutorHint;
  quote?: string;
  checks?: PhysicalCheck[];
};
export type TutorReply = Assessment & {
  text: string;
  role: StudentRole;
  mode: TutorMode;
  misconception?: string;
  models?: { judge: string; student?: string };
  boardObservation?: BoardObservation;
  sourceQuote?: string;
};
export type TutorTurn = {
  requestId: string;
  lessonId: string;
  stepId: string;
  stepRevision: number;
  stepText: string;
  formula: string;
  explanation: string;
  role: StudentRole;
  provider?: ModelProvider;
  historyTopic?: string;
  sketch?: BoardSelection;
};

export function inspectTutorSketch(lessonId: string, sketch: BoardSelection | undefined, stepText: string, explanation: string) {
  if (!sketch) return undefined;
  const lessonContext = lessonId === "kinetic-energy-theorem" ? " 受力图" : "";
  return inspectBoardSelection(sketch, stepText + " " + explanation + lessonContext);
}

export function withBoardObservation(reply: TutorReply, observation?: BoardObservation): TutorReply {
  if (!observation) return reply;
  if (reply.outcome === "explained" || reply.hint === "answer-request" || reply.hint === "units-alone" || reply.checks?.length) {
    return { ...reply, boardObservation: observation };
  }
  return { ...reply, text: observation.message, misconception: undefined, boardObservation: observation };
}

export function boardOnlyReply(role: StudentRole, mode: TutorMode, boardObservation?: BoardObservation): TutorReply {
  return {
    text: boardObservation?.message ?? "你能说说选区里的笔迹表示什么吗？", role, mode, boardObservation,
    outcome: "unverified", hint: "justification", evidence: [],
  };
}

export function isStudentRole(value: unknown): value is StudentRole {
  return typeof value === "string" && Object.hasOwn(studentRoles, value);
}

export const historicalTopics = {
  work: { title: "功", setting: "提起重物与水平搬运都觉得费力。怎样区分肌肉感到费力和力传给物体的能量？" },
  "kinetic-energy": { title: "动能", setting: "两个同质量的小球撞进黏土，快的那颗留下更深的印记。怎样检验这种影响是否和速度成正比？" },
  "kinetic-energy-theorem": { title: "动能定理", setting: "手上有两段斜坡，推力和位移各不相同。怎样只凭沿途的力和位移，预测小车到终点时会快多少？" },
  "mechanical-energy": { title: "机械能守恒", setting: "摆球一次次升到差不多相同的高度。在什么情况下，可以放心用最高点估算最低点的速度？" },
  "chain-rule": { title: "链式法则", setting: "轨道上的位置随时间变，斜率又随位置变。怎样在没有直接测出斜率随时间变化的情况下求出它？" },
  "definite-integral": { title: "定积分", setting: "弹簧拉得越长，力越大。手上只有一些短间隔的测力读数，怎样估出拉过整段距离所做的功？" },
} as const;

export function getHistoricalTopic(id: string | undefined) {
  if (!id || !Object.hasOwn(historicalTopics, id)) return undefined;
  return historicalTopics[id as keyof typeof historicalTopics];
}

const strictQuestions: Record<TutorHint, string> = {
  substitution: "为什么这里可以把 a dx 写成 v dv？",
  "units-alone": "单位相同就足以判断这两个量相等吗？",
  dimension: "请比较等号两侧的量纲，哪一项的质量因子或速度次数需要重新检查？",
  limit: "若物体从静止出发但末速度非零，你的式子会给出什么，和实际做功是否相符？",
  assumptions: "你选了哪个运动轴，沿这个方向需要用哪个力的分量？",
  integration: "积分上下限各对应哪个状态，为什么结果可以表示动能的变化？",
  example: "你能用一个具体例子说明这一步成立的条件吗？",
  justification: "你能解释这一步用了哪个定义或条件吗？",
  "answer-request": "你能先指出这一步用到了哪个定义吗？",
  understood: "这一步的理由我听明白了。你可以继续讲下一步。",
};

const noviceQuestions: Record<TutorHint, string> = {
  substitution: "我看不懂这里的 a、dx 和 v、dv，你能用一小段运动解释它们为什么可以换吗？",
  "units-alone": "两个东西的单位一样，我就能说它们的大小也一样吗？",
  dimension: "式子两边各自是什么单位，我该怎么检查它们能不能相等？",
  limit: "如果小车刚开始停着，后来已经动起来，这个式子会说什么？",
  assumptions: "手推小车的方向有点斜，我该看哪个方向的力？",
  integration: "可以把这段运动讲成有起点和终点的一段故事吗？",
  example: "你能拿身边的一件事给我举个例子吗？",
  justification: "你可以用一句不含专业符号的话解释这一步吗？",
  "answer-request": "我们能从你最熟悉的一个量讲起吗？",
  understood: "这样讲我听明白了。你可以接着讲下一步。",
};

const carelessCases = {
  substitution: ["我以为 a 跟 v 可以直接互换", "加速度与速度表示不同的量，不能直接互换。"],
  "units-alone": ["我以为单位相同就一定相等", "量纲相同只是量能相等的必要条件。"],
  dimension: ["我以为少写一个质量因子也不影响等式", "省略有量纲的因子可能改变等式两侧的量纲。"],
  limit: ["我以为一开始静止就意味着整个过程做功为零", "初速度为零不能推出全程净功为零。"],
  assumptions: ["我把合力所有方向的分量都当作沿位移方向", "需要分辨运动方向，使用沿该方向的合力分量。"],
  integration: ["我以为把积分上下限交换也没有影响", "交换积分上下限会改变定积分的符号。"],
} as const;

export function roleQuestion(assessment: Assessment, role: StudentRole, wording: string, historyTopic?: string, alternate = false): Omit<TutorReply, keyof Assessment | "mode"> {
  if (role === "strict") return {
    role, text: alternate && assessment.hint === "justification" ? "这个等号在哪些条件下成立？" : wording,
  };
  if (role === "novice") return { role, text: (alternate ? "等一下，" : "") + noviceQuestions[assessment.hint] };
  if (role === "historian") {
    const context = getHistoricalTopic(historyTopic);
    const line = assessment.outcome === "explained"
      ? "借助这个理由，我明白这一步如何解决刚才的问题了。"
      : context && assessment.hint === "justification"
        ? "若手里只有观测结果，你会怎样从定义说服当时的实验者？"
        : "回到当时的测量问题，" + (strictQuestions[assessment.hint] || wording);
    return { role, text: line };
  }
  if (Object.hasOwn(carelessCases, assessment.hint)) {
    const [mistake, misconception] = carelessCases[assessment.hint as keyof typeof carelessCases];
    return { role, text: mistake + "，你能指出我理解错在哪里吗？", misconception };
  }
  const text = assessment.outcome === "explained" ? "我把这一步记下了。你可以继续讲下一步。" : "这一步我怕自己漏记了，你能再说说根据吗？";
  return { role, text };
}

export function vettedQuestion(hint: TutorHint) {
  return strictQuestions[hint];
}
