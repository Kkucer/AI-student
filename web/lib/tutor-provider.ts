export type Preset = "openai" | "deepseek" | "anthropic";
export type ModelProvider = Preset | "custom";
export const officialModels = {"deepseek-flash":"DeepSeek Flash", "gpt-6.2-sol":"GPT-6.2 Sol"} as const;
export function isOfficialModel(id:unknown):id is keyof typeof officialModels {
  return typeof id==="string" && Object.hasOwn(officialModels,id);
}
export const apiPaths = { chat: "/chat/completions", responses: "/responses", messages: "/messages" } as const;
export type ApiProtocol = keyof typeof apiPaths;
export type CustomTarget = {providerName:string; baseUrl:string; protocol:ApiProtocol};
export type ModelConfig = {model:string} & ({provider:Preset} | ({provider:"custom"} & CustomTarget));
export type ModelCredential = ModelConfig & {
  apiKey: string;
  chatgpt?: string;
  sharedQuota?: { owner: string; perUser: number };
};

type ProviderInfo = {
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: readonly { id: string; label: string; vision: boolean }[];
};

export const modelProviders: Record<Preset, ProviderInfo> = {
  openai: {
    label: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-6-luna",
    models: [
      { id: "gpt-6-luna", label: "GPT-6 Luna（高性价比，推荐）", vision: true },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", vision: true },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", vision: true },
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra（旗舰）", vision: true },
    ],
  },
  deepseek: {
    label: "DeepSeek", baseUrl: "https://api.deepseek.com", defaultModel: "deepseek-flash",
    models: [
      { id: "deepseek-flash", label: "DeepSeek Flash（V4.1，支持图片）", vision: true },
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro（仅文本）", vision: false },
    ],
  },
  anthropic: {
    label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", defaultModel: "claude-haiku-5-5",
    models: [
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", vision: true },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", vision: true },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", vision: true },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2（最强推理）", vision: true },
    ],
  },
};

export function isModelProvider(value: unknown): value is ModelProvider {
  return value === "custom" || (typeof value === "string" && Object.hasOwn(modelProviders, value));
}

export function isModelId(value: unknown): value is string {
  return typeof value === "string" && /^[\p{L}\p{N}_][\p{L}\p{N}._:@/+~-]{0,159}$/u.test(value);
}

export function presetProtocol(provider: Preset): ApiProtocol {
  return provider === "anthropic" ? "messages" : "responses";
}
export function apiProtocolFromUrl(text: string) {
  const path = text.trim().replace(/\/+$/, "");
  return (Object.keys(apiPaths) as ApiProtocol[]).find(key => path.endsWith(apiPaths[key]));
}
export function isLoopbackHost(host: string) {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** Keep the stored credential identity stable. Only the wire URL needs this prefix. */
export function gatewayBaseUrl(baseUrl:string) {
  return baseUrl==="https://api.lmuai.ai" ? baseUrl+"/v1" : baseUrl;
}

/** Accept a base URL or a complete endpoint, and append the protocol path exactly once. */
export function readTarget(value: Partial<Record<keyof CustomTarget, unknown>>, local: boolean): CustomTarget | undefined {
  const {providerName,baseUrl,protocol} = value;
  if (typeof providerName !== "string" || !providerName.trim() || providerName.length > 64 || /\p{Cc}/u.test(providerName) ||
      typeof baseUrl !== "string" || baseUrl.length > 1024 || !/^https?:\/\//i.test(baseUrl) || /[\s\\?#]/u.test(baseUrl) ||
      (protocol !== "chat" && protocol !== "responses" && protocol !== "messages")) return;
  try {
    const url = new URL(baseUrl);
    if (url.username || url.password || url.href.length>1024) return;
    if (isLoopbackHost(url.hostname) ? !local : url.protocol !== "https:") return;
    const suffix = apiProtocolFromUrl(url.pathname);
    if (suffix && suffix !== protocol) return;
    const path = url.pathname.replace(/\/+$/, "");
    const root = suffix ? path.slice(0,-apiPaths[suffix].length) : path;
    return {providerName:providerName.trim(), baseUrl:url.origin + root.replace(/\/+$/, ""), protocol};
  } catch { return; }
}

export function targetIdentity(config: ModelConfig & {chatgpt?:string;sharedQuota?:ModelCredential["sharedQuota"]}) {
  if(config.sharedQuota)return "whyboard:official";
  if(config.chatgpt)return `chatgpt:${config.chatgpt}`;
  return config.provider === "custom" ? JSON.stringify([config.providerName,config.baseUrl,config.protocol]) : config.provider;
}

export function supportsModelImages(provider: ModelProvider, model: string) {
  if (provider === "custom") return true;
  const knownModel = modelProviders[provider].models.find(candidate => candidate.id === model);
  if (knownModel) return knownModel.vision;
  if (provider === "deepseek") return model === "deepseek-v4-flash" || model === "deepseek-v4-flash-vision-exp";
  if (provider === "anthropic") return /^claude-(?:3(?:-|$)|(?:haiku|sonnet|opus|fable|mythos)-[345](?:-|$))/.test(model);
  return /^(?:ft:)?(?:gpt-(?:4o|4\.1|5|6)|o3|o4-mini)(?:[-.:]|$)/.test(model);
}
