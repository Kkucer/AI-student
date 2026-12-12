"use client";

import { useEffect, useState } from "react";
import { isModelProvider, type ModelProvider } from "@/lib/tutor-provider";

export type Connection = {configured: boolean; scope: "local" | "account" | "unavailable"; provider?: ModelProvider; model?: string; reason?: string};
export const settingsEndpoint = "/api/tutor/settings";
export function readConnection(data: unknown): Connection {
  if (typeof data !== "object" || !data) throw new Error("模型设置返回了无效数据，请重试。");
  const value = data as Record<string,unknown>;
  if (typeof value.configured !== "boolean" || !["local","account","unavailable"].includes(String(value.scope))) throw new Error("暂时无法读取模型设置，请重试。");
  return {configured:value.configured,scope:value.scope as Connection["scope"],provider:isModelProvider(value.provider)?value.provider:undefined,
    model:typeof value.model === "string" ? value.model : undefined,reason:typeof value.reason === "string" ? value.reason : undefined};
}
export function useConnection() {
  const [connection,setConnection] = useState<Connection | null>(null);
  const [error,setError] = useState("");
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void fetch(settingsEndpoint,{cache:"no-store",signal:request.signal}).then(async response => {
      if (!response.ok) throw new Error("读取模型设置失败，请重试。");
      const result = readConnection(await response.json());
      if (!request.signal.aborted) { setConnection(result); setError(""); }
    }).catch(() => { if (!request.signal.aborted) setError("暂时读不到模型设置，请检查本地服务后重试。"); });
    return () => request.abort();
  },[retry]);
  return {connection, error, setConnection, reload:()=>setRetry(count=>count+1)};
}
