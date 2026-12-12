export type AtlasStatus = "unlearned" | "learned" | "weak" | "due" | "mastered";
export type AtlasMode = "concept" | "derivation";
export type AtlasSource = "local" | "model";

export interface AtlasTopic {
  id: string;
  title: string;
  subject: string;
  summary: string;
  question: string;
  mode: AtlasMode;
  source: AtlasSource;
  parentIds: string[];
  relatedIds: string[];
}

function concept(id: string, title: string, subject: string, summary: string, parentIds: string[] = [], relatedIds: string[] = []): AtlasTopic {
  return { id, title, subject, summary, parentIds, relatedIds, question: `什么是${title}？`, mode: "concept", source: "local" };
}

/** The order keeps the mechanics, oscillation and sequence branches together in the atlas. */
export const topics: readonly AtlasTopic[] = [
  concept("vectors", "向量", "数学", "用大小和方向描述位移、速度和力。向量的分量取决于坐标系。"),
  concept("cross-product", "叉积", "数学", "两个三维向量的叉积垂直于它们所在的平面，方向由右手定则确定。", ["vectors"]),
  concept("momentum", "动量", "物理", "经典质点的动量等于质量乘以速度。合外力决定动量随时间的变化率。", ["vectors"], ["derivative"]),
  concept("torque", "力矩", "物理", "关于固定点的力矩等于位矢与力的叉积，用来描述力对转动的作用。", ["cross-product"]),
  {
    id: "angular-momentum", title: "角动量定理", subject: "物理", source: "local", mode: "derivation",
    summary: "在惯性系内，对同一固定点，质点角动量的变化率等于合外力矩。",
    question: "在惯性系中，对固定点 O 推导恒质量质点的角动量定理，并写出角冲量形式。",
    parentIds: ["torque", "momentum", "derivative"], relatedIds: ["cross-product"],
  },
  concept("derivative", "导数", "数学", "导数表示函数在某一点的瞬时变化率。对位移求时间导数可以得到速度。"),
  concept("hookes-law", "胡克定律", "物理", "在弹性限度内，理想弹簧对物体的弹性力沿弹簧轴线指向平衡位置，大小与形变量成正比。", [], ["momentum"]),
  concept("angular-frequency", "角频率", "物理", "对于简谐振动，角频率表示相位随时间的变化率，其大小等于 2π 除以周期。", ["derivative"]),
  {
    id: "simple-harmonic", title: "简谐振动位移公式", subject: "物理", source: "local", mode: "derivation",
    summary: "从理想弹簧的回复力列出运动方程，以振幅、角频率和初相位描述位移。",
    question: "从胡克定律出发，推导弹簧振子的简谐振动位移公式。",
    parentIds: ["angular-frequency", "hookes-law"], relatedIds: [],
  },
  concept("sequence", "数列", "数学", "把各项按正整数编号，项与其位置之间的关系可用通项或递推式描述。"),
  concept("common-ratio", "公比", "数学", "等比数列中，从第二项起每项与其前一项的比值都等于同一常数。", ["sequence"]),
  concept("index-shift", "错位相减", "数学", "用公比乘以有限和，让两行中的相同项对齐后相减，留下首尾两项。", ["common-ratio"]),
  {
    id: "geometric-series", title: "等比数列求和", subject: "数学", source: "local", mode: "derivation",
    summary: "用错位相减求出等比数列的有限和，并单独处理公比等于一的情形。",
    question: "如何推导等比数列的前 n 项和公式？", parentIds: ["index-shift"], relatedIds: [],
  },
];

const labels = new Map<string, AtlasTopic>(topics.flatMap(topic => [[topic.id, topic], [topic.title, topic]]));
const aliases: Record<string, string> = {
  矢量: "vectors", 位矢: "vectors", 向量叉积: "cross-product", 向量叉乘: "cross-product", 叉乘: "cross-product", 矢量积: "cross-product",
  线动量: "momentum", 合外力矩: "torque", 外力矩: "torque", 瞬时变化率: "derivative", 微分: "derivative",
  错位相减法: "index-shift", 角动量: "angular-momentum", 简谐振动: "simple-harmonic", 等比数列前n项和: "geometric-series",
};
for (const [label, id] of Object.entries(aliases)) labels.set(label, labels.get(id)!);

export function getTopic(value: string | null | undefined): AtlasTopic | undefined {
  if (!value) return undefined;
  const key = value.trim().replace(/^concept:/, "");
  return labels.get(key) ?? labels.get(key.replace(/:\d+$/, ""));
}

