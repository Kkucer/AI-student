"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, Check, NotebookPen, TriangleAlert } from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Rating, type Grade } from "ts-fsrs";
import { DailyPlan } from "@/components/daily-plan";
import { MathPreview } from "@/components/math";
import { useAccount } from "@/lib/account-sync";
import { prepareSavedDiagnosticPractice, useDiagnosticReports, withDiagnosticPracticeLock } from "@/lib/diagnostics";
import { conceptLessonHref, mapHref } from "@/lib/knowledge";
import { featuredLesson, lessonPath } from "@/lib/lessons";
import { rateReviewId, reviewAnchorId, reviewCards, useReviewClock, useReviewRecords } from "@/lib/review-store";
import { clearReviewDraft, newReviewDraft, reviewDraftMatches, reviewDraftStored, saveReviewDraft, useReviewDrafts, type ReviewDraft } from "@/lib/review-draft";
import { reviewRepairs, type RepairGroup, type RepairSource } from "@/lib/review-repairs";
import { usePublishedMaterials } from "@/lib/material-store";
import { materialPointKey, materialPracticeHref, materialReviewSchedule } from "@/lib/material-practice";
import { materialExcerpt } from "@/lib/material-types";
import { replaceModuleQuery } from "@/lib/module-location";
import type { Step } from "@/lib/study";
import { recallElapsed, suggestedRecall, trackRecall, type RecallActivity } from "@/lib/recall";
import { useStudy } from "@/lib/study";
import { workspaceOwner } from "@/lib/workspace-storage";
import "@/components/notebook.css";

const ratings: ReadonlyArray<[Grade, string]> = [
  [Rating.Again, "忘记"], [Rating.Hard, "困难"], [Rating.Good, "良好"], [Rating.Easy, "轻松"],
];
const displayDate = (date: string) => new Intl.DateTimeFormat("zh-CN", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
}).format(new Date(date));

type ReviewItem = {
  id: string; name: string; subject: string; question: string; description: string; href: string; step?: Step;
  priorTurn?: string; needsExplanation?: boolean; followUp?: string;
  dueAt: string; reviewed: boolean; lastAttempt: string | null; prompts: number; firstAutomatic?: boolean;
};
type Tab = "due" | "repair" | "scheduled";

function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function reviewHash() {
  try { return decodeURIComponent(window.location.hash.slice(1)); }
  catch { return ""; }
}

function ReviewRepairList({ repairs, ready, preparing, onPrepare }: {
  repairs: RepairGroup[]; ready: boolean; preparing: string;
  onPrepare: (source: RepairSource, key: string) => void;
}) {
  if (!repairs.length) return ready && <section className="journal-empty">
    <TriangleAlert aria-hidden="true" size={27} /><h2>当前没有已确认的卡点</h2>
    <Link className="text-button" href="/diagnostics">查看作业诊断</Link>
  </section>;
  return <div className="journal-list">
    {repairs.map(item => <article key={item.id} className="journal-row review-repair-card">
      <div><span className="journal-meta">{item.subject}</span><h2>{item.name}</h2></div>
      <ul>{item.items.map(caseItem => <li key={caseItem.reportHref}>
        <p>{caseItem.question}</p>
        <div className="journal-actions">
          <Link href={caseItem.reportHref} className="text-button">{caseItem.name} · 第 {caseItem.line} 行</Link>
          {caseItem.practiceHref && <Link href={caseItem.practiceHref} className="secondary-button">补讲此处</Link>}
          {caseItem.prepare && <button type="button" className="secondary-button" disabled={!ready || !!preparing}
            onClick={() => { if (caseItem.prepare) onPrepare(caseItem.prepare, caseItem.reportHref); }}>
            {preparing === caseItem.reportHref ? "正在准备…" : "补讲此处"}
          </button>}
        </div>
      </li>)}</ul>
    </article>)}
  </div>;
}

