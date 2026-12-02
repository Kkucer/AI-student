import type { LessonId } from "./lessons";

export const arenaLessons: Record<LessonId, { variants: [string, string]; criteria: { id: string; concept: string; label: string; missing: string }[] }> = {
  work: {
    variants: ["物体沿直线移动，几个力方向不同。怎样求合力做的功？", "同样大小的力分别沿移动方向和垂直方向施加，怎样用同一个公式比较做功？"],
    criteria: [
      { id: "projection", concept: "work", label: "力在位移方向的投影", missing: "补讲点积、夹角或位移方向的分量。" },
      { id: "sign", concept: "work", label: "做功的零值与正负", missing: "用垂直、同向或反向的情况说明功的符号。" },
    ],
  },
  "kinetic-energy": {
    variants: ["同一个物体速率翻倍，如何解释动能改变多少？", "两辆相同的小车，一辆速率是另一辆的两倍。怎样从定义判断它们的动能之比？"],
    criteria: [
      { id: "square", concept: "kinetic-energy", label: "动能与速率平方的关系", missing: "说清速率平方怎样进入动能公式。" },
      { id: "mass", concept: "kinetic-energy", label: "质量不变与比较结果", missing: "比较速率时，说明质量相同，以及速率翻倍时的动能倍数。" },
    ],
  },
  "kinetic-energy-theorem": {
    variants: ["从质量不变的小车沿直线受到的合力出发，说明怎么算始末动能差。", "小车沿直轨道由静止加速。怎样从合力的微元功推到末动能，并说明推导条件？"],
    criteria: [
      { id: "force", concept: "force", label: "恒质量与沿轴合力分量", missing: "明确质量恒定，并说明取哪个方向的合力分量。" },
      { id: "substitution", concept: "substitution", label: "速度换元的依据", missing: "用同一时间微元或带适用条件的链式法则补讲换元。" },
      { id: "integration", concept: "integration", label: "始末积分与动能差", missing: "说明积分上下限为什么对应初末状态，以及动能差的含义。" },
    ],
  },
  "mechanical-energy": {
    variants: ["摆球从高处摆下，怎样判断能否使用机械能守恒？", "小球沿斜面下滑，怎样判断能否用高度差求末速度？"],
    criteria: [
      { id: "condition", concept: "mechanical-energy", label: "机械能守恒的适用条件", missing: "说明哪些力做功，以及什么时候非保守力的总功为零。" },
      { id: "exchange", concept: "potential", label: "动能与势能的变化", missing: "说明动能与势能怎样互相转化，机械能总和如何变化。" },
    ],
  },
};

export type ArenaMode = "local" | "model";
export type ArenaCitation = { criterion: string; quote: string; step: string; turn: string; revision: number };
export type ArenaResult = { score: number; citations: ArenaCitation[]; abstained: boolean };
export type ArenaDuel = {
  id: string; challenger: string; opponent: string; lesson: LessonId; variant: 0 | 1; mode: ArenaMode;
  status: "invited" | "active" | "declined" | "finished"; turn: "empty" | "running" | "queued" | "ready";
  otherReady: boolean; result: ArenaResult | null; otherScore: number | null; error: boolean;
  /** 结算后对方 AI 引用的原话，只含评分点和引文。 */
  otherCitations?: { criterion: string; quote: string }[] | null;
};

export function isArenaLesson(value: unknown): value is LessonId {
  return typeof value === "string" && Object.hasOwn(arenaLessons, value);
}
