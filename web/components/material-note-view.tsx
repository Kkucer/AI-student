"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { MathPreview } from "./math";
import { materialSourceHref } from "@/lib/material-graph";
import {
  materialListeningMarkdown, materialListeningNotes, materialNoteContents, materialNoteHref, materialNoteMarkdown,
  type MaterialNote, type MaterialNoteGap,
} from "@/lib/material-notes";
import { describeStep } from "@/lib/notebook";
import { downloadNote } from "@/lib/obsidian-vault";
import "./material-note.css";

export function MaterialTurnEvidence({ entry, onOpen }: {
  entry: ReturnType<typeof materialListeningNotes>[number]; onOpen?: (button: HTMLButtonElement) => void;
}) {
  const { message, status, role } = entry;
  const answer = entry.answer ?? entry.quote;
  const article = useRef<HTMLElement>(null);
  const anchor = "material-turn-" + message.id;
  useEffect(() => {
    if (window.location.hash.slice(1) !== anchor) return;
    article.current?.focus({ preventScroll: true });
    article.current?.scrollIntoView({ block: "nearest" });
  }, [anchor]);
  return <section id={anchor} ref={article} tabIndex={-1} className="material-note-turn" aria-label="原对话与讲解">
    <h3>讲解第 {message.step.revision} 版 · {status}</h3>
    {message.step.text && message.step.text !== answer && <p>{message.step.text}</p>}
    {message.step.formula && <MathPreview source={message.step.formula} />}
    {answer && <blockquote><strong>我的回答</strong><p>{answer}</p></blockquote>}
    <blockquote><strong>{role}</strong><p>{message.text}</p></blockquote>
    {message.assessment?.sourceQuote && <blockquote><strong>讲义依据</strong><p>{message.assessment.sourceQuote}</p></blockquote>}
    {onOpen && <button type="button" className="text-button" onClick={event => onOpen(event.currentTarget)}>打开该轮对话</button>}
  </section>;
}

export function MaterialNotePreview({ note, gaps = [] }: { note: MaterialNote; gaps?: MaterialNoteGap[] }) {
  const { snapshot } = note;
  const { current, heard, supported, latestQuestion } = materialNoteContents(note);
  return <div className="material-note-preview">
    {(snapshot.sources.length > 0 || snapshot.formulas.length > 0) && <section>
      <h3>讲义定义与公式</h3>
      {snapshot.sources.map(source => <div key={source.id}>
        {note.archived ? <strong>{source.label}</strong> :
          <Link className="text-button" href={materialSourceHref(note.materialId, source.id, note.pointId)}>查看{source.label}</Link>}
        {source.excerpt && <blockquote>{source.excerpt}</blockquote>}
      </div>)}
      {snapshot.formulas.map((formula, index) => <MathPreview source={formula} key={index} />)}
    </section>}
    {current && <section>
      <h3>我的讲解 · {describeStep(current)}</h3>
      <p>{current.text}</p>{current.formula && <MathPreview source={current.formula} />}
    </section>}
    {supported && <section>
      <h3>已讲清依据</h3>
      {supported.quote && <blockquote><strong>我的讲解</strong><p>{supported.quote}</p></blockquote>}
      <blockquote><strong>讲义摘录</strong><p>{supported.message.assessment?.sourceQuote}</p></blockquote>
      <Link className="text-button" href={supported.source}>查看这次验收</Link>
    </section>}
    {(gaps.length > 0 || latestQuestion) && <section>
      <h3>待补讲</h3>
      {gaps.map(gap => <div key={gap.href}><p>{gap.question}</p><Link className="text-button" href={gap.href}>{gap.reportName}</Link></div>)}
      {latestQuestion && <div><p>{latestQuestion.message.text}</p><Link className="text-button" href={latestQuestion.source}>查看 AI 追问</Link></div>}
    </section>}
    {heard.length > 0 && <details className="material-note-listening">
      <summary>AI 学生听课笔记 · {heard.length} 轮</summary>
      <div className="material-note-entries">{heard.map(entry => <div key={entry.message.id}>
        <strong>第 {entry.message.step.revision} 版 · {entry.role} · {entry.status}</strong>
        <p>{entry.message.text}</p>
        <Link className="text-button" href={entry.source}>查看原对话与讲解</Link>
      </div>)}</div>
      <button type="button" className="secondary-button" onClick={() => downloadNote(
        snapshot.title + " · AI学生听课笔记.md", materialListeningMarkdown(note, window.location.origin))}>导出听课笔记</button>
    </details>}
  </div>;
}

export function MaterialNoteCard({ note, gaps = [] }: { note: MaterialNote; gaps?: MaterialNoteGap[] }) {
  const [expanded, setExpanded] = useState(false);
  const current = note.session.steps[0];
  return <article className="journal-row material-note-card">
    <div><span className="journal-meta">{note.snapshot.materialTitle}</span><h3>{note.snapshot.title}</h3>
      <p>{note.archived ? "历史版本" : gaps.length ? "待补讲" : current ? describeStep(current) : "讲解草稿"}</p></div>
    <div className="journal-actions">
      <Link href={materialNoteHref(note)} className="text-button">{note.archived ? "查看历史讲解" : "查看讲解"}</Link>
      <button type="button" className="secondary-button" onClick={() =>
        downloadNote(note.snapshot.title + ".md", materialNoteMarkdown(note, window.location.origin, gaps))}>下载 Markdown</button>
    </div>
    <details className="material-note-details" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>展开笔记</summary>
      {expanded && <MaterialNotePreview note={note} gaps={gaps} />}
    </details>
  </article>;
}
