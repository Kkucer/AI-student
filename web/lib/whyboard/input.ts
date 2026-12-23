const greetings = new Set([
  "你好", "你好啊", "您好", "您好啊", "嗨", "哈喽", "hello", "hi", "hey",
  "早上好", "上午好", "中午好", "下午好", "晚上好", "在吗", "在不在",
]);

/** Avoid spending a full lesson-generation request on a greeting with no study topic. */
export function isGreetingOnly(value: string) {
  const normalized=value.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}\s]/gu,"");
  return greetings.has(normalized);
}
