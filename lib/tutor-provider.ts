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
    label: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-5-mini",
    models: [
      { id: "gpt-5-mini", label: "GPT-5 mini", vision: true },
      { id: "gpt-4.1-mini", label: "GPT-4.1 mini", vision: true },
    ],
  },
  deepseek: {
    label: "DeepSeek", baseUrl: "https://api.deepseek.com", defaultModel: "deepseek-flash",
    models: [
      { id: "deepseek-flash", label: "DeepSeek Flash", vision: true },
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", vision: false },
    ],
  },
  anthropic: {
    label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", defaultModel: "claude-haiku-5-5",
    models: [
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", vision: true },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", vision: true },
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
