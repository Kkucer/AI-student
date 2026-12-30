import { origin, providers, policy } from "./policy.mjs";
import { readBoundedBody } from "../../web/lib/bounded-body.ts";

// Only request objects reconstructed inside Study.fetch can obtain a session.
// No auth headers, cookies, provider keys or client-selected URLs enter domain logic.
const sessions = new WeakMap(), contexts = new WeakMap();
export const applicationOrigin = () => origin;
export const loadStudySession = async request => sessions.get(request) ?? null;
export const allowedSharedCredential = credential => contexts.has(credential);
export function requestGateway() { throw Error("Custom transport disabled"); }
export function planFailure() { return "Unavailable"; }
export function planFetch() { throw Error("ChatGPT subscription transport disabled"); }

export function bindSession(request, ctx) {
  const {uid,model,caps}=ctx;
  const credential={
    ...(model==="deepseek-flash" ? {provider:"deepseek"} :
      {provider:"custom", providerName:"Whyboard 官方", baseUrl:"https://xhyapi.com/v1", protocol:"responses"}),
    model, apiKey:"whyboard-internal-placeholder", sharedQuota:{owner:uid,perUser:caps.dailyLimits[model]},
  };
  sessions.set(request,{owner:"visitor:"+uid,credential});
  contexts.set(credential,ctx);
}

// Reserve the visitor's model quota and a concurrency slot before every
// provider request, including schema retries.
export async function sendSharedCall(credential, endpoint, serialized, signal) {
  const {env,uid,model,ledger,deadline}=contexts.get(credential);
  const provider=providers.get(model), caps=policy(env);
  const body=JSON.parse(serialized);
  if (!caps || provider?.url!==endpoint || body.model!==model ||
      !Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens<1 || body.max_output_tokens>8192) throw Error();
  const combined=AbortSignal.any([deadline,signal]);
  combined.throwIfAborted();
  const lease=ledger.admit("call",uid,model,caps);
  if (!lease) return new Response(null,{status:429});
  try {
    // A storage failure must not turn into an unmetered provider request.
    await ledger.store.sync();
    combined.throwIfAborted();
    const key=env[provider.key];
    const response=await fetch(provider.url,{
      method:"POST", redirect:"error",signal:combined,
      headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json","Accept":"application/json"},
      body:serialized,
    });
    if (!response.ok || response.headers.get("content-type")?.split(";")[0].trim()!=="application/json") {
      await response.body?.cancel();
      return new Response(null,{status:response.status===429 ? 429 : 502});
    }
    // Validate the complete response before any previews. Never pass through
    // upstream errors, headers, redirect destinations or reflected credentials.
    const data=JSON.parse((await readBoundedBody(response,1048576,90000)).toString("utf8"));
    const secrets=[...providers.values()].map(p=>env[p.key]).filter(Boolean);
    const check=value=>{
      if (typeof value==="string" && secrets.some(s=>value.includes(s))) throw Error();
      if (value && typeof value==="object") for (const [k,v] of Object.entries(value)) {check(k);check(v);}
    };
    check(data);
    if (data?.status!=="completed" && data?.status!=="incomplete") throw Error();
    return Response.json(data);
  } finally {ledger.release(lease);}
}
