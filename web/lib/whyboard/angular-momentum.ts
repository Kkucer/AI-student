import type { Lesson } from "./lessons";

const md = String.raw;
export const angularMomentum: Lesson = {
  introduction: md`在惯性参考系中取一个固定点 $O$。研究质量 $m$ 恒定的经典质点，用 $\mathbf r$ 表示从 $O$ 指向质点的位置矢量，$\mathbf F$ 表示质点所受的合外力。位置、动量和力矩都相对于同一参考系定义。`,
  steps: [
    {
      id: "definition", conclusion: md`$\mathbf L_O=\mathbf r\times\mathbf p$`, title: "定义关于 O 的角动量", hint: "画出从 O 指向质点的位矢，把它放在叉号左边，把动量放在右边。",
      result: md`质点关于固定点 $O$ 的角动量为 $\mathbf L_O=\mathbf r\times\mathbf p$，其中 $\mathbf p=m\mathbf v$。`,
      equations: ["L=r×p", "L=-(p×r)", "L=-p×r", "L=r×(mv)", "L=m(r×v)"],
      statement: /角动量(?:等于|为)(?:位置矢量|位矢)(?:与动量的叉积|叉乘动量)/,
    },
    {
      id: "product", conclusion: md`$\dot{\mathbf L}_O=\mathbf v\times\mathbf p+\mathbf r\times\dot{\mathbf p}$`, title: "对叉积求时间导数", hint: "叉积遵循乘积求导法则。分别对位矢和动量求导，保留两个因子的次序。",
      result: md`由于 $O$ 固定，$d\mathbf r/dt=\mathbf v$。使用乘积求导法则，$\frac{d\mathbf L_O}{dt}=\mathbf v\times\mathbf p+\mathbf r\times\frac{d\mathbf p}{dt}$。`,
      equations: ["dL/dt=v×p+r×dp/dt", "dL/dt=v×p+r×(dp/dt)", "dL/dt=(dr/dt)×p+r×(dp/dt)", "dL/dt=dr/dt×p+r×dp/dt", "dL/dt=r×dp/dt+v×p"],
    },
    {
      id: "parallel", conclusion: md`$\mathbf v\times\mathbf p=\mathbf 0$`, title: "消去速度与动量的叉积", hint: "用动量与速度平行的性质，将两者的叉积化为零向量。",
      result: md`由 $\mathbf p=m\mathbf v$，动量与速度平行，故 $\mathbf v\times\mathbf p=\mathbf 0$。剩下 $d\mathbf L_O/dt=\mathbf r\times d\mathbf p/dt$。`,
      equations: ["v×p=0", "p×v=0", "dL/dt=r×dp/dt", "dL/dt=r×(dp/dt)"],
      statement: /(?:速度[与和]动量|动量[与和]速度)(?:方向相同|共线|平行)[，,。\s]*(?:所以|因此|故|从而)?(?:两者的?|它们的?)?叉(?:积|乘)(?:等于|为|是)零/,
    },
    {
      id: "torque-rate", conclusion: md`$\dot{\mathbf L}_O=\boldsymbol{\tau}_O$`, title: "认出关于 O 的合外力矩", hint: "牛顿第二定律给出动量的变化率。用同一个 O 写出合外力的力矩。",
      result: md`代入 $d\mathbf p/dt=\mathbf F$，并用 $\boldsymbol{\tau}_O=\mathbf r\times\mathbf F$ 表示关于 $O$ 的合外力矩，便得到 $\frac{d\mathbf L_O}{dt}=\boldsymbol{\tau}_O$。`,
      equations: ["dL/dt=τ", "dL/dt=r×F", "dL=τdt"],
      statement: /角动量(?:对时间的导数|的?变化率)(?:等于|为)(?:关于(?:同一)?[oO点]+的?)?合外力矩/,
    },
    {
      id: "impulse", conclusion: md`$\Delta\mathbf L_O=\int_{t_1}^{t_2}\boldsymbol{\tau}_O\,dt$`, title: "积累一段时间内的力矩", hint: "对两侧从 t₁ 积到 t₂。左侧写成同一固定点 O 的末角动量减初角动量。",
      result: md`在 $t_1$ 到 $t_2$ 之间积分，得到 $\Delta\mathbf L_O=\mathbf L_O(t_2)-\mathbf L_O(t_1)=\int_{t_1}^{t_2}\boldsymbol{\tau}_O\,dt$。合外力矩的时间积分称为角冲量。`,
      equations: ["ΔL=∫τdt", md`ΔL=\int_{t_1}^{t_2}τdt`, md`L(t_2)-L(t_1)=\int_{t_1}^{t_2}τdt`, md`ΔL=\int_{t_0}^{t}τdt`, "L2-L1=∫τdt", "ΔL=∫(r×F)dt"],
      statement: /角动量的?(?:变化量|增量)(?:等于|为)合外力矩(?:对时间|在这段时间内)的?积分/,
    },
  ],
  alternative: {
    name: "分量法", rejoin: "torque-rate",
    steps: [
      {
        id: "component", conclusion: md`$L_z=xp_y-yp_x$`, title: "从 z 分量入手", hint: "沿右手坐标系展开叉积的 z 分量，注意两项的次序。",
        result: md`在以 $O$ 为原点的固定右手直角坐标系中，叉积的 $z$ 分量是 $L_z=xp_y-yp_x$。`,
        equations: ["L_z=xp_y-yp_x", "L_z=p_yx-p_xy", "L_z=m(xv_y-yv_x)"],
      },
      {
        id: "component-rate", conclusion: md`$\dot L_z=xF_y-yF_x=\tau_z$`, title: "配对分量并消去速度项", hint: "对两项分别求导，代入 pᵢ=mvᵢ。先看两个速度乘积，再比较力的分量。",
        result: md`对 $L_z$ 求导时，速度项 $v_xp_y-v_yp_x=0$，因为 $\mathbf p=m\mathbf v$。余下 $dL_z/dt=xF_y-yF_x=\tau_z$。对 $x,y,z$ 循环置换，另两个分量也分别等于合外力矩的对应分量。`,
        equations: ["dL_z/dt=xF_y-yF_x", "dL_z/dt=F_yx-F_xy", "dL_z/dt=τ_z"],
      },
    ],
  },
  suggestions: ["为什么速度与动量的叉积为零？", "为什么取惯性系内的固定点 O？", "合外力矩为零时会怎样？"],
  questions: [
    [/平行|速度.*动量|动量.*速度|v×p|零向量/, md`经典质点的动量是 $\mathbf p=m\mathbf v$。因此 $\mathbf v\times\mathbf p=m(\mathbf v\times\mathbf v)=\mathbf 0$。速度为零时这个等式也成立。`],
    [/固定|参考点|惯性系|移动|取点/, md`当 $O$ 在惯性系中固定时，从 $O$ 指向质点的位矢满足 $d\mathbf r/dt=\mathbf v$。若取移动的点 $Q$ 且仍使用惯性系动量，则 $d\mathbf r_Q/dt=\mathbf v-\mathbf v_Q$，推导中会多出一项。`],
    [/守恒|力矩.*(?:为零|=0|是零)|力矩.*为\s*0/, md`若关于同一固定点 $O$ 的合外力矩在整个过程中都为零，便有 $d\mathbf L_O/dt=\mathbf 0$，角动量矢量的大小和方向都保持恒定。`],
    [/反向|交换|顺序|次序|右手|叉[积乘]/, md`用右手从 $\mathbf r$ 转向 $\mathbf p$ 时，拇指指向 $\mathbf L_O$。调换叉积的因子会反号，即 $\mathbf p\times\mathbf r=-\mathbf r\times\mathbf p$。`],
    [/冲量|定积分|积分/, md`在每个微小时间段内，$d\mathbf L_O=\boldsymbol{\tau}_O\,dt$。把各段相加便得到这段时间的角冲量，等于末角动量减初角动量。`],
    [/分量|其他|别的/, md`也可以从 $L_z=xp_y-yp_x$ 出发。对每一项求导，再用 $\mathbf p=m\mathbf v$ 和 $d\mathbf p/dt=\mathbf F$ 整理。`],
  ],
};
