export type ModelProvider = "openai" | "deepseek" | "anthropic";

export type ModelCredential = { provider: ModelProvider; model: string; apiKey: string };

type ProviderInfo = {
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: readonly { id: string; label: string; vision: boolean }[];
};

export const modelProviders: Record<ModelProvider, ProviderInfo> = {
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
  return typeof value === "string" && Object.hasOwn(modelProviders, value);
}

export function isModelId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(value);
}

export function supportsModelImages(provider: ModelProvider, model: string) {
  const knownModel = modelProviders[provider].models.find(candidate => candidate.id === model);
  if (knownModel) return knownModel.vision;
  if (provider === "deepseek") return model === "deepseek-v4-flash" || model === "deepseek-v4-flash-vision-exp";
  if (provider === "anthropic") return /^claude-(?:3(?:-|$)|(?:haiku|sonnet|opus|fable|mythos)-[345](?:-|$))/.test(model);
  return /^(?:ft:)?(?:gpt-(?:4o|4\.1|5|6)|o3|o4-mini)(?:[-.:]|$)/.test(model);
}
