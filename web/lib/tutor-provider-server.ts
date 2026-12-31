import "server-only";
import { apiPaths, gatewayBaseUrl, isModelId, isModelProvider, modelProviders, presetProtocol, type ModelCredential, type ModelProvider } from "./tutor-provider";
import { readModelStream, responseText, StreamFailure } from "./provider-sse";
import { requestGateway } from "./custom-model-server";
import { IncompleteModelJson, parseModelJson } from "./model-json";
import { sendSharedCall, allowedSharedCredential } from "./shared-model-server";
import { sharedProviderError } from "./shared-study-limits";
import { planFailure, planFetch } from "./chatgpt-server";

type ProviderErrorCode = "authentication" | "billing" | "model-not-found" | "rate-limit" | "request" | "unavailable" | "timeout" | "invalid-output" | "truncated";

const providerErrors: Record<ProviderErrorCode, string> = {
  authentication: "服务商未授权，请检查 API 密钥和模型权限。",
  billing: "服务商的余额或额度不足。",
  "model-not-found": "服务商返回 404。请核对请求地址、模型 ID，以及该模型支持的接口格式与调用权限。",
  "rate-limit": "服务商限制了调用频率或额度，请稍后重试。",
  request: "服务商未接受请求，请检查模型配置。",
  unavailable: "暂时无法连接模型服务。",
  timeout: "调用模型超时，请稍后重试。",
  "invalid-output": "模型没有返回可用的结构化结果。",
  truncated: "模型输出超出长度限制。",
};

