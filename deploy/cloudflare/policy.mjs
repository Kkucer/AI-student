export const origin = "https://whyboard-api.3946156470.workers.dev";
export const catalogPath = "/api/tutor/settings/official";
export const providers = new Map([
  ["deepseek-flash", {url:"https://api.deepseek.com/responses", key:"WHYBOARD_SHARED_DEEPSEEK_KEY", limit:"WHYBOARD_SHARED_PER_USER"}],
  ["gpt-6.2-sol", {url:"https://xhyapi.com/v1/responses", key:"WHYBOARD_XHY_GPT_KEY", limit:"WHYBOARD_XHY_GPT_PER_USER"}],
]);

function integer(value, max) {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,5}$/.test(value) || Number(value)>max) throw Error("Invalid quota");
  return Number(value);
}

// Require each configured model's visitor limit. No fallback provider.
export function policy(env) {
  if (env.WHYBOARD_ENABLED!=="1" || !env.EDGE?.limit || !env.STUDY?.getByName) return null;
  const dailyLimits = {}, used = new Set();
  for (const [model, {key,limit}] of providers) {
    const value = env[key];
    if (value === undefined) continue;
    if (typeof value!=="string" || !/^[!-~]{16,1024}$/.test(value) || used.has(value)) return null;
    used.add(value);
    dailyLimits[model]=integer(env[limit],1000);
  }
  if (!used.size) return null;
  return {dailyLimits, rpm:integer(env.WHYBOARD_RPM,60), concurrent:integer(env.WHYBOARD_CONCURRENT,4),
    globalConcurrent:integer(env.WHYBOARD_GLOBAL_CONCURRENT,32)};
}

export function fail(status=503) {
  const message = ({
    403:"此请求不受支持。",404:"接口不存在。",
    413:"材料过大，请分段提交。",415:"请使用 JSON。",429:"请求过于频繁或额度已用完，请稍后再试。",
  })[status] ?? "官方线路暂未开放或暂时不可用。";
  return Response.json({message},{status,headers:{"cache-control":"private, no-store"}});
}
