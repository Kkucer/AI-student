"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount } from "@/lib/account-sync";
import { concepts, getConcept, mapHref, type MapStatus } from "@/lib/knowledge";
import { replaceModuleQuery } from "@/lib/module-location";
import { workspaceOwner } from "@/lib/workspace-storage";
import { memberName, studyInboxChanged, studyInboxPath, studyNotificationLabels, type Group, type GroupAction, type GroupClaim, type GroupInput, type GroupResponse } from "@/lib/study-groups";
import { Diagram } from "./knowledge-map";
import { StudyArena } from "./study-arena";
import { StudyInboxView } from "./study-inbox";
import "./study-community.css";

type Write = { group: string | null; requestId: string; action: GroupAction; input: GroupInput };
type Send = (action: GroupAction, input: GroupInput) => Promise<boolean>;
const endpoint = "/api/community";
const labels: Record<MapStatus, string> = { untested: "待认领", due: "待讲解或审阅", gap: "待补充", verified: "已审阅" };
const groupStates: MapStatus[] = ["untested", "due", "gap", "verified"];
type CommunityView = "map" | "help" | "arena";

function groupStatus(claim?: GroupClaim): MapStatus {
  if (!claim) return "untested";
  const reviews = claim.reviews.filter(review => review.revision === claim.revision);
  if (reviews.some(review => review.verdict === "gap")) return "gap";
  return reviews.length ? "verified" : "due";
}

async function groupRequest(url: string, options?: RequestInit): Promise<GroupResponse> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.message === "string" ? body.message : "小组请求未完成。");
  return body;
}

function groupUrl(id?: string, help?: string) {
  return id ? endpoint + "?" + new URLSearchParams({ group: id, ...(help ? { help } : {}) }) : endpoint;
}
function inputFrom(form: HTMLFormElement, name: string) { return String(new FormData(form).get(name) ?? "").trim(); }
async function loadGroup(group: string | undefined, signal?: AbortSignal, help?: string) {
  const response = await groupRequest(groupUrl(group, help), { signal });
  return response.group || group || !response.groups[0] ? response
    : groupRequest(groupUrl(response.groups[0].id), { signal });
}

function GroupSignup({ send, busy }: { send: Send; busy: boolean }) {
  const [mode, choose] = useState<"create" | "join">("create");
  return <form className="community-card community-form" key={mode} onSubmit={event => {
    event.preventDefault();
    const form = event.currentTarget;
    void send(mode, { nickname: inputFrom(form, "nickname"), [mode === "create" ? "name" : "invite"]: inputFrom(form, "target") });
  }}>
    <h2>{mode === "create" ? "创建小组" : "通过邀请码加入"}</h2>
    <label>{mode === "create" ? "小组名称" : "小组邀请码"}
      <input name="target" required minLength={2} maxLength={60} autoComplete="off" />
    </label>
    <label>组内昵称<input name="nickname" required minLength={2} maxLength={28} autoComplete="off" /></label>
    <div className="community-actions">
      <button type="submit" className="primary-button" disabled={busy}>{mode === "create" ? "创建" : "加入"}</button>
      <button type="button" className="text-button" onClick={() => choose(mode === "create" ? "join" : "create")}>
        {mode === "create" ? "已有邀请码" : "返回创建"}
      </button>
    </div>
  </form>;
}

function ShareForm({ title, initial = "", submit, busy, limit = 5000, review = false }: {
  title: string; initial?: string; submit: (text: string, verdict: string) => Promise<boolean>; busy: boolean; limit?: number; review?: boolean;
}) {
  const [text, setText] = useState(initial);
  const [preview, setPreview] = useState(false);
  const [verdict, setVerdict] = useState("clear");
  return <form className="community-form" onSubmit={event => {
    event.preventDefault();
    if (!preview) { setPreview(true); return; }
    void submit(text.trim(), verdict).then(saved => {
      if (saved) { setText(initial); setPreview(false); }
    });
  }}>
    {review && <label>审阅结果<select value={verdict} onChange={event => setVerdict(event.target.value)} disabled={preview}>
      <option value="clear">讲清楚了</option><option value="gap">有一步待补充</option>
    </select></label>}
    {preview ? <div className="community-preview"><strong>组内可见内容预览</strong><p>{text.trim()}</p></div>
      : <label>{title}<textarea value={text} onChange={event => setText(event.target.value)} required minLength={8} maxLength={limit} rows={4} /></label>}
    <div className="community-actions">
      <button type="submit" className="primary-button" disabled={busy || text.trim().length < 8}>{preview ? "确认共享" : "预览共享内容"}</button>
      {preview && <button type="button" className="text-button" onClick={() => setPreview(false)}>返回编辑</button>}
    </div>
  </form>;
}

