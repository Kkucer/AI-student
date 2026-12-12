import { angularMomentum } from "./angular-momentum";
import type { Step } from "./types";
import type { ExampleId } from "./examples";

type Rule = Step & { equations: string[]; statement?: RegExp };
type Alternative = { name: string; steps: Rule[]; rejoin: string };
export type Lesson = {
  steps: Rule[];
  alternative?: Alternative;
  introduction: string;
  suggestions: string[];
  questions: [RegExp, string][];
};
const md = String.raw;

export const lessons: Record<ExampleId, Lesson> = {
  "angular-momentum": angularMomentum,
  "geometric-series": {
    introduction: md`设首项为 $a_1$、公比为 $q$，项数 $n$ 为正整数。把有限和记作 $S_n$。`,
    steps: [
      { id: "series", conclusion: md`$S_n=\sum_{k=1}^n a_1 q^{k-1}$`, title: "展开前 n 项", hint: "从首项开始写和式，注意第 n 项中公比的指数。", result: md`由通项 $a_k=a_1q^{k-1}$，写出 $S_n=a_1+a_1q+\cdots+a_1q^{n-1}$。`, equations: ["Sn=a1+a1q+…+a1q^(n-1)", "Sn=a1+a1q+a1q^2+…+a1q^(n-1)", "Sn=a1(1+q+…+q^(n-1))", md`S_n=\sum_{k=1}^{n}a_1q^{k-1}`] },
      { id: "shift", conclusion: md`$qS_n=a_1q+\cdots+a_1q^n$`, title: "让两行错开一项", hint: "等式两边同乘公比 q，比较各项的指数。", result: md`同乘 $q$ 后得到 $qS_n=a_1q+a_1q^2+\cdots+a_1q^n$。`, equations: ["qSn=a1q+a1q^2+…+a1q^n", "qSn=a1q+…+a1q^n", "qSn=a1(q+q^2+…+q^n)"] },
      { id: "difference", conclusion: md`$(1-q)S_n=a_1(1-q^n)$`, title: "抵消中间项", hint: "用第一行减第二行，消去相同的中间项，保留两端未配对的项。", result: md`相减后中间各项抵消，留下 $(1-q)S_n=a_1(1-q^n)$。`, equations: ["(1-q)Sn=a1(1-q^n)", "Sn(1-q)=a1(1-q^n)", "Sn-qSn=a1-a1q^n", "(1-q)Sn=a1-a1q^n", "(q-1)Sn=a1(q^n-1)", "qSn-Sn=a1q^n-a1"] },
      { id: "quotient", conclusion: md`$S_n=a_1(1-q^n)/(1-q)\quad(q\ne1)$`, title: "解出有限和", hint: md`注明 $q\ne1$，再将等式两边同除以 $1-q$。`, result: md`若 $q\ne1$，两边除以 $1-q$，得到 $S_n=a_1\frac{1-q^n}{1-q}$。`, equations: ["Sn=a1(1-q^n)/(1-q)", "Sn=(a1-a1q^n)/(1-q)", "Sn=a1(q^n-1)/(q-1)", "Sn=(a1q^n-a1)/(q-1)", "Sn=(1-q^n)/(1-q)a1"] },
      { id: "equal", conclusion: md`$S_n=na_1\quad(q=1)$`, title: "补上公比为一的情形", hint: "若公比恰为 1，回到原数列，直接把每一项相加。", result: md`若 $q=1$，每一项都等于 $a_1$，所以 $S_n=na_1$。这与上一步一起给出完整公式。`, equations: ["Sn=na1", "Sn=a1n"], statement: /(?:和|前n项和)等于(?:项数乘以首项|首项乘以项数)/ },
    ],
    alternative: {
      name: "逐项裂项法", rejoin: "difference",
      steps: [
        { id: "telescope", conclusion: md`$(1-q)a_k=a_k-a_{k+1}$`, title: "把一项写成相邻两项之差", hint: md`从 $a_{k+1}=qa_k$ 出发，在 $a_k$ 中减去下一项。`, result: md`对每一项都有 $(1-q)a_k=a_k-a_{k+1}$。`, equations: ["(1-q)ak=ak-a(k+1)", "ak(1-q)=ak-a(k+1)", "(q-1)ak=a(k+1)-ak", "ak=(ak-a(k+1))/(1-q)"] },
        { id: "endpoints", conclusion: md`$(1-q)S_n=a_1-a_{n+1}$`, title: "把相邻差连起来", hint: "依次写出前两个差和最后一个差，找出没有被抵消的端点。", result: md`逐项相加，$\sum_{k=1}^{n}(a_k-a_{k+1})=a_1-a_{n+1}$。`, equations: [md`\sum_{k=1}^{n}(a_k-a_{k+1})=a_1-a_{n+1}`, "(1-q)Sn=a1-a(n+1)", "(a1-a2)+(a2-a3)+…+(an-a(n+1))=a1-a(n+1)"] },
      ],
    },
    suggestions: ["为什么要乘以公比？", "公比等于 1 时怎么办？", "还有别的求和方法吗？"],
    questions: [
      [/公比.*(?:等于|为|是|=)\s*1|q=1|分母|除[以不]/, md`当 $q=1$，每项都是 $a_1$，直接得到 $S_n=na_1$。此时 $1-q=0$，要单独处理。`],
      [/别的|其他|裂项|逐项|相邻|替代/, md`可以逐项裂项。从 $a_{k+1}=qa_k$ 得到 $(1-q)a_k=a_k-a_{k+1}$。把从第一项到第 $n$ 项的差依次写出来，看哪些端点留下。`],
      [/乘|错位|抵消/, md`每一项乘以 $q$ 正好变成下一项。于是 $S_n$ 和 $qS_n$ 的中间项一一相同，两式相减就只剩下首项与第 $n+1$ 项。`],
    ],
  },
  "simple-harmonic": {
    introduction: md`考虑质量为 $m$ 的理想弹簧振子，忽略阻尼和外驱动力。取平衡位置为 $x=0$，弹簧劲度系数为 $k>0$。`,
    steps: [
      { id: "restoring", conclusion: md`$F=-kx$`, title: "确定回复力方向", hint: "把平衡位置定为原点，按回复力与位移反向的关系给力分量加上负号。", result: md`胡克定律给出回复力 $F=-kx$，负号表示它指向平衡位置。`, equations: ["F=-kx", "ma=-kx"], statement: /回复力(?:的大小)?(?:等于|为)劲度系数乘以位移(?:大小)?[，,]?方向与位移相反/ },
      { id: "motion", conclusion: md`$\ddot x+(k/m)x=0$`, title: "列出运动方程", hint: "用位移的二阶时间导数表示加速度，再代入牛顿第二定律。", result: md`代入牛顿第二定律，$m\ddot{x}=-kx$，即 $\ddot{x}+\frac{k}{m}x=0$。`, equations: ["mx''=-kx", "x''+(k/m)x=0", "x''+kx/m=0", "x''=-kx/m", "x''=-(k/m)x", "mx''+kx=0", "x''+ω^2x=0", "x''=-ω^2x"] },
      { id: "frequency", conclusion: md`$\omega=\sqrt{k/m}$`, title: "识别固有角频率", hint: md`与 $\ddot{x}+\omega^2x=0$ 比较系数，取角频率的正根。`, result: md`比较系数得到 $\omega^2=k/m$，因而 $\omega=\sqrt{k/m}$。`, equations: ["ω^2=k/m", "ω=sqrt(k/m)", "k=mω^2"] },
      { id: "displacement", conclusion: md`$x(t)=A\cos(\omega t+\varphi)$`, title: "写出位移通解", hint: "寻找二阶导数等于自身乘上负常数的函数，用两个独立常数描述初始状态。", result: md`通解为 $x(t)=A\cos(\omega t+\varphi)$。振幅 $A$ 和初相位 $\varphi$ 由初始位移、速度确定。`, equations: ["x(t)=Acos(ωt+φ)", "x=Acos(ωt+φ)", "x(t)=Asin(ωt+φ)", "x=Asin(ωt+φ)", "x(t)=Acos(ωt-φ)", "x=Acos(ωt-φ)", "x(t)=Ccos(ωt)+Dsin(ωt)", "x=Ccos(ωt)+Dsin(ωt)", "x(t)=Acos(ωt)+Bsin(ωt)", "x=Acos(ωt)+Bsin(ωt)", "x(t)=x0cos(ωt)+(v0/ω)sin(ωt)"] },
    ],
    suggestions: ["负号的物理含义是什么？", "角频率由什么决定？", "如何用初始条件确定振幅和初相位？"],
    questions: [
      [/负号|方向|回复力/, md`弹簧振子的位移向右时，回复力向左，反之亦然。因此以平衡点为原点时写作 $F=-kx$。`],
      [/频率|周期|刚度/, md`比较运动方程的系数，有 $\omega=\sqrt{k/m}$。弹簧越硬则角频率越高，质量越大则角频率越低。周期为 $T=2\pi/\omega$。`],
      [/初始|相位|振幅/, md`令 $t=0$，有 $x_0=A\cos\varphi$、$v_0=-A\omega\sin\varphi$。所以 $A=\sqrt{x_0^2+(v_0/\omega)^2}$，再用两式的符号共同确定初相位。`],
    ],
  },
};
