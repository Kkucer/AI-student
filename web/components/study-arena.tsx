"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { syncedWorkbenchRevision } from "@/lib/account-sync";
import { arenaLessons, type ArenaDuel, type ArenaMode } from "@/lib/arena";
import { buildDebate } from "@/lib/arena-debate";
import { getConcept, mapHref } from "@/lib/knowledge";
import { lessonPath, lessons } from "@/lib/lessons";
import { addReviews, reviewHref } from "@/lib/review-store";
import { memberName, type Group } from "@/lib/study-groups";

type ArenaView = { duels: ArenaDuel[]; enabled: boolean; online: boolean };
type Operation = { action: "create"; group: string; opponent: string; lesson: string; requestId: string; mode: ArenaMode }
  | { action: "accept" | "decline" | "submit"; duel: string };
const endpoint = "/api/community/arena";
const titles = { invited: "等待应战", active: "进行中", declined: "已婉拒", finished: "已结算" };
const appearanceChanged = "feynman-arena-appearance";

function subscribeAppearance(refresh: () => void) {
  window.addEventListener(appearanceChanged, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(appearanceChanged, refresh);
    window.removeEventListener("storage", refresh);
  };
}

async function fetchArena<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(endpoint + path, { ...options, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data?.message === "string" ? data.message : "擂台暂时无法打开。");
  return data;
}

function ArenaResult({ duel }: { duel: ArenaDuel }) {
  const [notice, setNotice] = useState<{ text: string; review?: string }>();
  const result = duel.result;
  if (!result || duel.otherScore === null) return null;
  const rank = result.score === duel.otherScore ? "平局" : result.score > duel.otherScore ? "本场获胜" : "本场落后";
  const missing = arenaLessons[duel.lesson].criteria.filter(point => !result.citations.some(citation => citation.criterion === point.id));
  const debate = buildDebate(duel);
  return <>
    <div className="arena-score"><div><strong>{result.score}</strong><span>我的 AI 学生</span></div><div><strong>{duel.otherScore}</strong><span>对方 AI 学生</span></div><p>{rank}</p></div>
    {result.abstained && <p>这次没有可引用的本人讲解，AI 学生留空作答。</p>}
    {!!debate.length && <details open className="arena-debate"><summary>两个 AI 的论证</summary>
      <ol className="arena-debate-lines" aria-label="双方 AI 学生基于各自主人的讲解展开的论证">
        {debate.map((line, index) => <li key={index} className={"arena-line arena-" + line.side}>
          <p>{line.text}</p>
          {line.quote && <blockquote>{line.quote}</blockquote>}
          {line.turn && line.step && <Link className="text-button" href={lessonPath(duel.lesson) + "?turn=" + encodeURIComponent(line.turn) + "#step-" + encodeURIComponent(line.step)}>回到当时的讲解 · 第 {line.revision} 版</Link>}
        </li>)}
      </ol>
    </details>}
    {!!result.citations.length && <details><summary>我的学生引用了哪些讲解</summary>
      <ul className="community-items arena-feedback">{result.citations.map(citation => {
        const label = arenaLessons[duel.lesson].criteria.find(point => point.id === citation.criterion)?.label;
        return <li key={citation.criterion}>
          <strong>{label}</strong><p>{citation.quote}</p>
          <Link className="text-button" href={lessonPath(duel.lesson) + "?turn=" + encodeURIComponent(citation.turn) + "#step-" + encodeURIComponent(citation.step)}>回到当时的讲解 · 第 {citation.revision} 版</Link>
        </li>;
      })}</ul>
    </details>}
    {!!missing.length && <section>
      <h3>下次优先补讲</h3>
      <ul className="community-items arena-feedback">{missing.map(point => {
        const node = getConcept(point.concept);
        return <li key={point.id}><strong>{point.label}</strong><p>{point.missing}</p>
          {node && <div className="community-actions">
            <Link className="text-button" href={mapHref(node)}>查看知识点</Link>
            <button type="button" className="text-button" onClick={() => {
              try { addReviews([node]); setNotice({ text: "已加入「" + node.name + "」的复习卡。", review: reviewHref(node.id) }); }
              catch { setNotice({ text: "复习卡暂时无法保存，请重试。" }); }
            }}>加入复习</button>
          </div>}
        </li>;
      })}</ul>
    </section>}
    {notice && <p role="status">{notice.text} {notice.review && <Link href={notice.review} className="text-button">打开这张复习卡</Link>}</p>}
  </>;
}

