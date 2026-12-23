"use client";

import { InlineMath } from "@/components/inline-math";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, BookOpen, Check, History, Network, RotateCcw, Sparkles } from "lucide-react";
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
        <p className="wb-home-kicker"><Sparkles size={15} aria-hidden="true"/> AI 数理学习工作台</p>
        <h1 id="wb-home-title">从看懂，<br/><span>到自己会用。</span></h1>
        <p className="wb-home-lead">把一个问题或一份资料带进来。先看清关键解释，再用少量回想确认自己真正掌握了什么。</p>
        <div className="wb-home-actions">
          <Link href="/learn" className="wb-home-primary">开始学习<ArrowRight size={18} aria-hidden="true"/></Link>
          <Link href="/review" className="wb-home-secondary"><RotateCcw size={16} aria-hidden="true"/>复习已学内容</Link>
        </div>
        <p className="wb-home-note">不用先判断自己会不会，直接说出问题就好。</p>
      </div>

      <aside className="wb-home-route" aria-label="学习过程">
        <div className="wb-home-route-head"><span className="wb-home-route-mark"><BookOpen size={18} aria-hidden="true"/></span>
          <span><strong>一段灵活的学习</strong><small>从问题出发，按需要往下走</small></span>
          <span className="wb-home-route-tag">WHYBOARD</span>
        </div>
        <ol className="wb-home-route-list">
          <li><span className="wb-home-route-number">01</span><span className="wb-home-route-step"><strong>先看清思路</strong><small>阅读完整讲解，也可以随时追问</small></span><span className="wb-home-route-dot"/></li>
          <li><span className="wb-home-route-number">02</span><span className="wb-home-route-step"><strong>试试关键一步</strong><small>用少量问题找出还不稳的地方</small></span><span className="wb-home-route-dot"/></li>
          <li><span className="wb-home-route-number">03</span><span className="wb-home-route-step"><strong>决定学到哪里</strong><small>结束、加练或留给之后复习</small></span><Check className="wb-home-route-check" size={16} aria-hidden="true"/></li>
        </ol>
        <div className="wb-home-route-foot"><span>由你决定学习节奏</span><span>随时可以停下</span></div>
      </aside>
    </section>

    <section className="wb-home-flow" aria-labelledby="wb-home-flow-title">
      <div className="wb-home-section-heading"><div><span>HOW IT WORKS</span><h2 id="wb-home-flow-title">思考留给你，繁琐交给 AI</h2></div>
        <p>不需要把整段推导重新抄一遍。只在真正值得想的地方停一下。</p>
      </div>
      <div className="wb-home-flow-grid">
        <article className="wb-home-flow-card"><span className="wb-home-flow-index">01</span><span className="wb-home-flow-icon"><BookOpen size={18} aria-hidden="true"/></span><h3>先看懂</h3><p>读完整讲解，选中不明白的地方接着问。</p></article>
        <article className="wb-home-flow-card"><span className="wb-home-flow-index">02</span><span className="wb-home-flow-icon"><Check size={18} aria-hidden="true"/></span><h3>试关键点</h3><p>只回答一两个关键问题，看看自己能不能独立想起。</p></article>
        <article className="wb-home-flow-card"><span className="wb-home-flow-index">03</span><span className="wb-home-flow-icon"><Network size={18} aria-hidden="true"/></span><h3>留下线索</h3><p>薄弱处会进入学习记录，之后可以针对性复习。</p></article>
      </div>
    </section>

    <section className="wb-home-recent" aria-labelledby="wb-home-recent-title">
      <div className="wb-home-section-heading wb-home-recent-heading"><div><span>YOUR LEARNING</span><h2 id="wb-home-recent-title">最近学习</h2></div>
        {recent.length > 0 && <Link href="/learn" className="wb-home-all">开始新的学习<ArrowRight size={16} aria-hidden="true"/></Link>}
      </div>
      {!hydrated ? <p className="wb-home-recent-loading">正在读取当前浏览器的学习记录…</p> : recent.length ?
        <ul className="wb-home-recent-list">{recent.map(row => {
          const derivation = "completed" in row;
          const href = "/learn?" + (derivation ? "session" : "concept") + "=" + encodeURIComponent(row.sessionId);
          return <li key={row.sessionId}><Link href={href}>
            <span className="wb-home-recent-icon"><BookOpen size={17} aria-hidden="true"/></span>
            <span className="wb-home-recent-title"><strong><InlineMath text={row.plan.title}/></strong><small>{recentProgress(row)}</small></span>
            <time dateTime={new Date(row.updated).toISOString()}>{dateText(row.updated)}</time>
            <ArrowUpRight className="wb-home-recent-arrow" size={17} aria-hidden="true"/>
          </Link></li>;
        })}</ul> : <div className="wb-home-empty"><span className="wb-home-empty-icon"><History size={20} aria-hidden="true"/></span>
          <div><strong>完成一次学习后，记录会显示在这里</strong><p>内容保存在当前浏览器中，回到这里就能继续。</p></div>
          <Link href="/learn" className="wb-home-empty-link">开始学习<ArrowRight size={16} aria-hidden="true"/></Link>
        </div>}
    </section>

    <nav className="wb-home-shortcuts" aria-label="其他学习工具">
      <Link href="/map"><Network size={17} aria-hidden="true"/><span><strong>知识图谱</strong><small>查看知识点之间的联系</small></span><ArrowUpRight size={16} aria-hidden="true"/></Link>
      <Link href="/review"><RotateCcw size={17} aria-hidden="true"/><span><strong>复习</strong><small>从曾经卡住的地方开始</small></span><ArrowUpRight size={16} aria-hidden="true"/></Link>
    </nav>
  </div>;
}
