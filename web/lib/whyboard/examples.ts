import type { Example } from "./types";

/** Homepage cards can import this file without including the judging rules. Formula is raw LaTeX. */
export const EXAMPLES = [
  {
    id: "angular-momentum", title: "角动量定理", subject: "物理",
    question: "在惯性系中，对固定点 O 推导恒质量质点的角动量定理，并写出角冲量形式。",
    formula: String.raw`\frac{d\mathbf L_O}{dt}=\boldsymbol{\tau}_O`,
  },
  {
    id: "geometric-series", title: "等比数列求和", subject: "数学",
    question: "如何推导等比数列的前 n 项和公式？",
    formula: String.raw`S_n=a_1\frac{1-q^n}{1-q}`,
  },
  {
    id: "simple-harmonic", title: "简谐振动位移公式", subject: "物理",
    question: "从胡克定律出发，推导弹簧振子的简谐振动位移公式。",
    formula: String.raw`x(t)=A\cos(\omega t+\varphi)`,
  },
] as const satisfies readonly Example[];

export type ExampleId = (typeof EXAMPLES)[number]["id"];