function DuelCard({ duel, group, send, busy, enabled, dawn }: {
  duel: ArenaDuel; group: Group; send: (operation: Operation) => void; busy: boolean; enabled: boolean; dawn: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const acceptInvite = duel.status === "invited" && duel.opponent === group.viewer;
  const canSubmit = duel.status === "active" && duel.turn === "empty";
  const lesson = lessons.find(item => item.id === duel.lesson);
  const counterpart = memberName(group, duel.challenger === group.viewer ? duel.opponent : duel.challenger);
  return <article className="community-card community-discussion arena-card" id={"duel-" + duel.id} tabIndex={-1} data-dawn={dawn || undefined}>
    <header><h2>{lesson?.title}</h2><p>{counterpart} · {titles[duel.status]} · {duel.mode === "model" ? "联网裁判" : "规则裁判"}</p></header>
    <p className="arena-question">{arenaLessons[duel.lesson].variants[duel.variant]}</p>
    {acceptInvite && <div className="community-actions">
      <button type="button" className="primary-button" disabled={busy} onClick={() => send({ action: "accept", duel: duel.id })}>接受挑战</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => send({ action: "decline", duel: duel.id })}>婉拒</button>
    </div>}
    {canSubmit && (confirmed ? <div className="community-preview arena-confirm">
      <p>{duel.mode === "model" ? "交卷时，用同课已同步且通过评估的本人讲解，供 OpenAI 选取和核对引文。" : "交卷时，规则裁判会核对同课已同步且通过评估的本人讲解。"}
        结算后，对手能看到你的 AI 学生在论证中引用的那几句原话和对应评分点，看不到步骤、对话和笔记全文。交卷后，本轮使用的讲解版本会固定。</p>
      <div className="community-actions">
        <button type="button" className="primary-button" disabled={busy || !enabled} onClick={() => send({ action: "submit", duel: duel.id })}>确认交卷</button>
        <button type="button" className="text-button" onClick={() => setConfirmed(false)}>返回</button>
      </div>
    </div> : <div className="community-actions">
      <button type="button" className="primary-button" disabled={busy || !enabled} onClick={() => setConfirmed(true)}>让我的学生作答</button>
      <Link className="text-button" href={lessonPath(duel.lesson)}>回本节补讲</Link>
    </div>)}
    {duel.status === "active" && duel.turn === "ready" && <p role="status">你的答卷已核对，等待对方交卷。</p>}
    {duel.status === "active" && (duel.turn === "queued" || duel.turn === "running") && <div className="community-actions">
      <p role="status">{duel.error ? "结算暂时中断，已保留答卷。" : duel.turn === "running" ? "正在核对引文…" : "答卷已提交，等待裁判。"}</p>
      {duel.turn === "queued" && <button type="button" className="text-button" disabled={busy || !enabled} onClick={() => send({ action: "submit", duel: duel.id })}>继续处理</button>}
    </div>}
    <ArenaResult duel={duel} />
  </article>;
}

