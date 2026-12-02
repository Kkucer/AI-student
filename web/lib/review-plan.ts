import type { reviewCards } from "./review-store";

type Card = ReturnType<typeof reviewCards>[number];

export type PlanItem = { conceptId: string; reason: string; minutes: number };
export type DailyPlan = { date: string; items: PlanItem[]; source: "auto" | "agent"; note?: string };

export const maxPlanItems = 6;

const pad = (value: number) => String(value).padStart(2, "0");

/** 以用户本地日期为准，每天零点后第一次打开时重新生成。 */
export function localDateKey(now = Date.now()) {
  const date = new Date(now);
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

export function buildDailyPlan(cards: readonly Card[], now: number): DailyPlan {
  const ranked = cards.map(card => {
    const due = Date.parse(card.dueAt) <= now;
    const rank = card.needsExplanation ? 0 : due ? 1 : 2;
    return { card, due, rank };
  }).sort((a, b) => a.rank - b.rank || Date.parse(a.card.dueAt) - Date.parse(b.card.dueAt));
  const items = ranked.slice(0, maxPlanItems).map(({ card, due, rank }): PlanItem => ({
    conceptId: card.node.id,
    reason: rank === 0 ? "上次讲解留下了待补充的地方" : due ? (card.reviewed ? "已到复习时间" : "首次重讲，趁热巩固") : "尚未到期，可提前重讲",
    minutes: rank === 0 ? 10 : due ? 6 : 4,
  }));
  return { date: localDateKey(now), items, source: "auto" };
}

export function validPlan(value: unknown): value is DailyPlan {
  const plan = value as DailyPlan;
  return !!plan && typeof plan.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(plan.date) && Array.isArray(plan.items) &&
    plan.items.every(item => typeof item?.conceptId === "string" && typeof item.reason === "string" && Number.isFinite(item.minutes));
}