export class ModelProviderError extends Error {
  constructor(readonly provider: ModelProvider, readonly code: ProviderErrorCode, readonly status?: number,
    readonly recoverable=code==="truncated" || code==="invalid-output") {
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
  imageDataUrls?: string[];
  imageDetail?: "low" | "high";
  signal?:AbortSignal;
  /** A domain validator is already handling recovery for this request. */
  singleAttempt?:boolean;
  onText?:(delta:string)=>void;
  onDelivery?:(phase:"batch"|"stream"|"reasoning")=>void;
};

export type ModelRequest = TextModelRequest & { name:string; schema:object };

/** One retry per failed generation. Never replay a whole multi-step lesson or send a failed answer back. */
export async function withModelRecovery<R extends TextModelRequest,T>(
  query:R, run:(request:R)=>Promise<T>, totalMs=query.timeoutMs, validationHint?:(error:unknown)=>string|undefined,
):Promise<T> {
  query.signal?.throwIfAborted();
  const deadline=Date.now()+totalMs;
  // The caller may delegate to another transport wrapped in this helper. Only
  // the outermost operation owns the retry, including any response validation.
  const attempt={...query,singleAttempt:true};
  try { return await run(attempt); }
  catch (error) {
    const providerError=error instanceof ModelProviderError;
    const hint=providerError ? undefined : validationHint?.(error);
    if (query.singleAttempt || !(providerError ? error.recoverable : hint)) throw error;
    query.signal?.throwIfAborted();
    const remaining=deadline-Date.now();
    if (remaining<1500) throw error;
    const truncated=providerError && error.code==="truncated";
    const advice=truncated ? "上次回复被截断。请从头生成精简的完整结果，减少重复和可选例子，确保所有必要内容齐全。" :
      "上次回复未通过格式核对。请严格遵循指定格式和长度要求，重新生成精简的完整结果。"+
      ("schema" in query ? "请逐项检查字段名和数据类型。" : "")+(hint ?? "");
    const maxOutputTokens=truncated ? Math.max(query.maxOutputTokens,Math.min(16384,query.maxOutputTokens*2)) : query.maxOutputTokens;
    return run({...attempt,instructions:query.instructions+"\n"+advice,maxOutputTokens,timeoutMs:Math.min(query.timeoutMs,remaining)});
  }
}

type OutputBlock = { type?: string; text?: string };
type ModelOutput = Parameters<typeof responseText>[0] & { stop_reason?: string; content?: OutputBlock[];
  choices?: {finish_reason?:string; message?:{content?:string|OutputBlock[];refusal?:string}}[] };

function failureCode(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return "authentication";
  if (status === 402) return "billing";
  if (status === 404) return "model-not-found";
  if (status === 429) return "rate-limit";
  return status >= 500 ? "unavailable" : "request";
}

function gatewayOptions(credential:ModelCredential) {
  if(credential.chatgpt && (credential.provider!=="openai" || credential.sharedQuota))throw new ModelProviderError(credential.provider,"request");
  if (credential.sharedQuota && !allowedSharedCredential(credential)) {
    throw new ModelProviderError(credential.provider, "request");
  }
  const custom=credential.provider==="custom";
  const protocol=custom ? credential.protocol : presetProtocol(credential.provider);
  const baseUrl=custom ? gatewayBaseUrl(credential.baseUrl) : modelProviders[credential.provider].baseUrl;
  const headers=new Headers({"Content-Type":"application/json","Accept":"application/json"});
  if (protocol==="messages") {
    headers.set("x-api-key",credential.apiKey);
    headers.set("anthropic-version",custom ? "2023-06-01" : "2026-10-21");
  } else headers.set("Authorization","Bearer "+credential.apiKey);
  return {protocol,baseUrl,headers,custom};
}

export async function listModelIds(credential:ModelCredential,send:typeof requestGateway=requestGateway,cancel?:AbortSignal):Promise<string[]> {
  if(credential.chatgpt || credential.sharedQuota)throw new ModelProviderError(credential.provider,"request");
  const {baseUrl,headers}=gatewayOptions(credential);
  const timeout=AbortSignal.timeout(12_000);
  const signal=cancel ? AbortSignal.any([cancel,timeout]) : timeout;
  try {
    // Some gateways serve the catalog at the root but require /v1 for generation.
    const catalog=credential.provider==="custom" ? credential.baseUrl : baseUrl;
    signal.throwIfAborted();
    let response=await send(catalog+"/models",headers,signal);
    signal.throwIfAborted();
    if (response.status===404 && catalog!==baseUrl) response=await send(baseUrl+"/models",headers,signal);
    if (!response.ok) throw new ModelProviderError(credential.provider,failureCode(response.status),response.status);
    const payload=await response.json();
    const rows:unknown[]=Array.isArray(payload) ? payload : payload?.data ?? payload?.models;
    if (!Array.isArray(rows)) throw new ModelProviderError(credential.provider,"invalid-output");
    const ids=new Set<string>();
    for (const row of rows) {
      const value=typeof row==="object" && row && "id" in row ? row.id : row;
      if (isModelId(value) && !value.includes(credential.apiKey)) ids.add(value);
      if (ids.size>=2000) break;
    }
    return [...ids];
  } catch (error) {
    cancel?.throwIfAborted();
    if (error instanceof ModelProviderError) throw error;
    throw new ModelProviderError(credential.provider,signal.aborted ? "timeout" : "unavailable");
  }
}

async function callModel(credential:ModelCredential,request:TextModelRequest|ModelRequest,fetcher:typeof fetch):Promise<string> {
  const { provider, model, apiKey } = credential;
  request.signal?.throwIfAborted();
  const { instructions, input, timeoutMs, pngDataUrl, imageDetail = "low" } = request;
  const maxOutputTokens = credential.sharedQuota ? Math.min(request.maxOutputTokens, 8192) : request.maxOutputTokens;
  const format = "schema" in request ? request : null;
  const pngPrefix = "data:image/png;base64,";
  const images = request.imageDataUrls ?? (pngDataUrl ? [pngDataUrl] : []);
  if (!isModelProvider(provider)) throw new TypeError("Unknown model provider");
  const plan=!!credential.chatgpt;
  if (!isModelId(model) || typeof apiKey !== "string" || !(plan ? /^[!-~]{8,32768}$/ : /^[!-~]{8,1024}$/).test(apiKey) ||
    (pngDataUrl !== undefined && (!pngDataUrl.startsWith(pngPrefix) || request.imageDataUrls)) ||
    images.some(url=>!/^data:image\/(png|jpeg);base64,/.test(url))) throw new ModelProviderError(provider, "request");
  const {custom,protocol,baseUrl,headers}=gatewayOptions(credential);
  const endpoint = baseUrl + apiPaths[protocol];
  const payload = JSON.stringify(input);
  const isAnthropic = protocol === "messages";
  const isOpenAI = provider === "openai";

  // Compatible gateways do not all implement native structured output. Include the
  // schema in the instruction and keep the same validation after parsing the reply.
  const system = (custom || plan) && format ? instructions + "\n只返回符合此 Schema 的 JSON 对象，不加围栏或说明。转义换行、引号和公式反斜杠。\n" + JSON.stringify(format.schema) : instructions;
  const body = protocol === "chat" ? {
    model, max_tokens:maxOutputTokens, stream:false,
    messages:[{role:"system",content:system},{role:"user",content:images.length ? [
      {type:"text",text:payload},...images.map(url=>({type:"image_url",image_url:{url,detail:imageDetail}})),
    ] : payload}],
  } : isAnthropic ? {
    model, system, max_tokens: maxOutputTokens,
    messages: [{ role: "user", content: images.length ? [
      { type: "text", text: payload },
      ...images.map(url=>({ type: "image", source: { type: "base64", media_type: url.slice(5,url.indexOf(";")), data: url.slice(url.indexOf(",")+1) } })),
    ] : payload }],
    ...(!custom && format && {output_config:{format:{type:"json_schema",schema:format.schema}}}),
  } : {
    model, instructions:system, ...(!plan && {max_output_tokens: maxOutputTokens}),
    ...(isOpenAI || custom ? { store: false } : { reasoning: { effort: "none" } }),
    input: images.length || custom || plan ? [{ role: "user", content: [
      { type: "input_text", text: payload }, ...images.map(url=>({ type: "input_image", image_url: url, detail: imageDetail })),
    ] }] : payload,
    ...(!custom && format && {text:{format:{type:"json_schema",name:format.name,schema:format.schema,...(isOpenAI && {strict:true})}}}),
  };

  const timeout=AbortSignal.timeout(timeoutMs);
  const signal=request.signal ? AbortSignal.any([request.signal,timeout]) : timeout;
  function transportFailure(fallback:"unavailable"|"invalid-output"){
    const error=new ModelProviderError(provider,signal.aborted ? "timeout" : fallback);
    if(plan && signal.aborted)error.message=`等待 ChatGPT 回复超过 ${Math.ceil(timeoutMs/1000)} 秒，已停止本次请求。请缩短问题或稍后重试。`;
    return error;
  }
  let response: Response;
  let buffered=false;
  const onBuffered=()=>{
    if(!buffered && request.onText)request.onDelivery?.("batch");
    buffered=true;
  };
  try {
    const send=async(stream:boolean)=>{
      const serialized=JSON.stringify(stream ? {...body,stream:true} : body);
      if (credential.sharedQuota) {
        const message = sharedProviderError(Buffer.byteLength(serialized), images);
        if (message) {
          const error = new ModelProviderError(provider, "request", 413);
          error.message = message;
          throw error;
        }
        signal.throwIfAborted();
        return sendSharedCall(credential,endpoint,serialized,signal);
      }
      headers.set("Accept",plan ? "text/event-stream" : stream ? "text/event-stream, application/json" : "application/json");
      if(plan && fetcher===fetch)return planFetch(endpoint,{method:"POST",headers,body:serialized,signal});
      if(custom && fetcher===fetch)return requestGateway(endpoint,headers,signal,serialized);
      return fetcher(endpoint,{method:"POST",headers,body:serialized,cache:"no-store",redirect:"error",signal});
    };
    const canStream=!credential.sharedQuota || (format && ["whyboard_start","whyboard_ask","whyboard_concept_ask","whyboard_study_agent"].includes(format.name));
    response=await send(plan || (!!canStream && !!request.onText));
    // Some compatible gateways reject the stream option before generation starts.
    if(!credential.sharedQuota && !plan && request.onText && [400,406,415,422,501].includes(response.status)){
      await response.body?.cancel().catch(()=>{});
      signal.throwIfAborted();
      onBuffered();
      response=await send(false);
    }
  } catch (error) {
    if (error instanceof ModelProviderError) throw error;
    request.signal?.throwIfAborted();
    const failure=transportFailure("unavailable");
    if(plan && !signal.aborted)failure.message=error instanceof Error && error.name==="DesktopConnectionError" ?
      "未能通过系统代理连接 ChatGPT（CG-06）。请检查代理和网络连接。" : "未收到 ChatGPT 的响应（CG-07），请检查网络后重试。";
    throw failure;
  }
  if (!response.ok) {
    void response.body?.cancel().catch(()=>{});
    const error=new ModelProviderError(provider, failureCode(response.status), response.status);
    if(plan)error.message=planFailure(response.status);
    if(credential.sharedQuota)error.message=response.status===429 ? "请求过于频繁或额度已用完，请稍后再试。" : "官方基础模型暂时不可用，请稍后重试或在设置里切换接入方式。";
    if (request.imageDataUrls?.length && [400,413,415,422].includes(response.status)) {
      error.message=response.status===413 ? "服务商限制了图片大小，请缩小图片或分次提交。" : "服务商未接受带图请求，请确认模型和接口支持图片，或移除图片后重试。";
    }
    throw error;
  }
  if (response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
    void response.body?.cancel().catch(()=>{});
    const failure=new ModelProviderError(provider,"request");
    if(plan)failure.message="ChatGPT 接口返回了网页（CG-08），请检查网络和系统代理。";
    throw failure;
  }

  function readBatch(value:unknown){
    const result=value as ModelOutput | null;
    request.signal?.throwIfAborted();
    if(protocol==="responses"){
      const text=result && responseText(result);
      if(!text?.trim())throw new ModelProviderError(provider,"invalid-output");
      return text;
    }
    // Some compatible gateways report provider errors in a successful HTTP envelope.
    if (result?.status==="failed" || (result && typeof result==="object" && "error" in result && result.error)) {
      throw new ModelProviderError(provider,"request");
    }
    if (result?.choices?.[0]?.finish_reason==="length" || result?.stop_reason==="max_tokens") {
      throw new ModelProviderError(provider,"truncated");
    }
    if (protocol==="chat") {
      const choice=result?.choices?.[0];
      const content=choice?.message?.content;
      if (choice?.message?.refusal || (choice?.finish_reason && choice.finish_reason!=="stop") ||
          (Array.isArray(content) && content.some(item=>item?.type==="refusal"))) {
        throw new ModelProviderError(provider,"invalid-output",undefined,false);
      }
      const text=Array.isArray(content) ? content.filter(item=>item.type==="text").map(item=>item.text).join("") : content;
      if (typeof text!=="string" || !text.trim()) throw new Error();
      return text;
    }
    const segments = result?.stop_reason === "end_turn" ? result.content : undefined;
    if (segments?.some(block=>block?.type==="refusal") || result?.stop_reason==="refusal" ||
        result?.incomplete_details?.reason==="content_filter") throw new ModelProviderError(provider,"invalid-output",undefined,false);
    if (!Array.isArray(segments)) throw new Error();
    const output = segments.filter(block => block?.type === "text" && typeof block.text === "string")
      .map(block => block.text).join("");
    if (!output.trim()) throw new Error();
    return output;
  }
  try {
    if(plan){
      if(!response.body)throw new StreamFailure("empty");
      return await readModelStream(response.body,"responses",request.onText ?? (()=>{}),signal,
        ()=>request.onDelivery?.("reasoning"),kind=>request.onDelivery?.(kind),true);
    }
    if(custom && !credential.sharedQuota && request.onText && response.body && !buffered){
      return await readModelStream(response.body,protocol,request.onText,signal,
        ()=>request.onDelivery?.("reasoning"),kind=>request.onDelivery?.(kind),true,readBatch);
    }
    if(request.onText && response.body && response.headers.get("content-type")?.toLowerCase().includes("text/event-stream")){
      request.onDelivery?.("stream");
      return await readModelStream(response.body,protocol,request.onText,signal,()=>request.onDelivery?.("reasoning"),undefined,!credential.sharedQuota);
    }
    onBuffered();
    return readBatch(await response.json());
  } catch (error) {
    if (error instanceof ModelProviderError) throw error;
    request.signal?.throwIfAborted();
    if(error instanceof StreamFailure && !signal.aborted){
      if(error.reason==="usage-limit" || error.reason==="usage-unavailable"){
        const limited=error.reason==="usage-limit";
        const failure=new ModelProviderError(provider,limited ? "rate-limit" : "unavailable",limited ? 429 : 503);
        if(plan)failure.message=limited ? planFailure(429) : "ChatGPT 暂时无法确认订阅用量，请稍后重试。";
        throw failure;
      }
      if(error.reason==="truncated")throw new ModelProviderError(provider,"truncated",undefined,!plan);
      if(error.reason==="failed"){
        const failure=new ModelProviderError(provider,"request");
        if(plan)failure.message="ChatGPT 报告生成失败（CG-09），请稍后重试。";
        throw failure;
      }
      const readErrors={
        "bad-event":"ChatGPT 的回复流中有无法读取的数据（CG-01），已停止接收。",
        "bad-json":"ChatGPT 返回的数据不完整（CG-02），请检查网络后重试。",
        empty:"ChatGPT 没有返回可显示的正文（CG-03），请检查所选模型。",
        oversized:"ChatGPT 的回复超过接收上限（CG-04），请分段提问。",
      };
      if(error.reason in readErrors){
        const failure=new ModelProviderError(provider,"invalid-output",undefined,false);
        if(plan)failure.message=readErrors[error.reason as keyof typeof readErrors];
        throw failure;
      }
      const interrupted=error.reason==="interrupted";
      const failure=new ModelProviderError(provider,interrupted ? "unavailable" : "invalid-output",undefined,false);
      if(plan)failure.message=interrupted ? "ChatGPT 回复中断，未收到完整答案，请稍后重试。" : "ChatGPT 未能完成这次回答，请调整问题后重试。";
      throw failure;
    }
    if(plan && !signal.aborted){
      const failure=new ModelProviderError(provider,"unavailable");
      failure.message="接收 ChatGPT 回复时连接中断或数据无法读取（CG-05）。请检查网络和系统代理。";
      throw failure;
    }
    // A socket closing mid-stream is a transport failure. Replaying as a
    // format correction could charge twice for the same generation.
    if(credential.sharedQuota || (custom && request.onText) || response.headers.get("content-type")?.toLowerCase().includes("text/event-stream"))
      throw transportFailure("unavailable");
    throw transportFailure("invalid-output");
  }
}

export function requestModelText(credential:ModelCredential,request:TextModelRequest,fetcher:typeof fetch=fetch) {
  return withModelRecovery(request,query=>callModel(credential,query,fetcher));
}

export async function requestStructuredModel(credential:ModelCredential,request:ModelRequest,fetcher:typeof fetch=fetch):Promise<unknown> {
  return withModelRecovery(request,async query=>{
    const output=await callModel(credential,query,fetcher);
    try {
      const value=parseModelJson(output);
      if ("type" in query.schema && query.schema.type==="object" && (!value || typeof value!=="object" || Array.isArray(value))) throw new SyntaxError();
      return value;
    } catch (error) {
      const truncated=error instanceof IncompleteModelJson;
      const failure=new ModelProviderError(credential.provider,truncated ? "truncated" : "invalid-output",undefined,!credential.chatgpt);
      if(credential.chatgpt)failure.message=truncated ? "ChatGPT 的回答被截断（CG-10），请尝试分段提问。" :
        "ChatGPT 已回复，但格式不符合学习页要求（CG-11）。请尝试简化问题，或在模型设置中选择其他模型。";
      throw failure;
    }
  });
}

export async function testModelCredential(credential: ModelCredential, fetcher: typeof fetch = fetch, signal?:AbortSignal): Promise<void> {
  await withModelRecovery({
    name: "connection_check",
    schema: { type: "object", additionalProperties: false, required: ["ok"], properties: { ok: { type: "boolean", enum: [true] } } },
    instructions: "Return only the JSON object {\"ok\":true}.", input: { check: "connection" }, maxOutputTokens: 1200, timeoutMs: 20_000,signal,
  },async query=>{
    const result = await requestStructuredModel(credential,query,fetcher) as {ok?:boolean} | null;
    if (result?.ok !== true) throw new ModelProviderError(credential.provider,"invalid-output",undefined,result?.ok!==false);
  });
}
