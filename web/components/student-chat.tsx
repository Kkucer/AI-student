"use client";

import { Bot, ChevronDown, MessageCircle, Send, Sparkles, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type RefObject } from "react";
import type { AgentRun } from "@/lib/agent-client";
import type { BoardSelection } from "@/lib/board-selection";
import { chatDraftKey, findBoardSource, type Message, type Session, type Step } from "@/lib/study";
import { MathPreview } from "./math";
import { isStudentRole, studentRoles, type StudentRole, type TutorMode } from "@/lib/tutor";
import { BoardSelectionPreview } from "./whiteboard";

function isBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.currentTarget !== event.target) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

export function restoreChatFocus(trigger: HTMLElement | null, launcher: HTMLButtonElement | null) {
  if (trigger?.isConnected && !trigger.matches(":disabled")) {
    trigger.focus({ preventScroll: true });
    if (document.activeElement === trigger) return;
  }
  launcher?.focus({ preventScroll: true });
}

function chatDraftLabel(session: Session, key: string) {
  if (key === chatDraftKey(null)) return "未关联步骤";
  const separator = key.lastIndexOf(":");
  const stepId = key.slice(0, separator);
  const revision = Number(key.slice(separator + 1));
  if (separator < 1 || !Number.isSafeInteger(revision) || revision < 1) return "历史草稿";
  const index = session.steps.findIndex(step => step.id === stepId);
  return (index < 0 ? "历史步骤" : "第 " + (index + 1) + " 步") + " · 版本 " + revision;
}

type Props = {
  session: Session;
  opened: boolean;
  target: Step | null;
  anchor: string | null;
  role: StudentRole;
  mode: TutorMode;
  sketch?: BoardSelection;
  launcherRef: RefObject<HTMLButtonElement | null>;
  onOpen: (trigger: HTMLElement) => void;
  onClose: () => void;
  onJump: (message: Message) => void;
  onJumpBoard?: (message: Message) => void;
  onRemoveSketch?: () => void;
  onWrite: () => void;
  onDraft: (value: string, onlyIfEmpty?: boolean) => void;
  onSend: (value: string) => void;
  onSeen: (replyId: string) => void;
  onRole: (role: StudentRole) => void;
  onRetry: (local?: boolean) => void;
  onAgent?: (instruction: string, local?: boolean) => Promise<AgentRun>;
};

type AgentEntry = { id: string; instruction: string; run?: AgentRun; error?: string; undone?: boolean };
const agentExamples = ["整理我的笔记", "制定今日复习计划", "把“动能定理要先确认合力和质量恒定”加入笔记"];

