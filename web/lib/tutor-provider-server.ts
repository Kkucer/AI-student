import "server-only";
import { isModelId, isModelProvider, modelProviders, type ModelCredential, type ModelProvider } from "./tutor-provider";

type ProviderErrorCode = "authentication" | "billing" | "model-not-found" | "rate-limit" | "request" | "unavailable" | "timeout" | "invalid-output" | "truncated";

const providerErrors: Record<ProviderErrorCode, string> = {
  authentication: "服务商未授权，请检查 API 密钥和模型权限。",
  billing: "服务商的余额或额度不足。",
  "model-not-found": "该服务商未提供此模型，或当前密钥没有访问权限。",
  "rate-limit": "服务商限制了调用频率或额度，请稍后重试。",
  request: "服务商未接受请求，请检查模型配置。",
  unavailable: "暂时无法连接模型服务。",
  timeout: "调用模型超时，请稍后重试。",
  "invalid-output": "模型没有返回可用的结构化结果。",
  truncated: "模型输出超出长度限制。",
};

export class ModelProviderError extends Error {
  constructor(readonly provider: ModelProvider, readonly code: ProviderErrorCode, readonly status?: number) {
    super(providerErrors[code]);
    this.name = "ModelProviderError";
  }
}

type TextModelRequest = {
  instructions: string;
  input: object;
  maxOutputTokens: number;
  timeoutMs: number;
  pngDataUrl?: string;
  imageDetail?: "low" | "high";
};

type ModelRequest = TextModelRequest & { name:string; schema:object };

type OutputBlock = { type?: string; text?: string };
type ModelOutput = { status?: string; stop_reason?: string; incomplete_details?: {reason?:string}; output?: { content?: OutputBlock[] }[]; content?: OutputBlock[] };

function failureCode(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return "authentication";
  if (status === 402) return "billing";
  if (status === 404) return "model-not-found";
  if (status === 429) return "rate-limit";
  return status >= 500 ? "unavailable" : "request";
}

async function callModel(credential:ModelCredential,request:TextModelRequest|ModelRequest,fetcher:typeof fetch):Promise<string> {
  const { provider, model, apiKey } = credential;
  const { instructions, input, maxOutputTokens, timeoutMs, pngDataUrl, imageDetail = "low" } = request;
  const format = "schema" in request ? request : null;
  const pngPrefix = "data:image/png;base64,";
  if (!isModelProvider(provider)) throw new TypeError("Unknown model provider");
  if (!isModelId(model) || typeof apiKey !== "string" || !/^[!-~]{8,1024}$/.test(apiKey) ||
    (pngDataUrl !== undefined && !pngDataUrl.startsWith(pngPrefix))) throw new ModelProviderError(provider, "request");
  const { baseUrl } = modelProviders[provider];
  const payload = JSON.stringify(input);
  const isAnthropic = provider === "anthropic";
  const isOpenAI = provider === "openai";
  const headers = new Headers({ "Content-Type": "application/json" });
  if (isAnthropic) {
    headers.set("x-api-key", apiKey);
    headers.set("anthropic-version", "2026-10-21");
  } else headers.set("Authorization", "Bearer " + apiKey);

  const body = isAnthropic ? {
    model, system: instructions, max_tokens: maxOutputTokens,
    messages: [{ role: "user", content: pngDataUrl ? [
      { type: "text", text: payload },
      { type: "image", source: { type: "base64", media_type: "image/png", data: pngDataUrl.slice(pngPrefix.length) } },
    ] : payload }],
    ...(format && {output_config:{format:{type:"json_schema",schema:format.schema}}}),
  } : {
    model, instructions, max_output_tokens: maxOutputTokens,
    ...(isOpenAI ? { store: false } : { reasoning: { effort: "none" } }),
    input: pngDataUrl ? [{ role: "user", content: [
      { type: "input_text", text: payload }, { type: "input_image", image_url: pngDataUrl, detail: imageDetail },
    ] }] : payload,
    ...(format && {text:{format:{type:"json_schema",name:format.name,schema:format.schema,...(isOpenAI && {strict:true})}}}),
  };

  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetcher(baseUrl + (isAnthropic ? "/messages" : "/responses"), {
      method: "POST", headers, body: JSON.stringify(body), cache: "no-store", redirect: "error", signal,
    });
  } catch {
    throw new ModelProviderError(provider, signal.aborted ? "timeout" : "unavailable");
  }
  if (!response.ok) throw new ModelProviderError(provider, failureCode(response.status), response.status);

  try {
    const result = await response.json() as ModelOutput | null;
    if (result?.stop_reason==="max_tokens" || (result?.status==="incomplete" && result.incomplete_details?.reason==="max_output_tokens")) {
      throw new ModelProviderError(provider,"truncated");
    }
    const segments = isAnthropic && result?.stop_reason === "end_turn" ? result.content
      : !isAnthropic && result?.status === "completed" && Array.isArray(result.output)
        ? result.output.flatMap(item => Array.isArray(item?.content) ? item.content : [])
        : undefined;
    if (!Array.isArray(segments) || segments.some(block => block?.type === "refusal")) throw new Error();
    const output = segments.filter(block => block?.type === (isAnthropic ? "text" : "output_text") && typeof block.text === "string")
      .map(block => block.text).join("");
    if (!output.trim()) throw new Error();
    return output;
  } catch (error) {
    if (error instanceof ModelProviderError) throw error;
    throw new ModelProviderError(provider, signal.aborted ? "timeout" : "invalid-output");
  }
}

export function requestModelText(credential:ModelCredential,request:TextModelRequest,fetcher:typeof fetch=fetch) {
  return callModel(credential,request,fetcher);
}

export async function requestStructuredModel(credential:ModelCredential,request:ModelRequest,fetcher:typeof fetch=fetch):Promise<unknown> {
  const output=await callModel(credential,request,fetcher);
  try { return JSON.parse(output); }
  catch { throw new ModelProviderError(credential.provider,"invalid-output"); }
}

export async function testModelCredential(credential: ModelCredential, fetcher: typeof fetch = fetch): Promise<void> {
  const result = await requestStructuredModel(credential, {
    name: "connection_check",
    schema: { type: "object", additionalProperties: false, required: ["ok"], properties: { ok: { type: "boolean", enum: [true] } } },
    instructions: "Return the JSON object {\"ok\":true}.", input: { check: "connection" }, maxOutputTokens: 600, timeoutMs: 12000,
  }, fetcher) as { ok?: boolean } | null;
  if (result?.ok !== true) throw new ModelProviderError(credential.provider, "invalid-output");
}
