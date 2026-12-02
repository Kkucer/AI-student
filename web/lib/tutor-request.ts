import "server-only";

import { createHash } from "node:crypto";
import { authClient, privateResponse } from "./account-server";
import { loadTutorCredentialSession } from "./tutor-credential-server";
import { modelTutorEnabled } from "./tutor-server";

type Turn = { fingerprint: string; expires: number; result: Promise<object> };
const replay = new Map<string, Turn>();
const usage = new Map<string, { count: number; until: number }>();
const inFlight = new Set<string>();

export async function tutorSession(request: Request) {
  const provided = await loadTutorCredentialSession(request);
  if (provided) return provided;
  if (!modelTutorEnabled()) return null;
  const client = await authClient();
  const result = await client?.auth.getUser();
  return result?.data.user ? { owner: "account:" + result.data.user.id, credential: undefined } : null;
}

export async function runTutorRequest(owner: string, namespace: string, requestId: string, raw: string, respond: () => Promise<object>,
  failureMessage = "联网评估未完成。本次讲解保留，可以重试。") {
  const now = Date.now();
  for (const [id, entry] of replay) if (entry.expires <= now) replay.delete(id);
  for (const [id, entry] of usage) if (entry.until <= now) usage.delete(id);
  const key = owner + ":" + namespace + ":" + requestId;
  const fingerprint = createHash("sha256").update(raw).digest("hex");
  const existing = replay.get(key);
  if (existing && existing.fingerprint !== fingerprint) return privateResponse({ message: "该请求已关联另一版本，请重新发送。" }, 409);
  if (!existing && (inFlight.has(owner) || inFlight.size >= 12 || (usage.get(owner)?.count ?? 0) >= 120)) {
    return privateResponse({ message: "联网评估暂时繁忙，请稍后重试。" }, 429);
  }
  const task = existing?.result ?? Promise.resolve().then(respond).finally(() => inFlight.delete(owner));
  if (!existing) {
    const budget = usage.get(owner);
    usage.set(owner, { count: (budget?.count ?? 0) + 1, until: budget?.until ?? now + 60 * 60 * 1000 });
    inFlight.add(owner);
    replay.set(key, { fingerprint, expires: now + 15 * 60 * 1000, result: task });
    if (replay.size > 500) {
      const oldest = replay.keys().next().value;
      if (oldest) replay.delete(oldest);
    }
  }
  try {
    return privateResponse({ requestId, reply: await task });
  } catch {
    if (replay.get(key)?.result === task) replay.delete(key);
    return privateResponse({ message: failureMessage }, 503);
  }
}
