"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { isModelId, isModelProvider, modelProviders, type ModelProvider } from "@/lib/tutor-provider";
import "./tutor-provider-settings.css";

type Settings = {
  scope: "local" | "account" | "unavailable";
  configured: boolean;
  provider?: ModelProvider;
  model?: string;
  reason?: string;
};
type Operation = "save" | "test" | "delete";
type Feedback = { text: string; kind: "error" | "success" };
const endpoint = "/api/tutor/settings";

async function sendRequest(url: string, options: RequestInit, secret?: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const payload: unknown = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object") throw new Error("模型设置服务暂时不可用，请重试。");
  const value = payload as Record<string, unknown>;
  if (!response.ok || typeof value.error === "string") {
    const message = typeof value.error === "string" ? value.error : "模型设置操作失败，请重试。";
    throw new Error(secret ? message.replaceAll(secret, "••••") : message);
  }
  return value;
}

function readSettings(value: Record<string, unknown>): Settings {
  const { scope, configured, provider, model, reason } = value;
  if ((scope !== "local" && scope !== "account" && scope !== "unavailable") || typeof configured !== "boolean") {
    throw new Error("暂时无法读取模型设置，请重试。");
  }
  return {
    scope, configured, provider: isModelProvider(provider) ? provider : undefined,
    model: isModelId(model) ? model : undefined, reason: typeof reason === "string" ? reason : undefined,
  };
}

export function TutorProviderSettings({ onChange }: { onChange: (provider: ModelProvider | undefined) => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [provider, setProvider] = useState<ModelProvider>("openai");
  const [model, setModel] = useState(modelProviders.openai.defaultModel);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const active = modelProviders[provider];
  const useSavedKey = settings?.configured === true && settings.provider === provider;
  const busy = operation !== null;

  useEffect(() => {
    const controller = new AbortController();
    void sendRequest(endpoint, { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      const saved = readSettings(value);
      const currentProvider = saved.provider ?? "openai";
      setProvider(currentProvider);
      setModel(saved.model ?? modelProviders[currentProvider].defaultModel);
      setSettings(saved);
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(error instanceof Error && error.name !== "TypeError" ? error.message : "暂时无法连接模型设置服务，请重试。");
    });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => () => request.current?.abort(), []);

  async function perform(action: Operation, form?: HTMLFormElement) {
    if (request.current || !settings || settings.scope === "unavailable") return;
    if (form && !form.reportValidity()) return;

    const apiKey = action === "delete" ? undefined : keyInput.current?.value.trim() || undefined;
    const modelId = model.trim();
    if (action !== "delete" && !isModelId(modelId)) {
      setFeedback({ text: "请输入有效的模型 ID。", kind: "error" });
      return;
    }
    if (action !== "delete" && !apiKey && !useSavedKey) {
      setFeedback({ text: "请输入所选提供商的 API Key。", kind: "error" });
      keyInput.current?.focus();
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    const sendInput = action === "save" || (action === "test" && (apiKey !== undefined || modelId !== settings.model));
    const options: RequestInit = {
      signal: controller.signal,
      method: action === "save" ? "PUT" : action === "test" ? "POST" : "DELETE",
    };
    if (sendInput) {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify({ provider, model: modelId, apiKey });
    }

    setOperation(action);
    setFeedback(null);
    try {
      const result = await sendRequest(action === "test" ? `${endpoint}/test` : endpoint, options, apiKey);
      if (controller.signal.aborted) return;
      if (action === "test") {
        if (result.ok !== true) throw new Error("连接测试未完成，请重试。");
        setFeedback({ text: `${active.label} 连接成功。`, kind: "success" });
        return;
      }

      const saved = readSettings(result);
      const currentProvider = saved.provider ?? provider;
      setSettings(saved);
      setProvider(currentProvider);
      setModel(saved.model ?? modelProviders[currentProvider].defaultModel);
      if (keyInput.current) keyInput.current.value = "";
      setFeedback({ text: action === "save" ? "模型设置已保存。" : "已删除模型设置。", kind: "success" });
      onChange(saved.provider);
    } catch (error) {
      if (!controller.signal.aborted) {
        setFeedback({
          text: error instanceof Error && error.name !== "TypeError" ? error.message : "暂时无法连接模型设置服务，请重试。",
          kind: "error",
        });
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setOperation(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform("save", event.currentTarget);
  }

  return <section className="settings-card account-card provider-settings-card" aria-labelledby="provider-heading">
    <h2 id="provider-heading">模型连接</h2>
    {loadError ? <>
      <p role="alert" className="provider-error">{loadError}</p>
      <button type="button" className="secondary-button" onClick={() => { setLoadError(""); setReload(value => value + 1); }}>重新加载</button>
    </> : !settings ? <p role="status">正在读取模型设置…</p> : settings.scope === "unavailable" ? (
      <p role="status">{settings.reason || "当前工作台无法保存模型配置，可继续使用本地演示。"}</p>
    ) : <>
      <p className="provider-scope" role="status">
        {settings.scope === "account" ? "当前账户" : "本机服务"} · {settings.configured
          ? `已配置${settings.provider ? ` ${modelProviders[settings.provider].label}` : ""}${settings.model ? ` · ${settings.model}` : ""}`
          : "尚未配置"}
      </p>
      <form className="provider-form" onSubmit={submit} aria-busy={busy}>
        <fieldset className="provider-fields" disabled={busy}>
          <label>提供商
            <select value={provider} onChange={event => {
              if (!isModelProvider(event.target.value)) return;
              const next = event.target.value;
              setProvider(next);
              setModel(settings.provider === next ? settings.model ?? modelProviders[next].defaultModel : modelProviders[next].defaultModel);
              if (keyInput.current) keyInput.current.value = "";
              setFeedback(null);
            }}>
              {Object.entries(modelProviders).map(([id, details]) => <option key={id} value={id}>{details.label}</option>)}
            </select>
          </label>
          <label>官方 API 地址
            <input value={active.baseUrl} readOnly spellCheck={false} />
          </label>
          <label>模型 ID
            <input value={model} required maxLength={160} autoComplete="off" spellCheck={false} list="tutor-model-options" onChange={event => {
              setModel(event.target.value);
              setFeedback(null);
            }} />
            <datalist id="tutor-model-options">
              {active.models.map(option => <option key={option.id} value={option.id}>{option.label}{option.vision ? " · 支持图片" : ""}</option>)}
            </datalist>
          </label>
          <label>API Key
            <input ref={keyInput} type="password" required={!useSavedKey} maxLength={1024} autoComplete="new-password" spellCheck={false}
              placeholder={useSavedKey ? "留空保留已保存的密钥" : "输入所选提供商的密钥"} onChange={() => setFeedback(null)} />
          </label>
        </fieldset>
        <div className="settings-options">
          <button type="submit" className="primary-button" disabled={busy}>{operation === "save" ? "正在保存…" : "保存设置"}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={event => void perform("test", event.currentTarget.form ?? undefined)}>{operation === "test" ? "正在测试…" : "测试连接"}</button>
          {settings.configured && <button type="button" className="secondary-button provider-delete" disabled={busy} onClick={() => {
            if (window.confirm("删除这份模型配置及其 API Key？")) void perform("delete");
          }}>{operation === "delete" ? "正在删除…" : "删除配置"}</button>}
        </div>
      </form>
      {feedback && <p className={`provider-${feedback.kind}`} role={feedback.kind === "error" ? "alert" : "status"}>{feedback.text}</p>}
    </>}
  </section>;
}
