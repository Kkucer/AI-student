"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAccount } from "@/lib/account-sync";
import { readGitHubProfile, type GitHubProfile, type GitHubSettings as ConnectionSettings } from "@/lib/github";
import "./tutor-provider-settings.css";

type Operation = "test" | "save" | "disconnect";
const endpoint = "/api/github/settings";
const initialProfile: GitHubProfile = { repository: "", branch: "main", codeDirectory: "", notesDirectory: "notes", allowWrite: false };

async function requestSettings(options: RequestInit) {
  const response = await fetch(endpoint, { ...options, cache: "no-store" });
  const value = await response.json().catch(() => null) as (Partial<ConnectionSettings> & { ok?: boolean; error?: string }) | null;
  if (!response.ok || !value) throw new Error(typeof value?.error === "string" ? value.error : "GitHub 设置暂时无法读取，请重试。");
  return value;
}

function readSettings(value: Awaited<ReturnType<typeof requestSettings>>): ConnectionSettings {
  const { scope, configured } = value;
  const profile = readGitHubProfile(value.profile);
  if ((scope !== "local" && scope !== "account" && scope !== "unavailable") || typeof configured !== "boolean" || (configured && !profile)) {
    throw new Error("返回的 GitHub 设置格式无效。");
  }
  return { scope, configured, profile: profile ?? undefined, reason: typeof value.reason === "string" ? value.reason : undefined };
}

export function GitHubSettings() {
  const { account, status } = useAccount();
  return <GitHubSettingsForm key={account?.id ?? status} waiting={status === "loading"} />;
}

function GitHubSettingsForm({ waiting }: { waiting: boolean }) {
  const [settings, setSettings] = useState<ConnectionSettings | null>(null);
  const [profile, setProfile] = useState<GitHubProfile>(initialProfile);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const tokenInput = useRef<HTMLInputElement>(null);
  const mutation = useRef<AbortController | null>(null);
  const canKeepToken = settings?.profile?.repository.toLowerCase() === profile.repository.trim().toLowerCase();

  useEffect(() => {
    if (waiting) return;
    const request = new AbortController();
    void requestSettings({ signal: request.signal }).then(readSettings).then(value => {
      if (request.signal.aborted) return;
      setSettings(value);
      setProfile(value.profile ?? initialProfile);
    }).catch(() => { if (!request.signal.aborted) setLoadFailed(true); });
    return () => request.abort();
  }, [waiting, loadAttempt]);

  useEffect(() => () => mutation.current?.abort(), []);

  function update<K extends keyof GitHubProfile>(field: K, value: GitHubProfile[K]) {
    setProfile(current => ({ ...current, [field]: value }));
    setFeedback(null);
  }

  async function perform(action: Operation, form?: HTMLFormElement) {
    if (mutation.current || !settings || settings.scope === "unavailable" || (form && !form.reportValidity())) return;
    const token = action === "disconnect" ? undefined : tokenInput.current?.value.trim() || undefined;
    const request = new AbortController();
    mutation.current = request;
    setOperation(action);
    setFeedback(null);
    const options: RequestInit = { signal: request.signal, method: action === "test" ? "POST" : action === "save" ? "PUT" : "DELETE" };
    if (action !== "disconnect") {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify({ ...profile, token });
    }
    try {
      const value = await requestSettings(options);
      if (request.signal.aborted) return;
      if (action === "test") {
        if (value.ok !== true) throw new Error("未能验证 GitHub 读取权限。");
        setFeedback({ message: "可以读取所选仓库与分支。" });
      } else {
        const saved = readSettings(value);
        setSettings(saved);
        setProfile(saved.profile ?? initialProfile);
        if (tokenInput.current) tokenInput.current.value = "";
        setFeedback({ message: action === "save" ? "GitHub 连接已保存。" : "已断开 GitHub 连接。" });
      }
    } catch (error) {
      if (!request.signal.aborted) {
        const detail = error instanceof Error && error.name !== "TypeError" ? error.message : "暂时无法连接 GitHub，请重试。";
        setFeedback({ message: token ? detail.replaceAll(token, "••••") : detail, error: true });
      }
    } finally {
      if (mutation.current === request) mutation.current = null;
      if (!request.signal.aborted) setOperation(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform("save", event.currentTarget);
  }
  const inputs = [
    ["仓库", "repository", "owner/repo", true],
    ["分支", "branch", "main", true],
    ["代码目录", "codeDirectory", "留空表示仓库根目录", false],
    ["笔记目录", "notesDirectory", "留空表示仓库根目录", false],
  ] as const;

  return <section className="settings-card account-card provider-settings-card github-settings" aria-labelledby="github-heading">
    <h2 id="github-heading">GitHub 连接</h2>
    <p>选择代码诊断和 Markdown 笔记同步使用的仓库范围。</p>
    {loadFailed ? <button type="button" className="secondary-button" onClick={() => { setLoadFailed(false); setLoadAttempt(value => value + 1); }}>重新读取 GitHub 设置</button>
      : !settings ? <p role="status">正在读取 GitHub 设置…</p>
        : settings.scope === "unavailable" ? <p role="status">{settings.reason || "当前环境暂无法保存 GitHub 连接。"}</p>
          : <>
            <p className="provider-scope" role="status">{settings.profile ? `已连接 ${settings.profile.repository} · ${settings.profile.branch}` : "尚未连接"}{settings.reason && ` · ${settings.reason}`}</p>
            <form className="provider-form" onSubmit={submit} aria-busy={!!operation}>
              <fieldset className="provider-fields" disabled={!!operation}>
                {inputs.map(([label, field, placeholder, required]) => <label key={field}>{label}
                  <input value={profile[field]} placeholder={placeholder} required={required} autoComplete="off" spellCheck={false}
                    maxLength={400} onChange={event => update(field, event.target.value)} />
                </label>)}
                <label className="github-token-field">细粒度访问令牌
                  <input ref={tokenInput} type="password" required={!canKeepToken} placeholder={canKeepToken ? "留空保留已保存的令牌" : "输入 GitHub fine-grained token"}
                    autoComplete="new-password" spellCheck={false} maxLength={300} onChange={() => setFeedback(null)} />
                </label>
              </fieldset>
              <label className="github-write-option">
                <input type="checkbox" checked={profile.allowWrite} disabled={!!operation} onChange={event => update("allowWrite", event.target.checked)} />
                <span>允许推送笔记<small>启用后需要令牌具备该仓库的 Contents 写入权限。实际推送在笔记页确认。</small></span>
              </label>
              <div className="settings-options">
                <button type="submit" className="primary-button" disabled={!!operation}>{operation === "save" ? "正在保存…" : "保存 GitHub 连接"}</button>
                <button type="button" className="secondary-button" disabled={!!operation}
                  onClick={event => void perform("test", event.currentTarget.form ?? undefined)}>{operation === "test" ? "正在测试…" : "测试读取"}</button>
                {settings.configured && <button type="button" className="secondary-button provider-delete" disabled={!!operation}
                  onClick={() => { if (window.confirm("断开此 GitHub 连接并移除保存的令牌？")) void perform("disconnect"); }}>断开连接</button>}
              </div>
            </form>
            {feedback && <p className={feedback.error ? "provider-error" : "provider-success"} role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
            {settings.configured && <div className="settings-options github-settings-links"><Link className="text-button" href="/diagnostics">打开作业诊断</Link><Link className="text-button" href="/notes">打开学习笔记</Link></div>}
          </>}
  </section>;
}
