export type PortfolioCourseId = "phy1" | "math1" | "ail" | "aim" | "csf";

export const portfolioCourseScopes = { phy1: "work-energy", math1: "calculus" } as const;

export function isPortfolioCourseId(value: unknown): value is PortfolioCourseId {
  return portfolioCourses.some(course => course.id === value);
}

export type PortfolioTopic = {
  id: string;
  title: string;
  summary: string;
  source: string;
  kind: "作业" | "笔记" | "实验" | "代码";
};

export type PortfolioCourse = {
  id: PortfolioCourseId;
  code: string;
  title: string;
  summary: string;
  topics: PortfolioTopic[];
};

export type PortfolioRelation = {
  from: PortfolioCourseId;
  to: PortfolioCourseId;
  fromTopic: string;
  toTopic: string;
  reason: string;
};

export const portfolioCourses: PortfolioCourse[] = [
  {
    id: "phy1",
    code: "PHY1",
    title: "物理 I",
    summary: "从质点运动和数值建模过渡到三维刚体转动。",
    topics: [
      {
        id: "kinematics",
        title: "质点运动学",
        summary: "从位置随时间的变化理解速度和加速度，分辨瞬时量与区间平均量。",
        source: "Assignment 02 · 运动学基础",
        kind: "作业",
      },
      {
        id: "numerical-dynamics",
        title: "数值动力学",
        summary: "对照弹簧振子的解析解与离散更新结果，观察不同积分方法的误差。",
        source: "Assignment 03 · 数值动力学",
        kind: "作业",
      },
      {
        id: "rigid-body",
        title: "三维刚体转动",
        summary: "用主轴、惯性张量和旋转矩阵描述刚体姿态及其变化。",
        source: "Assignment 07 · 刚体转动笔记",
        kind: "笔记",
      },
    ],
  },
  {
    id: "math1",
    code: "Math1",
    title: "数学 I",
    summary: "从导数与积分的定义出发，把变化率用于控制和神经网络。",
    topics: [
      {
        id: "derivative",
        title: "导数与变化率",
        summary: "从差商极限解释瞬时速度，再推导幂函数和复合函数的求导规则。",
        source: "Assignment 4 · 导数与求导法则",
        kind: "作业",
      },
      {
        id: "antiderivative",
        title: "不定积分",
        summary: "反向使用求导规则构造原函数，并通过求导检查结果与适用区间。",
        source: "Assignment 7 · 常用积分自主推导",
        kind: "作业",
      },
      {
        id: "pid-math",
        title: "PID 误差方程",
        summary: "用当前误差、累积误差和误差变化率解释反馈控制量，考察执行器限幅。",
        source: "Assignment 5 · PID 控制笔记",
        kind: "笔记",
      },
      {
        id: "backpropagation",
        title: "链式法则与反向传播",
        summary: "沿网络各层传递导数，用损失函数的梯度指导参数更新。",
        source: "Project 4 · 链式法则与梯度下降",
        kind: "代码",
      },
    ],
  },
  {
    id: "ail",
    code: "AIL",
    title: "人工智能与语言模型",
    summary: "从提示设计和小规模微调实验理解语言模型训练。",
    topics: [
      {
        id: "prompt-design",
        title: "提示设计",
        summary: "比较少样本示范、自我检视与自适应辅导场景下的提示组织方式。",
        source: "Assignment 2 · 提示实验笔记",
        kind: "笔记",
      },
      {
        id: "sft",
        title: "监督微调",
        summary: "用指令与回答样本做小规模微调，并用独立示例比较模型输出。",
        source: "Assignment 3 · 监督微调实验",
        kind: "代码",
      },
      {
        id: "training-plan",
        title: "语言模型开发流程",
        summary: "梳理原始资料处理、训练、个性化记忆和后续迭代之间的衔接。",
        source: "Assignment 4 · 语言模型开发方案",
        kind: "作业",
      },
    ],
  },
  {
    id: "aim",
    code: "AIM",
    title: "工程实践与控制",
    summary: "通过板端采集、单轮闭环和实测曲线连接硬件与控制。",
    topics: [
      {
        id: "raspberry-pi",
        title: "树莓派与硬件遥测",
        summary: "采集设备与电池状态，在本地屏幕和上位机查看实时遥测。",
        source: "Assignment 1 · 树莓派探索笔记",
        kind: "笔记",
      },
      {
        id: "wheel-control",
        title: "单轮速度闭环",
        summary: "比对目标速度与实测速度，按反馈误差反复调整电机输出。",
        source: "Assignment 2 · 单轮速度控制",
        kind: "实验",
      },
      {
        id: "response-curves",
        title: "观测阶跃响应",
        summary: "对照目标值、测速记录和绘图，查看响应过渡与稳定后的差距。",
        source: "Assignment 2 · 阶跃响应实测",
        kind: "实验",
      },
    ],
  },
  {
    id: "csf",
    code: "CSF",
    title: "计算机科学基础",
    summary: "用 Python 练习文本编码、数据结构和可视化分析。",
    topics: [
      {
        id: "tokenizer",
        title: "词元编码与合并",
        summary: "把文本映射为词表编号，再通过频次选择要合并的相邻词元。",
        source: "入门练习 · 固定词表与词对合并",
        kind: "代码",
      },
      {
        id: "data-structures",
        title: "栈、队列与网格",
        summary: "实现栈和循环队列，练习以一致的次序访问网格或处理待办元素。",
        source: "Assignment 5 · 数据结构练习",
        kind: "代码",
      },
      {
        id: "visualization",
        title: "数据分析与可视化",
        summary: "先明确样本、分组和统计口径，再用图表比较不同组的数据。",
        source: "Assignment 4 · 生存率可视化报告",
        kind: "作业",
      },
    ],
  },
];

export const portfolioRelations: PortfolioRelation[] = [
  {
    from: "math1",
    to: "phy1",
    fromTopic: "derivative",
    toTopic: "kinematics",
    reason: "位置函数的差商极限给出瞬时速度，对速度再求导得到加速度。",
  },
  {
    from: "math1",
    to: "aim",
    fromTopic: "pid-math",
    toTopic: "wheel-control",
    reason: "PID 笔记中的误差方程给出闭环控制的数学结构。单轮实验把它用于目标速度和编码器测速。",
  },
  {
    from: "csf",
    to: "ail",
    fromTopic: "tokenizer",
    toTopic: "training-plan",
    reason: "把词元映射为整数序列，是理解文本如何成为语言模型训练输入的起点。",
  },
  {
    from: "math1",
    to: "ail",
    fromTopic: "backpropagation",
    toTopic: "sft",
    reason: "微调也需要从损失反传梯度。数学项目逐层求导的过程解释了训练时参数如何更新。",
  },
  {
    from: "csf",
    to: "aim",
    fromTopic: "visualization",
    toTopic: "response-curves",
    reason: "数据可视化练习强调先确定变量和统计口径，实测曲线同样需要把目标值与测速记录对齐后再解读。",
  },
];