function TeamMap({ group, concept, choose, ask, send, busy }: { group: Group; concept: string; choose: (id: string) => void; ask: () => void; send: Send; busy: boolean }) {
  const current = getConcept(concept) ?? concepts[3];
  const claim = group.claims.find(item => item.concept === current.id);
  const mine = claim?.author === group.viewer;
  const leadingReviewer = claim?.reviews.find(review => review.revision === claim.revision && review.verdict === "clear");
  return <div className="community-map">
    <div className="community-card community-diagram">
      <Diagram labels={labels} items={concepts.map(node => ({
        node, point: node, status: groupStatus(group.claims.find(item => item.concept === node.id)),
      }))} selected={current.id} onSelect={node => choose(node.id)} />
      <div className="community-map-key">{groupStates.map(state => <span key={state} className={"status-" + state}>
        <i aria-hidden="true"/>{labels[state]}
      </span>)}</div>
    </div>
    <section className="community-card community-discussion" aria-label="节点协作">
      <h2>{current.name}</h2>
      <p>{current.description}</p>
      <div className="community-actions">
        <Link className="text-button" href={mapHref(current)}>在总图中查看</Link>
        <button type="button" className="text-button" onClick={ask}>从这个卡点求助</button>
      </div>
      {!claim ? <button type="button" className="primary-button" disabled={busy} onClick={() => void send("claim", { concept: current.id })}>认领讲解</button> : <>
        <p><strong>{memberName(group, claim.author)}</strong> · {labels[groupStatus(claim)]}</p>
        {claim.explanation && <div className="community-preview"><strong>共享讲解 · 第 {claim.revision} 版</strong><p>{claim.explanation}</p></div>}
        {leadingReviewer && groupStatus(claim) === "verified" && <p>本节点金牌贡献者 · {memberName(group, claim.author)}，由 {memberName(group, leadingReviewer.author)} 审阅</p>}
        {mine && <ShareForm key={current.id + claim.revision} title={claim.explanation ? "编辑讲解或补充漏洞" : "写一段愿意分享的讲解"}
          initial={claim.explanation ?? ""} busy={busy} submit={text => send("explain", { concept: current.id, revision: claim.revision, text })} />}
        {mine && !claim.explanation && <button type="button" className="text-button" disabled={busy} onClick={() => void send("release", { concept: current.id })}>取消认领</button>}
        {!mine && claim.explanation && !claim.reviews.some(review => review.author === group.viewer && review.revision === claim.revision) &&
          <ShareForm key={current.id + claim.revision} title="写下审阅意见" review limit={2000} busy={busy}
            submit={(text, verdict) => send("review", { concept: current.id, revision: claim.revision, text, verdict })}/>}
        {claim.reviews.length > 0 && <ul className="community-items">{claim.reviews.map(review => <li key={review.id}>
          <strong>{memberName(group, review.author)} · {review.verdict === "clear" ? "已讲清" : "待补充"}</strong>
          <p>{review.text}</p>
          <details><summary>审阅所依据的第 {review.revision} 版</summary><p>{review.source}</p></details>
        </li>)}</ul>}
      </>}
    </section>
  </div>;
}

