"use client";

import { Cloud, LogIn } from "lucide-react";
import { useState, type FormEvent } from "react";
import { accountAction, checkAccount, importGuestWorkspace, resolveWorkspace, syncWorkspace, useAccount, workspaceBackup } from "@/lib/account-sync";

function summary(path: string) {
  if (path.includes("/sessions/")) return "课堂推导、追问或白板";
  if (path.includes("notes")) return "补充笔记";
  if (path.includes("reviews")) return "复习卡";
  if (path.includes("diagnostics")) return "作业诊断";
  if (path.endsWith("/theme")) return "主题";
  return "工作台记录";
}

export function AccountSettings({ confirmation }: { confirmation?: "failed" | "unavailable" }) {
  const { account, enabled, status, message, conflicts } = useAccount();
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const authenticated = account && status !== "expired";

  async function run(task: () => Promise<unknown> | void) {
    setFeedback("");
    setBusy(true);
    try { await task(); }
    catch (error) { setFeedback(error instanceof Error ? error.message : "操作失败，可以重试。"); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void run(async () => {
      await accountAction(registering ? "register" : "login", String(values.get("email") ?? ""), String(values.get("password") ?? ""));
      form.reset();
    });
  }

  return <section className="settings-card account-card" aria-labelledby="account-heading">
    <h2 id="account-heading">账户与同步</h2>
    {confirmation && !authenticated && <p className="validation" role="status">{confirmation === "unavailable"
      ? "暂时无法验证邮箱，恢复连接后可从邮件重新打开链接。" : "邮箱验证链接无效或已过期。请检查邮件中的最新链接。"}</p>}
    {status === "loading" && <p role="status">正在检查账户状态…</p>}
    {!enabled && status === "guest" && <p>当前在使用游客工作台。学习记录保存在本浏览器。</p>}
    {!enabled && status === "offline" && <button type="button" className="secondary-button" onClick={() => void checkAccount()}>重试连接</button>}
    {enabled && !authenticated && <>
      <p>{account ? "重新登录可继续同步该账户的本机记录。" : "登录后可在其他设备继续学习。游客记录可以在登录后自行导入。"}</p>
      <form className="account-form" onSubmit={submit}>
        <label>邮箱<input type="email" name="email" autoComplete="email" defaultValue={account?.email} required maxLength={254} /></label>
        <label>密码<input type="password" name="password" autoComplete={registering ? "new-password" : "current-password"} required minLength={8} maxLength={128} /></label>
        <div className="account-actions">
          <button type="submit" className="primary-button" disabled={busy}><LogIn size={15} aria-hidden="true" />{registering ? "创建账户" : "登录"}</button>
          {!account && <button type="button" className="text-button" onClick={() => { setRegistering(!registering); setFeedback(""); }}>{registering ? "已有账户" : "创建账户"}</button>}
          {account && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(() => accountAction("logout"))}>返回游客模式</button>}
        </div>
      </form>
    </>}
    {authenticated && <>
      <p className="account-identity"><Cloud size={16} aria-hidden="true" />{account.email}</p>
      <div className="account-actions">
        <button type="button" className="secondary-button" disabled={busy || status === "conflict" || status === "saving"} onClick={() => void run(syncWorkspace)}>立即同步</button>
        <button type="button" className="secondary-button" disabled={busy || status !== "ready"} onClick={() => void run(importGuestWorkspace)}>导入游客记录</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void run(() => accountAction("logout"))}>退出登录</button>
      </div>
      {status === "conflict" && <div className="account-conflict">
        <p>{[...new Set(conflicts.map(summary))].join("、")}</p>
        <div className="account-actions">
          <button type="button" className="secondary-button" onClick={() => void run(() => resolveWorkspace("local"))}>冲突项用本机版本</button>
          <button type="button" className="secondary-button" onClick={() => void run(() => resolveWorkspace("remote"))}>冲突项用云端版本</button>
        </div>
      </div>}
      <button type="button" className="text-button account-backup" onClick={() => void run(() => {
        const raw = workspaceBackup();
        if (!raw) { setFeedback("还没有冲突备份。"); return; }
        const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "费曼工作台-冲突备份.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })}>下载冲突备份</button>
    </>}
    {message && <p className={status === "expired" || status === "offline" ? "validation" : undefined} role="status">{message}</p>}
    {feedback && <p className="validation" role="status">{feedback}</p>}
  </section>;
}
