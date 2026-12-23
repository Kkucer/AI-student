// Provider responses used only by the offline regression suite.
export function guideFixture(entry = "intro") {
  return {
    entry,
    lead: "把两个完全相同的括号相乘，中间项从哪里来？弄清这一点，就能倒过来把二次式写成一个平方。",
    checks: [{
      focus: "找到平方展开中的交叉项",
      main: {
        prompt: "把 $(x+3)^2$ 展开后，含 $x$ 的一次项是什么？",
        choices: ["$3x$", "$6x$", "$9x$"], correct: "B",
        hint: "把平方写成两个括号相乘，看看有几种方法能选出一个 $x$ 和一个 $3$。",
        explanation: "两个括号各贡献一次 $3x$，合起来得到 $6x$。",
      },
      retry: {
        prompt: "在 $(y+1)(y+1)$ 中，一共能乘出几个 $1\\cdot y$？",
        choices: ["两个", "一个", "没有"], correct: "A",
        hint: "分别从左、右括号选出 $y$，另一个括号选常数。",
        explanation: "左边的 $y$ 乘右边的 $1$，右边的 $y$ 乘左边的 $1$，共有两项。",
      },
    }, {
      focus: "根据一次项确定要补的数",
      main: {
        prompt: "要把 $x^2+8x$ 补成完全平方式，应加上多少？",
        choices: ["$64$", "$4$", "$16$"], correct: "C",
        hint: "先比较一次项的系数，确定括号中的常数，再把它平方。",
        explanation: "由 $2a=8$ 得 $a=4$，所以要补上 $a^2=16$。",
      },
      retry: {
        prompt: "要得到 $(x+2)^2$，需要在 $x^2+4x$ 后补什么？",
        choices: ["$2$", "$4$", "$8$"], correct: "B",
        hint: "常数来自两个括号中的常数相乘。",
        explanation: "常数是 $2\\times2=4$。",
      },
    }],
    practice: {
      prompt: "不解方程，判断 $x^2-6x+11$ 的最小值是多少？",
      choices: ["$2$", "$3$", "$11$"], correct: "A",
      hint: "把前两项补成一个平方，再算剩下的常数。",
      explanation: "原式等于 $(x-3)^2+2$，平方最小为零，最小值为 $2$。",
    },
  };
}