export function StudentChat({ session, opened, target, anchor, role, mode, sketch, launcherRef, onOpen, onClose,
  onJump, onJumpBoard, onRemoveSketch, onWrite, onDraft, onSend, onSeen, onRole, onRetry, onAgent }: Props) {
  const [agentMode, setAgentMode] = useState(false);
  const [agentInput, setAgentInput] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentRuns, setAgentRuns] = useState<AgentEntry[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const backdropPress = useRef<{ pointerId: number; released: boolean } | null>(null);
  const [newMessage, setNewMessage] = useState(false);
  const latest = session.messages.findLast((message) => message.role === "student");
  const latestId = latest?.id;
  const lastEntry = session.messages.at(-1)?.id;
  const unread = !!latestId && session.seenMessage !== latestId;
  const active = target && session.steps.find((step) => step.id === target.id && step.revision === target.revision);
  const currentDraft = chatDraftKey(target);
  const draft = session.drafts[currentDraft] ?? "";
  const canSend = Boolean(active || !target);
  const hasInput = Boolean(draft.trim() || sketch);
  const savedDrafts = opened ? Object.entries(session.drafts).filter(([key, value]) =>
    (!canSend || key !== currentDraft) && value.trim()) : [];
  const stepNumber = active ? session.steps.findIndex((step) => step.id === active.id) + 1 : null;

  useEffect(() => {
    const element = dialog.current;
    if (!element || !opened) return;
    element.showModal();
    backdropPress.current = null;
    closeButton.current?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    function resize() {
      if (!viewport || !element) return;
      element.style.setProperty("--visual-height", viewport.height + "px");
      element.style.setProperty("--keyboard-inset", Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + "px");
    }
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      element.close();
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
    };
  }, [opened]);

  useEffect(() => {
    if (!opened) return;
    const frame = requestAnimationFrame(() => {
      const area = log.current;
      if (!area) return;
      const entry = anchor ? document.getElementById("turn-" + anchor) : null;
      area.scrollTop = entry ? Math.max(0, entry.offsetTop - 12) : area.scrollHeight;
      atBottom.current = !entry || area.scrollHeight - area.scrollTop - area.clientHeight <= 36;
      setNewMessage(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [opened, anchor]);

  useEffect(() => {
    if (!opened || !lastEntry) return;
    const frame = requestAnimationFrame(() => {
      if (log.current && atBottom.current) {
        log.current.scrollTop = log.current.scrollHeight;
        if (latestId) onSeen(latestId);
      } else if (latestId && latestId === anchor) {
        onSeen(latestId);
      } else {
        setNewMessage(unread);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [opened, lastEntry, latestId, unread, anchor, onSeen]);

  function reachLatest() {
    atBottom.current = true;
    setNewMessage(false);
    if (latestId) onSeen(latestId);
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSend && !session.pending && hasInput) {
      atBottom.current = true;
      setNewMessage(false);
      onSend(draft.trim());
    }
  }

  async function submitAgent(event: FormEvent<HTMLFormElement>, local = false, retry?: string) {
    event.preventDefault();
    const instruction = (retry ?? agentInput).trim();
    if (!onAgent || !instruction || agentBusy) return;
    const id = crypto.randomUUID();
    setAgentBusy(true);
    setAgentInput("");
    try {
      const run = await onAgent(instruction, local);
      setAgentRuns(items => [...items, { id, instruction, run }]);
    } catch (error) {
      const message = error instanceof Error && error.name === "TimeoutError" ? "Agent 超时。" :
        error instanceof Error && !/fetch|load failed|network/i.test(error.message) ? error.message : "暂时无法连接 Agent 服务。";
      setAgentRuns(items => [...items, { id, instruction, error: message }]);
    } finally {
      setAgentBusy(false);
      requestAnimationFrame(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; });
    }
  }

  function leave(action: () => void) {
    dialog.current?.close();
    action();
  }

  function dismissBackdrop(event: MouseEvent<HTMLDialogElement>) {
    const dismissed = backdropPress.current?.released && isBackdrop(event);
    backdropPress.current = null;
    if (dismissed) leave(onClose);
  }

  return (
    <>
      <button className="chat-launcher chat-glass" type="button" ref={launcherRef} aria-haspopup="dialog" aria-expanded={opened}
        aria-label={unread ? "AI 学生，有未读回复" : "AI 学生"} onClick={(event) => onOpen(event.currentTarget)}>
        <span className="chat-launcher-icon"><MessageCircle size={16} aria-hidden="true" /></span>
        <span className="launcher-label">
          <strong>AI 学生</strong>
          {(latest || session.pending) && <span>{session.pending?.error ? "评估待重试" : session.pending ? "正在思考…" : latest?.text}</span>}
        </span>
        {unread && <span className="unread-dot" aria-hidden="true" />}
      </button>
      {opened && (
        <dialog className="chat-dialog" aria-labelledby="chat-title" ref={dialog}
          onPointerDown={event => {
            if (!event.isPrimary) return;
            backdropPress.current = event.button === 0 && isBackdrop(event) ? { pointerId: event.pointerId, released: false } : null;
          }}
          onPointerUp={event => {
            const press = backdropPress.current;
            if (press?.pointerId === event.pointerId) {
              if (isBackdrop(event)) press.released = true;
              else backdropPress.current = null;
            }
          }}
          onPointerCancel={event => {
            if (backdropPress.current?.pointerId === event.pointerId) backdropPress.current = null;
          }}
          onClick={dismissBackdrop} onCancel={(event) => { event.preventDefault(); leave(onClose); }}>
          <div className="message-log" ref={log} role="log" aria-label="本节对话记录"
            onScroll={(event) => {
              const area = event.currentTarget;
              atBottom.current = area.scrollHeight - area.scrollTop - area.clientHeight <= 36;
              if (atBottom.current) reachLatest();
            }}>
            {!session.messages.length && <article className="message message-student">
              <span className="message-author">AI 学生</span>
              <div className="message-bubble"><p>{sketch ? "可以附上一句你对这片笔迹的解释。" : "先写下你的第一步，AI 会针对这一步提问。"}</p>
                {!sketch && <button type="button" className="text-button message-link" onClick={() => leave(onWrite)}>返回推导</button>}
              </div>
            </article>}
            {session.messages.map((message) => {
              const old = !session.steps.some((step) => step.id === message.step.id && step.revision === message.step.revision);
              const source = findBoardSource(message, session.messages);
              const observation = message.assessment?.boardObservation;
              return (
                <article className={"message message-" + message.role} key={message.id} id={"turn-" + message.id}
                  tabIndex={message.id === latestId ? -1 : undefined}>
                  <span className="message-author">{message.role === "student" ? message.assessment ? studentRoles[message.assessment.role] : "AI 学生" : "我"}</span>
                  <div className="message-bubble">
                    {message.text && <p>{message.text}</p>}
                    {source && message.role === "user" && <BoardSelectionPreview snapshot={source} />}
                    {message.role === "user" && message.text !== message.step.formula && message.step.formula &&
                      session.messages.find((item) => item.role === "user" && item.step.id === message.step.id && item.step.revision === message.step.revision)?.id === message.id &&
                      <MathPreview source={message.step.formula} />}
                    {message.role === "student" && <>
                      {message.assessment?.misconception && <div className="tutor-feedback">
                        <span>纠错练习中的故意误解</span>
                        {!!session.finishedAt && <p>澄清　{message.assessment.misconception}</p>}
                      </div>}
                      {!!message.assessment?.checks?.length && <p className="tutor-feedback">{message.assessment.checks.map(check => check === "dimension" ? "量纲检查" : "极限检查").join(" · ")}</p>}
                      {observation && observation.message !== message.text && <p className="tutor-feedback">{observation.message}</p>}
                      <button type="button" className="text-button message-link" onClick={() => leave(() => onJump(message))}>查看第 {message.index + 1} 步{old ? " · 历史版本" : ""}</button>
                      {old && <details className="old-source"><summary>当时的推导</summary>
                        {message.step.text && <p>{message.step.text}</p>}<MathPreview source={message.step.formula} />
                      </details>}
                    </>}
                    {source && onJumpBoard && <button type="button" className="text-button message-link" onClick={() => leave(() => onJumpBoard(message))}>查看当时的白板</button>}
                  </div>
                </article>
              );
            })}
            {agentRuns.map(entry => <article className="message message-student agent-run" key={entry.id}>
              <span className="message-author"><Bot size={13} aria-hidden="true" /> Agent{entry.run ? entry.run.mode === "model" ? " · 联网" : " · 本地规则" : ""}</span>
              <div className="message-bubble">
                <p className="agent-ask">你：{entry.instruction}</p>
                {entry.error ? <>
                  <p role="alert">{entry.error}</p>
                  <button type="button" className="text-button" onClick={event => void submitAgent(event as unknown as FormEvent<HTMLFormElement>, true, entry.instruction)}>改用本地规则重试</button>
                </> : <>
                  <p>{entry.run?.reply}</p>
                  {!!entry.run?.applied.length && <ul className="agent-actions">{entry.run.applied.map((item, index) => <li key={index}>{item}</li>)}</ul>}
                  {!!entry.run?.applied.length && !entry.undone && <button type="button" className="text-button" onClick={() => {
                    entry.run?.undo();
                    setAgentRuns(items => items.map(item => item.id === entry.id ? { ...item, undone: true } : item));
                  }}><Undo2 size={13} aria-hidden="true" /> 撤销笔记、计划和关系的修改</button>}
                  {entry.undone && <p className="tutor-feedback">已撤销。加入复习的记录不会被撤销。</p>}
                </>}
              </div>
            </article>)}
            {agentBusy && <p className="thinking" role="status">Agent 正在处理…</p>}
            {session.pending && !session.pending.error && <p className="thinking" role="status">AI 学生正在思考…</p>}
          </div>
          {newMessage && <button type="button" className="text-button new-message" onClick={() => {
            if (log.current) log.current.scrollTop = log.current.scrollHeight;
            if (latestId) document.getElementById("turn-" + latestId)?.focus({ preventScroll: true });
            reachLatest();
          }}>查看新消息</button>}
          <section className="chat-composer chat-glass">
            <header className="chat-top">
              <Sparkles size={16} aria-hidden="true" />
              <h2 id="chat-title">AI 学生</h2>
              <select className="tutor-role" aria-label="AI 学生角色" disabled={!!session.pending} value={role} onChange={event => {
                if (isStudentRole(event.target.value)) onRole(event.target.value);
              }}>
                {Object.entries(studentRoles).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <span>{(session.pending?.tutor?.mode ?? mode) === "model" ? "联网评估" : "本地演示"}</span>
              <button type="button" className="icon-button chat-close" aria-label="收起对话" ref={closeButton} onClick={() => leave(onClose)}><ChevronDown size={17} aria-hidden="true" /></button>
            </header>
            {onAgent && <div className="chat-modes" role="group" aria-label="对话模式">
              <button type="button" aria-pressed={!agentMode} onClick={() => setAgentMode(false)}><MessageCircle size={14} aria-hidden="true" />向 AI 学生提问</button>
              <button type="button" aria-pressed={agentMode} onClick={() => setAgentMode(true)}><Bot size={14} aria-hidden="true" />全体 Agent</button>
            </div>}
            {agentMode && onAgent ? <form className="chat-form" onSubmit={event => void submitAgent(event)}>
              <label className="sr-only" htmlFor="agent-input">给 Agent 的指令</label>
              <div className="chat-input-row">
                <textarea id="agent-input" rows={1} value={agentInput} placeholder="告诉 Agent 要做什么，例如：整理我的笔记" onChange={event => setAgentInput(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }} />
                <button className="primary-button" type="submit" disabled={!agentInput.trim() || agentBusy}><Bot size={16} aria-hidden="true" />执行</button>
              </div>
              <div className="agent-examples">{agentExamples.map(example => <button key={example} type="button" className="text-button" onClick={() => {
                setAgentInput(example);
                document.getElementById("agent-input")?.focus({ preventScroll: true });
              }}>{example.length > 16 ? example.slice(0, 16) + "…" : example}</button>)}</div>
            </form> : session.pending?.error ? <div className="tutor-retry">
              <p role="alert">{session.pending.error} 本次讲解已保留。</p>
              <button className="primary-button" type="button" onClick={() => onRetry()}>重试联网评估</button>
              <button className="secondary-button" type="button" onClick={() => onRetry(true)}>本地回放本次讲解</button>
            </div> : canSend ? <form className="chat-form" onSubmit={send}>
              {sketch && <div className="mb-2 flex flex-wrap items-center gap-2 text-sm" aria-label="已附上白板选区">
                <BoardSelectionPreview snapshot={sketch} />
                {onRemoveSketch && <button type="button" className="text-button flex items-center gap-1" onClick={() => {
                  onRemoveSketch();
                  document.getElementById("chat-input")?.focus({ preventScroll: true });
                }}><X size={15} aria-hidden="true" />移除选区</button>}
              </div>}
              <label className="sr-only" htmlFor="chat-input">{stepNumber ? "解释第 " + stepNumber + " 步" : "开始对话"}</label>
              <div className="chat-input-row">
                <textarea id="chat-input" rows={1} value={draft} placeholder={stepNumber ? "解释第 " + stepNumber + " 步，或继续提问…" : "输入你的讲解或问题…"} onChange={(event) => onDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }} />
                <button className="primary-button" type="submit" disabled={!hasInput || !!session.pending}><Send size={16} aria-hidden="true" />发送</button>
              </div>
            </form> : <div className="chat-footer"><button className="secondary-button" type="button" onClick={() => leave(onWrite)}>返回推导</button></div>}
            {savedDrafts.length > 0 && <details className="chat-saved-drafts">
              <summary>未发送草稿（{savedDrafts.length}）</summary>
              <ul>
                {savedDrafts.map(([key, value]) => {
                  const label = chatDraftLabel(session, key);
                  return <li key={key}>
                    <strong>{label}</strong>
                    <p>{value}</p>
                    {canSend && !session.pending && !draft.trim() && <button type="button" className="text-button" aria-label={"带入" + label + "的草稿"}
                      onClick={() => { onDraft(value, true); document.getElementById("chat-input")?.focus({ preventScroll: true }); }}>带入输入框</button>}
                  </li>;
                })}
              </ul>
            </details>}
          </section>
        </dialog>
      )}
    </>
  );
}