/** Structural interface shared with the learning-memory store, without a dependency on React. */
export interface AtlasMemoryEntry {
  topicId: string;
  title: string;
  status: AtlasStatus;
  parentIds: readonly string[];
  relatedIds?: readonly string[];
  dependentIds?: readonly string[];
  aliasIds?: readonly string[];
  lastAt: number;
  summary?: string;
  source?: AtlasSource;
  question?: string;
  mode?: AtlasMode;
  subject?: string;
}

export interface AtlasNode extends AtlasTopic {
  status: AtlasStatus;
}

export const otherSubject = "其他";
export const subjectChoices = [
  "数学", "物理", "计算机", "化学", "生物", "机械", "电子电气", "材料", "建筑与土木", "地理与地球科学",
  "医学", "历史", "语言文学", "哲学", "经济", "管理", "法律", "社会科学", "艺术", otherSubject,
] as const;
const mainSubjects = new Set<string>(subjectChoices);

const subjectAliases = new Map([
  ["mathematics","数学"], ["math","数学"], ["maths","数学"], ["数學","数学"],
  ["physics","物理"], ["物理学","物理"], ["物理學","物理"],
  ["chemistry","化学"], ["化學","化学"],
  ["biology","生物"], ["生物学","生物"], ["生物學","生物"],
  ["computer science","计算机"], ["计算机科学","计算机"], ["計算機科學","计算机"],
  ["mechanical engineering","机械"], ["机械工程","机械"], ["機械工程","机械"],
  ["history","历史"], ["歷史","历史"], ["地理","地理与地球科学"], ["地球科学","地理与地球科学"],
  ["语言","语言文学"], ["文学","语言文学"],
]);
const subfields = new Map([
  ["变分法","数学"], ["变分学","数学"], ["變分法","数学"], ["calculus of variations","数学"],
  ["数学分析","数学"], ["微积分","数学"], ["线性代数","数学"], ["微分方程","数学"],
  ["力学","物理"], ["理论力学","物理"], ["经典力学","物理"], ["分析力学","物理"], ["天体力学","物理"],
  ["软件工程","计算机"], ["数据结构","计算机"], ["算法","计算机"],
  ["机械设计","机械"], ["机械制造","机械"], ["文献学","语言文学"],
]);

export function standardSubject(value?: string): string {
  const subject = value?.normalize("NFKC").trim().replace(/\s+/g," ");
  if (!subject) return otherSubject;
  const labels = subject.split(/[/|、:()]/u).map(label=>label.trim()).filter(Boolean);
  const primary = labels[0] ?? subject;
  const main = subjectAliases.get(primary.toLowerCase()) ?? primary;
  if (mainSubjects.has(main)) return main;

  // For a legacy label with an application and a specific field, use the more specific final field.
  for (let index=labels.length-1; index>=0; index--) {
    const key=labels[index].toLowerCase();
    const parent=subfields.get(key) ?? subjectAliases.get(key) ?? (mainSubjects.has(labels[index]) ? labels[index] : undefined);
    if (parent) return parent;
  }
  return otherSubject;
}

export function atlasSubjects(nodes: readonly Pick<AtlasTopic,"subject">[]): string[] {
  const names = new Set(nodes.map(node=>standardSubject(node.subject)));
  return subjectChoices.filter(name=>names.has(name));
}

function customTopic(id: string, title: string, memory?: AtlasMemoryEntry): AtlasTopic {
  const mode = memory?.mode ?? "concept";
  return {
    id, title, subject: standardSubject(memory?.subject), summary: memory?.summary || memory?.question?.trim() || "",
    question: memory?.question?.trim() || (mode === "derivation" ? `推导${title}` : `什么是${title}？`),
    mode, source: memory?.source ?? "model", parentIds: [], relatedIds: [],
  };
}

export function standardTopic(entry: Pick<AtlasMemoryEntry, "topicId" | "title">) {
  return getTopic(entry.topicId) ?? (entry.topicId.startsWith("atlas-") ? undefined : getTopic(entry.title));
}

/** Resolve recorded topics and prerequisite-only nodes for /learn?topic=. */
export function getAtlasTopic(id: string, memory: readonly AtlasMemoryEntry[] = []): AtlasTopic | undefined {
  const key = id.trim();
  const builtin = getTopic(key);
  const record = memory.find(entry => entry.topicId === key || entry.aliasIds?.includes(key)) ??
    memory.find(entry => entry.title === key || (builtin && standardTopic(entry)?.id === builtin.id));
  if (record) {
    const canonical = standardTopic(record);
    return canonical ?? { ...customTopic(record.topicId, record.title, record),
      parentIds: [...record.parentIds], relatedIds: [...(record.relatedIds ?? [])] };
  }
  if (memory.some(entry => entry.parentIds.some(parent => parent.trim() === key || (builtin && getTopic(parent)?.id === builtin.id)))) {
    return builtin ?? customTopic(key, key.replace(/^concept:/, ""));
  }
  return undefined;
}
