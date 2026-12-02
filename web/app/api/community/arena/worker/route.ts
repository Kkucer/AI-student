import { createHash, timingSafeEqual } from "node:crypto";
import { privateResponse } from "@/lib/account-server";
import { arenaService, runArenaTurn } from "@/lib/arena-worker";

export const maxDuration = 45;
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function POST(request: Request) {
  const token = process.env.ARENA_WORKER_TOKEN;
  if (!token || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + token))) {
    return privateResponse({ message: "无权执行擂台任务。" }, 403);
  }
  const service = arenaService();
  if (!service) return privateResponse({ message: "擂台任务服务未配置。" }, 503);
  const { data, error } = await service.rpc("list_study_duel_retries");
  if (error || !Array.isArray(data)) return privateResponse({ message: "无法读取擂台任务。" }, 503);
  await Promise.allSettled(data.map((job: { duel: string; owner: string }) => runArenaTurn(service, job.duel, job.owner)));
  return privateResponse({ scheduled: data.length });
}
