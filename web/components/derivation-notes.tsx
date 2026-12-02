"use client";

import { Bot, Loader2, MessageCircle, PenLine, RefreshCw, Send } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { formulaAt, locateMarks, maxNotesLength, type NoteMark, type NotesMode, type NotesState } from "@/lib/derivation-notes";
import type { LessonId } from "@/lib/lessons";
import { analyzeNotes, backToWriting, setNotesMode, setNotesText, startNotesReview, type TutorContext } from "@/lib/study";
import { personas } from "@/lib/tutor-personas";
import { MarkdownView, tryMath } from "./markdown";
import "./derivation-notes.css";

type Props = {
  lessonId: LessonId;
  notes: NotesState;
  tutor: TutorContext;
  busy: boolean;
  placeholder: string;
  onAsk: (mark: NoteMark, button: HTMLElement) => void;
};

type Hover = { mark: NoteMark; x: number; y: number };

const modeLabels: Record<NotesMode, { title: string; hint: string }> = {
  sync: { title: "同步", hint: "停笔片刻后，AI 自动重新分析" },
  manual: { title: "手动提交", hint: "写好后点「提交给 AI」才分析" },
};

export function DerivationNotes({ lessonId, notes, tutor, busy, placeholder, onAsk }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const lastRequested = useRef("");
  const hideTimer = useRef<number | undefined>(undefined);
  const frame = useRef(0);
  const [hover, setHover] = useState<Hover | null>(null);
  const [caret, setCaret] = useState(0);
  const reviewing = notes.phase === "reviewing";
  const persona = personas[tutor.role];
  const located = useMemo(() => locateMarks(notes.text, notes.marks), [notes.text, notes.marks]);
  const current = useMemo(() => {
    const found = formulaAt(notes.text, caret);
    return found && found.source ? { ...found, ...tryMath(found.source, true) } : undefined;
  }, [notes.text, caret]);
  const asked = useMemo(() => new Set(notes.asked ?? []), [notes.asked]);
  const { role, mode, provider, historyTopic } = tutor;

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = Math.max(element.scrollHeight + 2, 240) + "px";
  }, [notes.text]);

  useEffect(() => {
    if (!reviewing || notes.mode !== "sync") return;
    const text = notes.text;
    if (!text.trim() || text === notes.analyzedText || text === lastRequested.current) return;
    const timer = window.setTimeout(() => {
      lastRequested.current = text;
      analyzeNotes(lessonId, { role, mode, provider, historyTopic });
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [reviewing, notes.mode, notes.text, notes.analyzedText, lessonId, role, mode, provider, historyTopic]);

  useEffect(() => () => {
    window.clearTimeout(hideTimer.current);
    cancelAnimationFrame(frame.current);
  }, []);

  function show(id: string, x: number, y: number) {
    window.clearTimeout(hideTimer.current);
    const mark = notes.marks.find(item => item.id === id);
    if (!mark) return;
    setHover(current => current?.mark.id === id ? current : { mark, x, y });
  }

  function scheduleHide() {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setHover(null), 280);
  }

  function trackPointer(event: MouseEvent<HTMLTextAreaElement>) {
    const { clientX, clientY } = event;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const hit = document.elementsFromPoint(clientX, clientY).find(element => element instanceof HTMLElement && element.dataset.mark);
      if (hit instanceof HTMLElement && hit.dataset.mark) show(hit.dataset.mark, clientX, clientY);
      else if (hover) scheduleHide();
    });
  }

  function previewPointer(event: MouseEvent<HTMLDivElement>) {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-mark]");
    if (target?.dataset.mark) show(target.dataset.mark, event.clientX, event.clientY);
  }

  function submit(local = false) {
    if (!notes.text.trim()) return;
    lastRequested.current = notes.text;
    if (!reviewing) startNotesReview(lessonId);
    analyzeNotes(lessonId, { role, mode, provider, historyTopic }, local);
  }

  const pieces: { text: string; mark?: NoteMark }[] = [];
  let cursor = 0;
  for (const item of located) {
    if (item.start > cursor) pieces.push({ text: notes.text.slice(cursor, item.start) });
    pieces.push({ text: notes.text.slice(item.start, item.end), mark: item.mark });
    cursor = item.end;
  }
  pieces.push({ text: notes.text.slice(cursor) + "​" });

  const upToDate = notes.text === notes.analyzedText && !!notes.analyzedAt;
  const popoverLeft = hover ? Math.max(12, Math.min(hover.x - 20, (typeof window === "undefined" ? 800 : window.innerWidth) - 336)) : 0;

  return <section className="derivation-notes" aria-labelledby="notes-title">
    <header className="notes-header">
      <h3 id="notes-title"><PenLine size={17} aria-hidden="true" />{reviewing ? "我的理解" : "先把你的理解全部写下来"}</h3>
      {reviewing && <div className="notes-modes" role="group" aria-label="分析方式">
        {(Object.keys(modeLabels) as NotesMode[]).map(key => <button key={key} type="button" aria-pressed={notes.mode === key}
          title={modeLabels[key].hint} onClick={() => setNotesMode(lessonId, key)}>{modeLabels[key].title}</button>)}
      </div>}
    </header>

    <div className="notes-workspace">
    <div className="notes-source">
    <div className="notes-editor">
      <div className="notes-backdrop" aria-hidden="true">
        {pieces.map((piece, index) => piece.mark
          ? <span key={index} className={"note-mark-span" + (asked.has(piece.mark.id) ? " is-asked" : "")} data-mark={piece.mark.id}>{piece.text}</span>
          : <span key={index}>{piece.text}</span>)}
      </div>
      <textarea ref={area} id="notes-text" value={notes.text} maxLength={maxNotesLength} spellCheck={false}
        aria-label="我的推导与理解（支持 Markdown，公式用 $ 包裹）" placeholder={placeholder}
        onChange={event => { setCaret(event.target.selectionStart); setNotesText(lessonId, event.target.value); }}
        onSelect={event => setCaret(event.currentTarget.selectionStart)}
        onMouseMove={reviewing ? trackPointer : undefined} onMouseLeave={scheduleHide} />
    </div>
    {current && <div className="notes-caret-formula" role="status" aria-live="polite">
      <span>当前公式</span>
      {current.html ? <span className="notes-caret-math" dangerouslySetInnerHTML={{ __html: current.html }} />
        : <span className="notes-formula-error">公式有误：{current.error}</span>}
    </div>}
    <p className="notes-hint">支持 Markdown。行内公式写成 $E_k=\tfrac12mv^2$，独立公式用 $$ 包裹。右侧会实时显示渲染结果。</p>
    </div>
    <aside className="notes-live" aria-label="实时渲染">
      <h4>实时渲染</h4>
      {notes.text.trim()
        ? <div onMouseOver={reviewing ? previewPointer : undefined} onMouseLeave={scheduleHide}>
          <MarkdownView source={notes.text} marks={reviewing ? located.map(({ mark }) => ({ id: mark.id, quote: mark.quote, asked: asked.has(mark.id) })) : []} />
        </div>
        : <p className="notes-live-empty">写下的 Markdown 和 LaTeX 公式会在这里即时显示。</p>}
    </aside>
    </div>

    {!reviewing ? <div className="notes-start">
      <fieldset className="notes-mode-choice">
        <legend>写完之后，AI 如何跟进？</legend>
        {(Object.keys(modeLabels) as NotesMode[]).map(key => <label key={key}>
          <input type="radio" name="notes-mode" checked={notes.mode === key} onChange={() => setNotesMode(lessonId, key)} />
          <span><strong>{modeLabels[key].title}模式</strong><small>{modeLabels[key].hint}</small></span>
        </label>)}
      </fieldset>
      <button type="button" className="primary-button" disabled={!notes.text.trim() || notes.analyzing} onClick={() => submit()}>
        <Send size={16} aria-hidden="true" />写完了，请 AI 提问
      </button>
    </div> : <div className="notes-status" role="status">
      {notes.analyzing ? <span><Loader2 size={15} className="spin" aria-hidden="true" />{persona.name}正在阅读…</span>
        : notes.error ? <span className="notes-error">{notes.error}
          <button type="button" className="text-button" onClick={() => submit()}>重试</button>
          {tutor.mode === "model" && <button type="button" className="text-button" onClick={() => submit(true)}>改用本地规则</button>}</span>
          : located.length ? <span><Bot size={15} aria-hidden="true" />{persona.name}在 {located.length} 处有疑问。把鼠标移到黄色部分查看。</span>
            : upToDate ? <span><Bot size={15} aria-hidden="true" />这一轮没有发现需要追问的地方。</span>
              : notes.marks.length ? <span>改动过的部分已恢复原样，等待下一次分析。</span> : null}
      <span className="notes-actions">
        {notes.mode === "manual" && <button type="button" className="secondary-button" disabled={!notes.text.trim() || notes.analyzing || upToDate}
          onClick={() => submit()}><RefreshCw size={15} aria-hidden="true" />{upToDate ? "已是最新" : "提交给 AI"}</button>}
        <button type="button" className="text-button" onClick={() => backToWriting(lessonId)}>回到只写不问</button>
      </span>
    </div>}

    {reviewing && located.length > 0 && <ol className="notes-questions" aria-label="AI 的疑问">
      {located.map(({ mark }) => <li key={mark.id} className={asked.has(mark.id) ? "is-asked" : undefined}>
        <q>{mark.quote.length > 60 ? mark.quote.slice(0, 60) + "…" : mark.quote}</q>
        <p>{mark.question}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={event => onAsk(mark, event.currentTarget)}>
          <MessageCircle size={15} aria-hidden="true" />{asked.has(mark.id) ? "继续对话" : "加到对话"}
        </button>
      </li>)}
    </ol>}


    {hover && <div className="note-popover" role="group" aria-label="AI 的疑问" style={{ left: popoverLeft, top: Math.min(hover.y + 18, (typeof window === "undefined" ? 600 : window.innerHeight) - 150) }}
      onMouseEnter={() => window.clearTimeout(hideTimer.current)} onMouseLeave={scheduleHide}>
      <strong>{persona.name}</strong>
      <p>{hover.mark.question}</p>
      <button type="button" className="primary-button" disabled={busy} onClick={event => { setHover(null); onAsk(hover.mark, event.currentTarget); }}>
        <MessageCircle size={15} aria-hidden="true" />{asked.has(hover.mark.id) ? "继续对话" : "加到对话，让 AI 提问"}
      </button>
    </div>}
  </section>;
}
