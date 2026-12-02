import { Rating } from "ts-fsrs";

export type RecallActivity = { elapsed: number; resumedAt: number | null; firstInput: number | null };
export type RecallResult = { timeMs: number; stallMs: number; prompts: number; skipped: boolean };

export function recallElapsed(activity: RecallActivity, timestamp: number) {
  return activity.elapsed + (activity.resumedAt === null ? 0 : Math.max(0, timestamp - activity.resumedAt));
}

export function trackRecall(activity: RecallActivity, timestamp: number, active: boolean) {
  if (active && activity.resumedAt === null) activity.resumedAt = timestamp;
  if (!active && activity.resumedAt !== null) {
    activity.elapsed = recallElapsed(activity, timestamp);
    activity.resumedAt = null;
  }
}

export function suggestedRecall(result: RecallResult, recall: string) {
  if (result.skipped || !recall.trim()) return { grade: Rating.Again, reason: "本次看回旧解前没有写出解释。" };
  if (result.stallMs >= 22000 || result.prompts >= 3) {
    return { grade: Rating.Hard, reason: result.stallMs >= 22000 ? "在页面上停顿较久才开始写。" : "上次讲解同一步时曾有多次有效追问。" };
  }
  if (result.timeMs <= 26000 && result.stallMs <= 6000 && result.prompts === 0 && recall.trim().length >= 18) {
    return { grade: Rating.Easy, reason: "开始回忆较快，完成了一段解释，上次也没有待补充追问。" };
  }
  return { grade: Rating.Good, reason: "本次写出了重讲，建议对照旧解确认理由齐全。" };
}
