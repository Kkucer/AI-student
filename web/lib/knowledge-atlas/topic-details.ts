export const topicDetailLabels = {
  property: "性质",
  criterion: "判定",
  derivation: "推导",
} as const;

export type TopicDetailKind = keyof typeof topicDetailLabels;
export type TopicDetail = { kind: TopicDetailKind; body: string; quote: string };

export function isTopicDetailKind(value: unknown): value is TopicDetailKind {
  return typeof value === "string" && Object.hasOwn(topicDetailLabels, value);
}

export function readTopicDetails(input: unknown): TopicDetail[] {
  if (!Array.isArray(input)) return [];
  const details: TopicDetail[] = [];
  for (const value of input.slice(0, 10)) {
    if (!value || typeof value !== "object") continue;
    const { kind, body, quote } = value as Partial<TopicDetail>;
    if (!isTopicDetailKind(kind) || typeof body !== "string" || !body.trim() || body.length > 380 ||
        typeof quote !== "string" || quote.trim().length < 4 || quote.length > 420) continue;
    details.push({ kind, body: body.trim(), quote: quote.trim() });
  }
  return details;
}

export const topicNamingInstructions = "知识点标题必须用能独立指代一个概念、定理、原理或方法的名词或名词短语，例如「势能」「动能定理」「叉积」「二分查找」。省略「什么是」「如何判断」「从……推导」等问法和动作描述。";
