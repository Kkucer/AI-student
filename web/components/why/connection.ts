"use client";

import { useEffect, useState } from "react";
import { isModelProvider, isOfficialModel, officialModels, readTarget, type CustomTarget, type ModelProvider } from "@/lib/tutor-provider";

export type Connection = {
  configured: boolean; scope: "local" | "browser" | "account" | "unavailable";
  localDefault?: boolean; temporary?: boolean; shared?: boolean; sharedSite?: string; sharedDailyLimit?: number;
  basic?:{site?:string;models?:string[];dailyLimits?:Record<string,number>};
  provider?: ModelProvider; model?: string; reason?: string; chatgpt?:string;
} & Partial<CustomTarget>;
export const settingsEndpoint = "/api/tutor/settings";
export function officialName(id?:string){
  return isOfficialModel(id) ? officialModels[id] : "官方模型";
}
export function settingsFailure(local:boolean,timeout=false) {
  const problem=timeout ? "设置服务响应超时。" : "浏览器连不上设置服务。";
  return problem+(local ? "请重新双击「启动.command」，在打开的页面重试。" : "请检查网络和站点服务后重试。");
}
export async function settingsJson(response:Response) {
  const data=await response.json().catch(()=>null);
  if (!data || typeof data!=="object" || Array.isArray(data)) {
    throw new Error("设置服务没有返回有效结果，请重新启动工作台后重试。");
  }
  if (!response.ok) throw new Error(typeof data.error==="string" ? data.error : "设置服务暂时不可用，请稍后重试。");
  return data;
}
export async function getConnection(signal:AbortSignal) {
  const response=await fetch(settingsEndpoint,{cache:"no-store",signal});
  return readConnection(await settingsJson(response));
}
export function readConnection(data: unknown): Connection {
  if (typeof data !== "object" || !data) throw new Error("模型设置返回了无效数据，请重试。");
  const value = data as Record<string,unknown>;
  if (typeof value.configured !== "boolean" || !["local","browser","account","unavailable"].includes(String(value.scope))) throw new Error("暂时无法读取模型设置，请重试。");
  const target=value.provider==="custom" ? readTarget(value,value.scope==="local") : undefined;
  if (value.provider==="custom" && !target) throw new Error("无法读取保存的自定义接口，请重试。");
  return {...target,configured:value.configured,scope:value.scope as Connection["scope"],provider:isModelProvider(value.provider)?value.provider:undefined,
    localDefault:value.scope==="local" && value.localDefault===true,
    temporary:value.scope==="local" && value.temporary===true,
    chatgpt:value.scope==="local" && typeof value.chatgpt==="string" ? value.chatgpt : undefined,
    shared:value.shared===true,sharedSite:typeof value.sharedSite==="string" ? value.sharedSite : undefined,
    basic:value.basic && typeof value.basic==="object" ? value.basic as Connection["basic"] : undefined,
    sharedDailyLimit:typeof value.sharedDailyLimit==="number" ? value.sharedDailyLimit : undefined,
    model:typeof value.model === "string" ? value.model : undefined,reason:typeof value.reason === "string" ? value.reason : undefined};
}
const connectionChannel = "whyboard:connection-changed";
export function announceConnectionChange() {
  // Invalidate the other tabs' cached status without broadcasting any settings.
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(connectionChannel);
  channel.postMessage("reload");
  channel.close();
}
export function useConnection(watch = true) {
  const [connection,setConnection] = useState<Connection | null>(null);
  const [error,setError] = useState("");
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    if (!watch || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(connectionChannel);
    channel.onmessage = () => setRetry(count => count + 1);
    return () => channel.close();
  }, [watch]);
  useEffect(() => {
    const request = new AbortController();
    const timeout=AbortSignal.timeout(12_000);
    void getConnection(AbortSignal.any([request.signal,timeout])).then(result => {
      if (!request.signal.aborted) { setConnection(result); setError(""); }
    }).catch(error => {
      const local=["127.0.0.1","localhost","[::1]"].includes(window.location.hostname);
      if (!request.signal.aborted) setError(error instanceof Error && !(error instanceof TypeError) && !timeout.aborted ?
        error.message : settingsFailure(local,timeout.aborted));
    });
    return () => request.abort();
  },[retry]);
  return {connection, error, setConnection, reload:()=>setRetry(count=>count+1)};
}