function HelpDesk({ group, concept, choose, send, busy, reference }: { group: Group; concept: string; choose: (id: string) => void; send: Send; busy: boolean; reference?: string }) {
  const referenceAvailable = group.help.some(item => item.id === reference);
  useEffect(() => {
    const entry = reference && referenceAvailable && document.getElementById("group-help-" + reference);
    if (entry) {
      entry.focus({ preventScroll: true });
      entry.scrollIntoView({ block: "nearest" });
    }
  }, [reference, referenceAvailable]);
  return <div className="community-help">
    <section className="community-card community-discussion">
      <h2>发布红灯求助</h2>
      <label className="community-form">卡住的知识点<select value={concept} onChange={event => choose(event.target.value)}>
        {concepts.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
      </select></label>
      <ShareForm key={concept} title="哪一步卡住了？" busy={busy} limit={2000} submit={text => send("ask", { concept, text })} />
    </section>
    <section aria-label="小组求助记录" className="community-help-list">
      {reference && !referenceAvailable && <p role="status">当前小组无法打开这条求助。</p>}
      {!group.help.length && <div className="community-card"><p>组内还没有求助。</p></div>}
      {group.help.map(help => <article className="community-card community-discussion" key={help.id} id={"group-help-" + help.id} tabIndex={-1}>
        <h2>{getConcept(help.concept)?.name ?? help.concept}</h2>
        <p>{memberName(group, help.author)} · {help.accepted ? "已解决" : "需要帮助"}</p>
        <p className="community-note">{help.question}</p>
        {help.notes.length > 0 && <ul className="community-items">{help.notes.map(note => <li key={note.id}>
          <strong>{memberName(group, note.author)} · {help.accepted === note.id ? "已采纳 · +10 积分" : "漂流笔记"}</strong>
          <p>{note.text}</p>
          {!help.accepted && help.author === group.viewer && <button className="secondary-button" type="button" disabled={busy}
            onClick={() => void send("accept", { help: help.id, note: note.id })}>采纳并标为解决</button>}
        </li>)}</ul>}
        {help.author !== group.viewer && !help.accepted && <ShareForm title="投递一段漂流笔记" busy={busy} submit={text => send("help-note", { help: help.id, text })} />}
      </article>)}
    </section>
  </div>;
}

function ActiveCommunity({ owner, preferred, initialView, concept, initialReference }: {
  owner: string; preferred?: string; initialView: CommunityView; concept?: string; initialReference?: string;
}) {
  const [screen, setScreen] = useState<GroupResponse>();
  const [selectedConcept, selectConcept] = useState(concept ?? "kinetic-energy-theorem");
  const [view, setView] = useState<CommunityView>(initialView);
  const [reference, setReference] = useState(initialReference);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState<Write>();
  const active = useRef(false);
  const readSequence = useRef(0);
  const foregroundRead = useRef<number | undefined>(undefined);
  const current = screen?.group;
  const groupId = current?.id;

  const load = useCallback((group?: string, signal?: AbortSignal, quiet = false, help?: string) => {
    if (quiet && foregroundRead.current !== undefined) return;
    const sequence = ++readSequence.current;
    if (!quiet) foregroundRead.current = sequence;
    return loadGroup(group, signal, help).then(next => {
      if (!signal?.aborted && readSequence.current === sequence) {
        setScreen(next);
        if (!quiet) setProblem("");
      }
    }, error => {
      if (!quiet && !signal?.aborted && readSequence.current === sequence) setProblem(error instanceof Error ? error.message : "小组暂不可用。");
    }).finally(() => { if (foregroundRead.current === sequence) foregroundRead.current = undefined; });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(preferred, controller.signal, false, initialView === "help" ? initialReference : undefined);
    return () => controller.abort();
  }, [load, preferred, initialView, initialReference]);

  useEffect(() => {
    if (!groupId) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (!active.current && document.visibilityState === "visible") void load(groupId, controller.signal, true, view === "help" ? reference : undefined);
    }, 25000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [groupId, load, reference, view]);

  async function write(operation: Write) {
    if (active.current) return false;
    active.current = true;
    readSequence.current++;
    setBusy(true);
    setProblem("");
    setRetry(undefined);
    try {
      const response = await groupRequest(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...operation, expectedUser: owner }) });
      setScreen(response);
      if (operation.action === "seen") window.dispatchEvent(new Event(studyInboxChanged));
      if ((operation.action === "create" || operation.action === "join") && response.group &&
          window.location.pathname === "/community" && workspaceOwner() === owner) {
        replaceModuleQuery({ group: response.group.id, reference: "" });
      }
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "保存失败。");
      setRetry(operation);
      return false;
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  const send: Send = (action, input) => write({ group: action === "create" || action === "join" ? null : current?.id ?? null, requestId: crypto.randomUUID(), action, input });

  function choosePosition(nextView: CommunityView, nextConcept = selectedConcept, nextReference?: string) {
    setView(nextView);
    selectConcept(nextConcept);
    setReference(nextReference);
    replaceModuleQuery({ group: current?.id ?? "", view: nextView === "map" ? "" : nextView, concept: nextConcept, reference: nextReference ?? "" });
  }

  return <>
    {problem && <div role="alert" className="community-card community-error">
      <p>{problem}</p><div className="community-actions">
        {retry && <button className="text-button" disabled={busy} onClick={() => void write(retry)}>重试保存</button>}
        <button className="text-button" disabled={busy} onClick={() => { setRetry(undefined); void load(); }}>重新读取小组</button>
      </div>
    </div>}
    {screen && <div className="community-bar">
      <label>当前小组<select value={current?.id ?? ""} disabled={busy} onChange={event => {
        const id = event.target.value;
        setReference(undefined);
        replaceModuleQuery({ group: id, reference: "" });
        if (id) void load(id);
        else { readSequence.current++; setScreen({ ...screen, group: null }); }
      }}><option value="">创建或加入小组</option>{screen.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
      {current && <button type="button" className="secondary-button" disabled={busy}
        onClick={() => void load(current.id, undefined, false, view === "help" ? reference : undefined)}>刷新小组</button>}
    </div>}
    {!screen && !problem && <p role="status">正在读取小组…</p>}
    {screen && !current && <GroupSignup send={send} busy={busy}/>}
    {current && <>
      <div className="community-overview">
      <details className="community-card community-members">
        <summary>成员与邀请码 · {current.members.length} 人</summary>
        <ul>{current.members.map(member => <li key={member.id}>{member.name}{member.owner ? " · 组长" : ""} · {member.points} 积分{member.points >= 10 ? " · 互助者" : ""}</li>)}</ul>
        {current.invite && <div className="community-form">
          <label>小组邀请码<input value={current.invite} readOnly onFocus={event => event.currentTarget.select()}/></label>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void send("rotate", {})}>更新邀请码</button>
        </div>}
      </details>
      <details className="community-card community-members">
        <summary>小组通知 · {current.notifications.filter(item => !item.seen).length} 条未读</summary>
        {current.notifications.length ? <ul className="community-inbox">{current.notifications.map(item => <li key={item.id}>
          <button type="button" className="text-button" disabled={busy} onClick={() => {
            if (item.kind === "review") choosePosition("map", item.reference);
            else choosePosition(item.kind.startsWith("duel-") ? "arena" : "help", selectedConcept, item.reference);
            if (!item.seen) void send("seen", { notification: item.id });
          }}>{!item.seen && <span aria-hidden="true">● </span>}{studyNotificationLabels[item.kind]}</button>
        </li>)}</ul> : <p>暂无通知。</p>}
        <Link className="text-button" href={studyInboxPath}>打开通知列表</Link>
      </details>
      </div>
      <div className="mode-tabs community-tabs" role="group" aria-label="小组功能">
        <button type="button" aria-pressed={view === "map"} onClick={() => choosePosition("map")}>组队图谱</button>
        <button type="button" aria-pressed={view === "arena"} onClick={() => choosePosition("arena")}>学生擂台</button>
        <button type="button" aria-pressed={view === "help"} onClick={() => choosePosition("help")}>红灯求助</button>
      </div>
      {view === "map" ? <TeamMap key={current.id} group={current} concept={selectedConcept} choose={id => choosePosition("map", id)} ask={() => choosePosition("help")} send={send} busy={busy}/>
        : view === "arena" ? <StudyArena key={current.id} group={current} reference={reference} onUpdate={() => { void load(current.id, undefined, true); }} />
          : <HelpDesk key={current.id} group={current} concept={selectedConcept} choose={id => choosePosition("help", id, reference)} send={send} busy={busy} reference={reference}/>}
    </>}
  </>;
}

export function StudyCommunity({ inbox, ...props }: {
  inbox?: boolean; preferred?: string; initialView: CommunityView; concept?: string; initialReference?: string;
}) {
  const { account, status } = useAccount();
  return <main id="main-content" className="course-content community-page">
    <header><h1>学习小组</h1><p>认领知识点、互相审阅，把卡住的那一步交给队友一起想。</p></header>
    {status === "loading" ? <p role="status">正在检查登录状态…</p> : !account || status === "expired" ?
      <section className="community-card"><h2>登录后进入小组</h2><p>同组成员可以查看你确认共享的讲解、审阅和漂流笔记。</p><Link href="/settings" className="primary-button">打开账户设置</Link></section>
      : inbox ? <StudyInboxView key={account.id} owner={account.id} />
      : <ActiveCommunity key={JSON.stringify([account.id, props.preferred, props.initialView, props.concept, props.initialReference])}
        owner={account.id} {...props}/>}
  </main>;
}
