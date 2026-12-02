export const lessons = [
  { id: "work", number: "3.1", title: "功", summary: "用力沿位移方向的分量描述能量传递。", prompt: "请用一个例子说明，为什么对物体施力，合力所做的功也可能为零？", formula: "W=Fs\\cos\\theta" },
  { id: "kinetic-energy", number: "3.2", title: "动能", summary: "理解质量和速率如何决定物体的动能。", prompt: "请讲清楚一个物体的速率变为两倍时，它的动能会怎样变化。", formula: "E_k=\\tfrac12mv^2" },
  { id: "kinetic-energy-theorem", number: "3.3", title: "动能定理", summary: "从合力做功，推到动能的变化。", prompt: "请从合力做功出发，讲清楚动能为什么会改变。", formula: "W_{\\mathrm{合}}=\\Delta E_k" },
  { id: "mechanical-energy", number: "3.4", title: "机械能守恒", summary: "找出动能与势能相互转化时的守恒条件。", prompt: "请用一个自由落体的例子，说明动能与势能在哪些条件下可以相互转化而总量不变。", formula: "E_k+E_p=\\mathrm{constant}" },
] as const;

export type Lesson = (typeof lessons)[number];
export type LessonId = Lesson["id"];
export const featuredLesson = lessons[2];
export const lessonPath = (id: LessonId) => "/learn/" + id;