export function StudyArena({ group, reference, onUpdate }: { group: Group; reference?: string; onUpdate: () => void }) {
  const [state, setState] = useState<ArenaView>();
  const [mode, setMode] = useState<ArenaMode>("local");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [appearanceError, setAppearanceError] = useState("");
  const [retry, setRetry] = useState<Operation>();
  const running = useRef(false);
  const sequence = useRef(0);
  const groupId = group.id;
  const contenders = group.members.filter(person => person.id !== group.viewer);
  const currentDuels = state?.duels ?? [];
  const reward = (group.members.find(member => member.id === group.viewer)?.points ?? 0) >= 10;
  const appearanceKey = appearanceChanged + ":" + group.viewer + ":" + groupId;
  const dawn = useSyncExternalStore(subscribeAppearance, () => {
    try { return reward && localStorage.getItem(appearanceKey) === "dawn"; } catch { return false; }
  }, () => false);

  function chooseAppearance(useDawn: boolean) {
    try {
      localStorage.setItem(appearanceKey, useDawn ? "dawn" : "default");
      window.dispatchEvent(new Event(appearanceChanged));
      setAppearanceError("");
    } catch { setAppearanceError("外观选择暂时无法保存。"); }
  }

  const load = useCallback((signal?: AbortSignal, silent = false) => {
    const request = ++sequence.current;
    const params = new URLSearchParams({ group: groupId, ...(reference ? { focus: reference } : {}) });
    return fetchArena<ArenaView>("?" + params, { signal }).then(result => {
      if (!signal?.aborted && request === sequence.current) setState(result);
    }, error => {
      if (!silent && !signal?.aborted && request === sequence.current) setProblem(error instanceof Error ? error.message : "擂台暂时不可用。");
    });
  }, [groupId, reference]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const interval = window.setInterval(() => {
      if (!running.current && document.visibilityState === "visible") void load(controller.signal, true);
    }, 5000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, [load]);

  const referenceAvailable = currentDuels.some(duel => duel.id === reference);
  useEffect(() => {
    if (!reference || !referenceAvailable) return;
    const element = document.getElementById("duel-" + reference);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "nearest" });
  }, [reference, referenceAvailable]);

  async function send(operation: Operation) {
    if (running.current) return;
    running.current = true;
    sequence.current++;
    setBusy(true);
    setProblem("");
    setRetry(undefined);
    try {
      const revision = operation.action === "submit" && currentDuels.find(duel => duel.id === operation.duel)?.turn === "empty"
        ? await syncedWorkbenchRevision(group.viewer) : undefined;
      await fetchArena("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...operation, expectedUser: group.viewer, revision }) });
      await load();
      onUpdate();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "擂台操作失败。");
      setRetry(operation);
    } finally { running.current = false; setBusy(false); }
  }

  return <div className="arena-layout">
    <form className="community-card community-form" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void send({ action: "create", group: groupId, opponent: String(data.get("opponent")), lesson: String(data.get("lesson")), mode, requestId: crypto.randomUUID() });
    }}>
      <h2>发起挑战</h2>
      <p>双方可以在不同时间交卷。学生只引用各自教过的讲解。</p>
      {!state?.enabled && state && <p>当前部署尚未开启擂台结算。</p>}
      {!contenders.length && <p>邀请至少一名同学加入小组后即可挑战。</p>}
      <fieldset disabled={busy || !state?.enabled || !contenders.length} className="community-form">
        <label>选择队友<select name="opponent" required>{contenders.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        <label>挑战小节<select name="lesson" defaultValue="kinetic-energy-theorem">{lessons.map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}</select></label>
        {!!state?.online && <label>裁判<select value={mode} onChange={event => setMode(event.target.value === "model" ? "model" : "local")}>
          <option value="local">规则裁判</option><option value="model">联网裁判 · OpenAI</option>
        </select></label>}
        <button className="primary-button" type="submit">邀请对战</button>
      </fieldset>
      {reward && <div className="arena-reward">
        <h3>互助解锁外观</h3>
        <div className="mode-tabs" role="group" aria-label="擂台外观">
          <button type="button" aria-pressed={!dawn} onClick={() => chooseAppearance(false)}>默认</button>
          <button type="button" aria-pressed={dawn} onClick={() => chooseAppearance(true)}>晨光</button>
        </div>
        {appearanceError && <p role="alert">{appearanceError}</p>}
      </div>}
    </form>
    <section className="community-help-list" aria-label="挑战记录">
      {problem && <div className="community-card community-error" role="alert"><p>{problem}</p>
        {retry && <button type="button" className="text-button" disabled={busy} onClick={() => void send(retry)}>重试操作</button>}
      </div>}
      {!state && !problem && <p role="status">正在读取挑战…</p>}
      {state && reference && !referenceAvailable && <p role="status">当前账户无法打开这场挑战。</p>}
      {state && !currentDuels.length && <div className="community-card"><p>暂无挑战。</p></div>}
      {currentDuels.map(duel => <DuelCard key={duel.id} duel={duel} group={group} enabled={state?.enabled === true}
        send={operation => void send(operation)} busy={busy} dawn={dawn} />)}
    </section>
  </div>;
}
