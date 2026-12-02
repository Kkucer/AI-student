"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { studyInboxChanged, studyNotificationHref, studyNotificationLabels, type InboxNotification, type StudyInbox } from "@/lib/study-groups";
import { useModuleLocations } from "./module-location";

type InboxState = { owner: string; data?: StudyInbox; problem?: string };

function useStudyInbox(owner: string | undefined, mode: "count" | "items") {
  const [state, setState] = useState<InboxState>();
  useEffect(() => {
    if (!owner) return;
    let request: AbortController | undefined;
    async function refresh() {
      if (document.visibilityState !== "visible") return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch("/api/community?inbox=" + mode, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const data: StudyInbox = await response.json();
        if (data.viewer !== owner) throw new Error();
        if (!controller.signal.aborted) setState({ owner: data.viewer, data });
      } catch {
        if (!controller.signal.aborted && owner) setState({ owner, problem: "小组通知暂时无法读取。" });
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 25_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener(studyInboxChanged, refresh);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(studyInboxChanged, refresh);
    };
  }, [owner, mode]);
  return state?.owner === owner ? state : undefined;
}

export function useStudyInboxUnread(owner: string | undefined) {
  return useStudyInbox(owner, "count")?.data?.unread ?? 0;
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function StudyInboxView({ owner }: { owner: string }) {
  const inbox = useStudyInbox(owner, "items");
  const { locations } = useModuleLocations(owner, true);
  const router = useRouter();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");

  async function open(item: InboxNotification) {
    setPending(item.id);
    setError("");
    try {
      if (!item.seen) {
        const response = await fetch("/api/community", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ group: item.group, expectedUser: owner, requestId: crypto.randomUUID(), action: "seen", input: { notification: item.id } }),
        });
        if (!response.ok) throw new Error();
        window.dispatchEvent(new Event(studyInboxChanged));
      }
      router.push(studyNotificationHref(item));
    } catch {
      setPending(undefined);
      setError("暂时无法打开这条通知，可以重试。");
    }
  }

  return <section className="community-card study-inbox" aria-label="小组通知">
    <div className="study-inbox-heading">
      <h2>小组通知</h2>
      <div className="community-actions">{inbox?.data && <span>{inbox.data.unread} 条未读</span>}
        <button type="button" className="text-button" onClick={() => window.dispatchEvent(new Event(studyInboxChanged))}>刷新</button>
        <Link className="text-button" href={locations["/community"] ?? "/community"}>返回学习小组</Link>
      </div>
    </div>
    {(error || inbox?.problem) && <p role="alert">{error || inbox?.problem}</p>}
    {!inbox && <p role="status">正在读取通知…</p>}
    {inbox?.data && (inbox.data.items.length ? <ul className="community-inbox">
      {inbox.data.items.map(item => <li key={item.id}>
        <button type="button" className="study-inbox-row" disabled={!!pending} onClick={() => void open(item)}>
          <span><strong>{studyNotificationLabels[item.kind]}</strong>
            <span className="study-inbox-meta">{item.groupName} · <time dateTime={item.createdAt}>{dateFormat.format(new Date(item.createdAt))}</time></span>
          </span>
          {!item.seen && <span className="study-inbox-unread">未读</span>}
        </button>
      </li>)}
    </ul> : <p>暂无小组通知。</p>)}
  </section>;
}
