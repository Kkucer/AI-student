"use client";

import Link from "next/link";
import { useEffect } from "react";
import { CalendarCheck, RefreshCw } from "lucide-react";
import { getConcept } from "@/lib/knowledge";
import { useKnowledgeView } from "@/lib/knowledge-view";
import { buildDailyPlan, localDateKey, validPlan } from "@/lib/review-plan";
import { reviewHref } from "@/lib/review-store";
import { setReviewPlan } from "@/lib/study";

/** 今日复习计划：每天第一次打开时按当天的复习状态重新生成，Agent 也可以为今天改写。 */
export function DailyPlan() {
  const { data, ready, cards, now } = useKnowledgeView();
  const today = now > 0 ? localDateKey(now) : "";
  const plan = validPlan(data.reviewPlan) ? data.reviewPlan : undefined;
  const stale = ready && now > 0 && (!plan || plan.date !== today);

  useEffect(() => {
    if (stale) setReviewPlan(buildDailyPlan(cards, now));
  }, [stale, cards, now]);

  if (!ready || !plan || stale) return null;
  const items = plan.items.flatMap(item => {
    const node = getConcept(item.conceptId);
    return node ? [{ ...item, node }] : [];
  });
  const total = items.reduce((sum, item) => sum + item.minutes, 0);

  return <section className="daily-plan" aria-labelledby="daily-plan-title">
    <header>
      <h2 id="daily-plan-title"><CalendarCheck size={18} aria-hidden="true" />今日复习计划</h2>
      <span className="journal-meta">{plan.date} · {plan.source === "agent" ? "Agent 制定" : "每日自动生成"}{items.length ? " · 约 " + total + " 分钟" : ""}</span>
      <button type="button" className="text-button" onClick={() => setReviewPlan(buildDailyPlan(cards, now))}>
        <RefreshCw size={14} aria-hidden="true" /> 重新生成
      </button>
    </header>
    {plan.note && <p className="daily-plan-note">{plan.note}</p>}
    {items.length ? <ol>
      {items.map(item => <li key={item.conceptId}>
        <div><strong>{item.node.name}</strong><span>{item.reason}</span></div>
        <span className="daily-plan-minutes">{item.minutes} 分钟</span>
        <Link className="text-button" href={reviewHref(item.conceptId)}>去复习</Link>
      </li>)}
    </ol> : <p className="daily-plan-note">今天没有需要复习的内容。可以去讲一节新课。</p>}
  </section>;
}
