"use client";

import { InlineMath } from "@/components/inline-math";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, BookOpen, History, Network, RotateCcw } from "lucide-react";
import { readGuide } from "@/lib/whyboard/guide";
import { pageNames, readFlowSession } from "@/lib/whyboard/flow";
import { progressLabel, restoreProgress } from "@/lib/whyboard/progress";
import { useConceptSessions } from "@/components/concept/store";
import { dateText, useHydrated, useSessions } from "./library";

function recentProgress(row: ReturnType<typeof useSessions>[number] | ReturnType<typeof useConceptSessions>[number]) {
  const flow=readFlowSession(row.flow);
  if (flow) return flow.name===pageNames[flow.current] ? flow.name : flow.name+" · "+pageNames[flow.current];
  if (row.lecture && !row.progress) return "讲义";
  const guide = readGuide(row.plan.guide);
  if (guide) return progressLabel(guide, restoreProgress(guide, row.progress));
  return "completed" in row ? row.total>0 && row.completed===row.total ? "推导完成" : "自由推导" : "概念讲解";
}

export function HomeDashboard() {
  const sessions = useSessions();
  const concepts = useConceptSessions();
  const hydrated = useHydrated();
  const recent = [...sessions, ...concepts].sort((a, b) => b.updated - a.updated).slice(0, 4);

  return <div className="wb-home-page">
    <section className="wb-home-hero" aria-labelledby="wb-home-title">
      <div className="wb-home-copy">
        <h1 id="wb-home-title">从看懂，<br/><span>到自己会用。</span></h1>
        <p className="wb-home-lead">写下数理问题，或导入学习资料。<br/>读完 AI 的讲解，试着自己推一遍。</p>
        <div className="wb-home-actions">
          <Link href="/learn" className="wb-home-primary">开始学习<ArrowRight size={18} aria-hidden="true"/></Link>
          <Link href="/map?view=review" className="wb-home-secondary"><RotateCcw size={16} aria-hidden="true"/>复习已学内容</Link>
        </div>
      </div>

      <div className="wb-home-panel">
        {!hydrated ? <p role="status">正在读取当前浏览器的学习记录…</p> : recent.length ? <section aria-labelledby="wb-home-recent-title">
          <h2 id="wb-home-recent-title"><History size={20} aria-hidden="true"/>最近学习</h2>
          <ul className="wb-home-recent-list">{recent.map(row => {
            const derivation = "completed" in row;
            const href = "/learn?" + (derivation ? "session" : "concept") + "=" + encodeURIComponent(row.sessionId);
            return <li key={row.sessionId}><Link href={href}>
              <strong><InlineMath text={row.plan.title}/></strong>
              <span>{recentProgress(row)}</span>
              <time dateTime={new Date(row.updated).toISOString()}>{dateText(row.updated)}</time>
              <ArrowRight size={17} aria-hidden="true"/>
            </Link></li>;
          })}</ul>
        </section> : <section aria-label="学习过程">
          <h2><BookOpen size={20} aria-hidden="true"/>思考留给你，繁琐交给 AI</h2>
          <ol className="wb-home-route-list">
            <li><strong>看懂思路</strong>选中不明白的地方，接着问。</li>
            <li><strong>试试关键一步</strong>答一两道题，找出卡住的地方。</li>
            <li><strong>按需复习</strong>当场加练，或留到下次复习。</li>
          </ol>
          <p>学习记录保存在当前浏览器中。</p>
        </section>}
      </div>
    </section>

    <nav className="wb-home-shortcuts" aria-label="其他学习工具">
      <Link href="/map"><Network size={17} aria-hidden="true"/><span><strong>知识图谱</strong><small>查看知识点之间的联系</small></span><ArrowUpRight size={16} aria-hidden="true"/></Link>
      <Link href="/library"><BookOpen size={17} aria-hidden="true"/><span><strong>笔记</strong><small>按学科阅读，或用 AI 整理课堂材料</small></span><ArrowUpRight size={16} aria-hidden="true"/></Link>
    </nav>
  </div>;
}