function ReviewPractice({ card, owner, initial, onClose, onRated }: {
  card: ReviewItem; owner: string | null; initial: ReviewDraft;
  onClose: () => void; onRated: (next: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const latest = useRef(initial);
  const activity = useRef<RecallActivity>({ elapsed: initial.elapsed, resumedAt: null, firstInput: initial.firstInput });
  const section = useRef<HTMLElement>(null);
  const finalized = useRef(false);
  const inflight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [stored, setStored] = useState(() => reviewDraftStored(owner));
  const [error, setError] = useState("");
  const suggestion = draft.result && !draft.reusedText ? suggestedRecall(draft.result, draft.recall) : undefined;

  useEffect(() => {
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: "nearest" });
  }, []);

  const persist = useCallback((value = latest.current) => {
    if (finalized.current) return true;
    const timer = activity.current;
    latest.current = { ...value, elapsed: recallElapsed(timer, performance.now()), firstInput: timer.firstInput };
    return saveReviewDraft(owner, latest.current);
  }, [owner]);

  useEffect(() => {
    if (draft.result) return;
    const timer = activity.current;
    const pause = () => {
      trackRecall(timer, performance.now(), false);
      persist();
    };
    const sync = () => {
      if (document.visibilityState === "visible" && document.hasFocus()) trackRecall(timer, performance.now(), true);
      else pause();
    };
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("blur", pause);
    window.addEventListener("pagehide", pause);
    document.addEventListener("visibilitychange", sync);
    return () => {
      pause();
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", pause);
      window.removeEventListener("pagehide", pause);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [draft.result, persist]);

  function save(value: ReviewDraft) {
    const written = persist(value);
    setDraft(latest.current);
    setStored(written);
  }

  function reveal(skipped = false) {
    const timer = activity.current;
    trackRecall(timer, performance.now(), false);
    save({ ...latest.current, result: {
      timeMs: Math.round(timer.elapsed), stallMs: Math.round(timer.firstInput ?? timer.elapsed), prompts: card.prompts, skipped,
    } });
  }

  async function grade(value: Grade) {
    if (inflight.current || finalized.current || !draft.result) return;
    if (owner !== workspaceOwner()) {
      setError("账户已切换，请在原工作区继续复习。");
      return;
    }
    inflight.current = true;
    setSaving(true);
    setError("");
    try {
      const next = await rateReviewId(card.id, value, draft.recall, draft.id, draft.baseAttempt, draft.result);
      finalized.current = true;
      clearReviewDraft(owner, draft);
      onRated(next);
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes("其他窗口") ? cause.message : "评级保存失败，当前回忆内容仍在，请重试。");
    } finally {
      inflight.current = false;
      setSaving(false);
    }
  }

  return <section className="journal-paper" aria-label="本次重讲" tabIndex={-1} ref={section}>
    <div className="journal-bar"><span className="journal-meta">{card.subject} · {card.name}</span>
      <button className="text-button" type="button" disabled={saving} onClick={onClose}>返回清单</button></div>
    <h2>{card.question}</h2>
    {draft.reusedText && <p className="journal-meta">已带入原草稿文字，请按当前讲解内容选择评级。</p>}
    <label className="journal-label" htmlFor="recall">我的重讲</label>
    <textarea id="recall" className="journal-editor" placeholder="先用自己的话重新说明这个知识点…" value={draft.recall}
      readOnly={!!draft.result} onChange={event => {
        const recall = event.target.value;
        if (recall.trim() && activity.current.firstInput === null) {
          activity.current.firstInput = recallElapsed(activity.current, performance.now());
        }
        save({ ...latest.current, recall });
      }} />
    {!stored && <p role="status">草稿尚未写入浏览器。<button className="text-button" type="button"
      onClick={() => setStored(persist())}>重试保存</button></p>}
    {!draft.result ? <div className="journal-actions">
      <button type="button" className="primary-button" disabled={!draft.recall.trim()} onClick={() => reveal()}>查看原讲解</button>
      <button type="button" className="text-button" onClick={() => reveal(true)}>暂时想不起来</button>
    </div> : <>
      <div className="journal-quote"><strong>{card.priorTurn && card.step ? "当时的推导 · 版本 " + card.step.revision : card.step ? "上次的推导" : "讲义提示"}</strong>
        {card.needsExplanation && <span className="journal-meta"> · 待补充</span>}
        <p>{card.step?.text || card.description}</p>{card.step && <MathPreview source={card.step.formula} />}
        {card.followUp && <p>上次追问　{card.followUp}</p>}
        <Link className="text-button" href={card.href}>{card.priorTurn ? "查看当时的对话" : card.step ? "回到原步骤" : "查看知识点"}</Link>
      </div>
      {suggestion && <p className="review-suggestion">建议「{ratings.find(([value]) => value === suggestion.grade)?.[1]}」。{suggestion.reason} 请按实际回忆选择评级。</p>}
      <fieldset className="journal-rating"><legend>这次回忆起来有多难？</legend>
        {ratings.map(([value, label]) => <button type="button" key={value} className="secondary-button" disabled={saving}
          data-suggested={value === suggestion?.grade} onClick={() => grade(value)}>{label}</button>)}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}

export default function ReviewPage() {
  const { account, status } = useAccount();
  const owner = account?.id ?? null;
  return <Suspense fallback={<main id="main-content" className="journal-page"><h1>今日复习</h1></main>}>
    <ReviewDesk key={owner ?? "guest"} owner={owner} workspaceReady={status !== "loading"} />
  </Suspense>;
}

function ReviewDesk({ owner, workspaceReady }: { owner: string | null; workspaceReady: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const { data, ready } = useStudy();
  const records = useReviewRecords();
  const materials = usePublishedMaterials();
  const diagnostics = useDiagnosticReports();
  const now = useReviewClock();
  const drafts = useReviewDrafts(owner);
  const anchor = useSyncExternalStore(subscribeHash, reviewHash, () => "");
  const lastFocus = useRef("");
  const preparingPractice = useRef(false);
  const [preparing, setPreparing] = useState("");
  const [repairError, setRepairError] = useState("");
  const [notice, setNotice] = useState("");
  const builtIn = reviewCards(data.sessions, records).map(({ node, step, ...card }): ReviewItem => {
    const session = node.lessonId && data.sessions[node.lessonId];
    const replies = step && session ? session.messages.filter(message =>
      message.role === "student" && message.step.id === step.id && message.step.revision === step.revision) : [];
    const prompts = replies.filter(message => message.assessment?.outcome !== "explained" && /[？?]/.test(message.text)).length;
    const sourceReply = card.priorTurn ? replies.find(message => message.id === card.priorTurn) :
      replies.findLast(message => message.assessment?.outcome === "needs-explanation");
    const followUp = card.needsExplanation ? sourceReply?.text : undefined;
    return { ...card, id: node.id, name: node.name, subject: node.subject, question: node.question, description: node.description,
      href: conceptLessonHref(node, step, card.priorTurn) ?? mapHref(node), step, prompts, followUp };
  });
  const imported = materials.flatMap(material => material.points.flatMap((point): ReviewItem[] => {
    const id = materialPointKey(material, point);
    const study = data.materialPractice?.[id];
    const schedule = materialReviewSchedule(study, records[id]);
    if (!schedule) return [];
    const session = study?.session;
    const step = session?.steps[0];
    const prompts = session && step ? session.messages.filter(message => message.role === "student" &&
      message.step.id === step.id && message.step.revision === step.revision &&
      message.assessment?.outcome !== "explained" && /[？?]/.test(message.text)).length : 0;
    const description = material.blocks.filter(block => point.blockIds.includes(block.id)).map(materialExcerpt)
      .find(excerpt => excerpt.trim())?.slice(0, 450) ?? point.title;
    return [{ id, name: point.title, subject: material.title, question: "你能用自己的话再讲一遍「" + point.title + "」吗？",
      description, href: materialPracticeHref(material.id, point.id), step, prompts, ...schedule }];
  }));
  const cards = [...builtIn, ...imported].sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const repairs = useMemo(() => reviewRepairs(materials, diagnostics, data.sessions, data.materialPractice),
    [materials, diagnostics, data.sessions, data.materialPractice]);
  const repairIds = new Set(repairs.map(item => item.id));
  const isReady = (item: ReviewItem) => !!item.firstAutomatic || Date.parse(item.dueAt) <= now;
  const due = cards.filter(isReady);
  const scheduled = cards.filter(card => !isReady(card));
  const requested = cards.find(card => reviewAnchorId(card.id) === anchor);
  const defaultTab = requested ? isReady(requested) ? "due" : "scheduled" : !due.length && repairs.length ? "repair" : "due";
  const requestedTab = params.get("tab");
  const tab = requested ? defaultTab : requestedTab === "due" || requestedTab === "scheduled" || requestedTab === "repair" ? requestedTab : defaultTab;
  const visible = tab === "due" ? due : tab === "scheduled" ? scheduled : [];
  const attempt = params.get("attempt");
  function availableDraft(card: ReviewItem) {
    const saved = drafts[card.id];
    return saved && !records[card.id]?.history.some(item => item.id === saved.id) ? saved : undefined;
  }

  const requestedDraft = requested && availableDraft(requested);
  const opened = workspaceReady && ready && requested && requestedDraft &&
    requestedDraft.id === attempt && reviewDraftMatches(requestedDraft, requested) ? requestedDraft : undefined;
  const activeTarget = !opened && visible.some(card => reviewAnchorId(card.id) === anchor) ? anchor : "";

  useEffect(() => {
    if (!activeTarget) {
      lastFocus.current = "";
      return;
    }
    if (activeTarget === lastFocus.current) return;
    const target = document.getElementById(activeTarget);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
    lastFocus.current = activeTarget;
  }, [activeTarget]);

  function selectTab(value: Tab) {
    setRepairError("");
    replaceModuleQuery({ tab: value, attempt: "" }, "");
  }

  async function repair({ reportId, findingId }: RepairSource, key: string) {
    if (!workspaceReady || !ready || owner !== workspaceOwner() || preparingPractice.current) return;
    preparingPractice.current = true;
    setPreparing(key);
    setRepairError("");
    function prepare() {
      return owner === workspaceOwner() ? prepareSavedDiagnosticPractice(reportId, findingId) : null;
    }
    try {
      const href = await withDiagnosticPracticeLock(prepare);
      if (owner !== workspaceOwner()) return;
      if (href) router.push(href);
      else setRepairError("卡点已更新，请打开报告查看当前状态。");
    } catch {
      setRepairError("暂时无法准备补讲。可以重试，或打开原报告。");
    } finally {
      preparingPractice.current = false;
      setPreparing("");
    }
  }

  function open(card: ReviewItem) {
    if (owner !== workspaceOwner()) return;
    const saved = availableDraft(card);
    const draft = saved && reviewDraftMatches(saved, card) ? saved : newReviewDraft(card, saved?.recall);
    if (draft !== saved) saveReviewDraft(owner, draft, true);
    setNotice("");
    replaceModuleQuery({ tab: "", attempt: draft.id }, reviewAnchorId(card.id));
  }

  return <main id="main-content" className="journal-page">
    <div className="journal-heading"><CalendarClock aria-hidden="true" /><h1>今日复习</h1></div>
    {notice && <p className="journal-notice" role="status"><Check size={17} aria-hidden="true" />{notice}</p>}
    {!(opened && requested) && <DailyPlan />}
    {opened && requested ? <ReviewPractice key={opened.id} owner={owner} card={requested} initial={opened}
      onClose={() => replaceModuleQuery({ attempt: "" })}
      onRated={next => {
        setNotice(requested.name + "已记录，下次复习 " + displayDate(next) + "。");
        const url = new URL(window.location.href);
        if (owner === workspaceOwner() && url.pathname === "/review" && url.searchParams.get("attempt") === opened.id) {
          replaceModuleQuery({ attempt: "" });
        }
      }} /> : <>
      {workspaceReady && ready && attempt && !notice && <p role="status" className="journal-meta">
        {requestedDraft ? "讲解版本或复习进度已变化。可以从下方卡片带入草稿文字。" : "当前工作区已返回复习清单。"}
      </p>}
      <div className="journal-tabs" role="group" aria-label="复习清单筛选">
        <button type="button" aria-pressed={tab === "due"} onClick={() => selectTab("due")}>待复习 <span>{due.length}</span></button>
        <button type="button" aria-pressed={tab === "repair"} onClick={() => selectTab("repair")}>待补讲 <span>{repairs.length}</span></button>
        <button type="button" aria-pressed={tab === "scheduled"} onClick={() => selectTab("scheduled")}>已排期 <span>{scheduled.length}</span></button>
      </div>
      {tab === "repair" ? <>
        {repairError && <p className="validation" role="alert">{repairError}</p>}
        <ReviewRepairList repairs={repairs} ready={ready && workspaceReady} preparing={preparing} onPrepare={(source, key) => void repair(source, key)} />
      </> : <>
        {ready && now > 0 && !visible.length && <section className="journal-empty">
          <NotebookPen aria-hidden="true" size={29} /><h2>{tab === "scheduled" ? "还没有排期中的复习" : cards.length ? "当前复习已完成" : "从一个知识点开始"}</h2>
          <p>{tab === "scheduled" ? "完成重讲并评级后，可以在这里查看下次复习时间。" : "结束讲解后，已接受评估的知识点会出现。也可以从地图手动加入。"}</p>
          {tab === "due" && !cards.length && <div className="journal-actions"><Link className="primary-button" href={lessonPath(data.lastLesson ?? featuredLesson.id)}>去讲解</Link><Link className="secondary-button" href="/map">选知识点</Link></div>}
        </section>}
        <div className="journal-list">{visible.map(card => {
          const saved = workspaceReady ? availableDraft(card) : undefined;
          const label = saved && reviewDraftMatches(saved, card) ? (saved.result ? "继续评级" : "继续重讲") :
            saved?.recall ? "用草稿重讲" : isReady(card) ? "开始重讲" : "提前复习";
          return <article key={card.id} id={reviewAnchorId(card.id)} tabIndex={-1}
            className={"journal-row" + (reviewAnchorId(card.id) === anchor ? " review-card-linked" : "")}>
            <div><span className="journal-meta">{card.subject}</span><h2>{card.name}</h2>
              <p>{card.reviewed ? "排期 " + displayDate(card.dueAt) : "首次复习"}
                {card.needsExplanation && !repairIds.has(card.id) && <span className="journal-meta"> · 待补充</span>}
                {repairIds.has(card.id) && <button type="button" className="text-button review-card-repair"
                  onClick={() => selectTab("repair")}>有待补讲</button>}</p></div>
            <button type="button" className="secondary-button" disabled={!workspaceReady || !ready}
              onClick={() => open(card)}>{label}</button>
          </article>;
        })}</div>
      </>}
    </>}
  </main>;
}
