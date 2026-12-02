"use client";

import Link from "next/link";
import { BookOpenText, Download, FileUp } from "lucide-react";
import { Suspense, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useSearchParams } from "next/navigation";
import { notesPrefix } from "@/lib/account-types";
import { affectsPart, readPart, workspaceOwner, writePart, workspaceScopeChanged } from "@/lib/workspace-storage";
import { useAccount } from "@/lib/account-sync";
import { useMaterialDiagnosticView } from "@/lib/diagnostics";
import { MathPreview } from "@/components/math";
import { MaterialNoteCard } from "@/components/material-note-view";
import { NotebookSync } from "@/components/notebook-sync";
import { lessons, lessonPath, type Lesson } from "@/lib/lessons";
import { materialPointKey } from "@/lib/material-practice";
import { replaceModuleQuery } from "@/lib/module-location";
import { archivedMaterialNote, snapshotMaterialNote, type MaterialNote } from "@/lib/material-notes";
import { usePublishedMaterials } from "@/lib/material-store";
import { courseLinks, describeStep, listeningMarkdown, listeningNotes, markdownNotes, messagesForStep, sourceLink, stepHasContent } from "@/lib/notebook";
import { emptySession, useStudy, type Session } from "@/lib/study";
import "@/components/notebook.css";

function LessonNotes({ lesson, session }: { lesson: Lesson; session: Session }) {
  const upload = useRef<HTMLInputElement>(null);
  const key = notesPrefix + lesson.id;
  const [extra, setExtra] = useState(() => {
    try { return readPart(key) ?? ""; } catch { return ""; }
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const hasSteps = session.steps.some(stepHasContent);
  const heard = listeningNotes(lesson, session);

  useEffect(() => {
    const restore = () => {
      try { setExtra(readPart(key) ?? ""); } catch { /* Leave current notes available for export. */ }
    };
    const refresh = (event: StorageEvent) => { if (!error && affectsPart(event, key)) restore(); };
    window.addEventListener(workspaceScopeChanged, restore);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(workspaceScopeChanged, restore);
      window.removeEventListener("storage", refresh);
    };
  }, [key, error]);

  function saveExtra(value: string) {
    setExtra(value);
    try { writePart(key, value); setError(""); } catch {
      setError("补充笔记尚未保存。可以重试，或先导出 Markdown。");
    }
  }
  async function importNote(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const owner = workspaceOwner();
    try {
      if (file.size > 256 * 1024) { setNotice("请选择 256 KB 以内的 Markdown 笔记。"); return; }
      const content = await file.text();
      if (owner !== workspaceOwner()) return;
      if (!content.trim()) { setNotice("所选文件为空。"); return; }
      const previous = error ? extra : readPart(key) ?? "";
      const prefix = previous.trim() ? previous.trimEnd() + "\n\n" : "";
      saveExtra(prefix + content);
      setNotice("已追加 " + file.name + " 的内容。");
    } catch { setNotice("文件读取失败，请重新选择。"); }
  }

  function download(listening = false) {
    const content = listening ? listeningMarkdown(lesson, session) : markdownNotes(lesson, session, extra);
    const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = lesson.title + (listening ? " · AI学生听课笔记.md" : ".md"); link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <article className="journal-paper">
    <div className="journal-bar"><span className="journal-meta">大学物理 / 功与能 / {lesson.number}</span>
      <div className="journal-actions">
        <button type="button" className="secondary-button" onClick={() => upload.current?.click()}><FileUp size={16}/>导入笔记</button>
        <input type="file" hidden accept=".md,.markdown,.txt,text/plain,text/markdown" ref={upload} onChange={importNote}/>
        <button type="button" className="primary-button" onClick={() => download()}><Download size={16}/>导出 Markdown</button>
      </div>
    </div>
    <h2>{lesson.title}</h2>
    <p className="journal-lede">{lesson.summary}</p>
    <div className="journal-quote"><MathPreview source={lesson.formula}/></div>
    <h3>我的推导与追问</h3>
    {!hasSteps && <p>这节课还没有个人推导。<Link className="text-button" href={lessonPath(lesson.id)}>开始讲解</Link></p>}
    {session.steps.map((step, index) => stepHasContent(step) && <section className="journal-step" key={step.id}>
      <div className="journal-bar"><strong>第 {index + 1} 步 · {describeStep(step)}</strong>
        <Link href={sourceLink(lesson, step)} className="text-button">回到原步骤</Link></div>
      <p>{step.text}</p><MathPreview source={step.formula}/>
      {messagesForStep(session, step).filter(item => item.role === "student" || item.text !== step.text).map(item =>
        <p key={item.id} className="journal-dialogue"><strong>{item.role === "student" ? "AI 学生" : "我的讲解"}　</strong>{item.text}</p>)}
    </section>)}
    <label htmlFor="supplement" className="journal-label">我的补充</label>
    <textarea id="supplement" className="journal-editor" placeholder="写下自己的理解，或导入已有的 Markdown 笔记…" value={extra}
      onChange={event => { setNotice(""); saveExtra(event.target.value); }}/>
    <div className="journal-meta">关联概念 · {courseLinks(lesson.id).join("、")}</div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error} <button type="button" className="text-button" onClick={() => saveExtra(extra)}>重试保存</button></p>}
    {heard.length > 0 && <section className="journal-listening" aria-labelledby="listening-title">
      <div className="journal-bar">
        <h3 id="listening-title">AI 学生听课笔记</h3>
        <button type="button" className="secondary-button" onClick={() => download(true)}>导出听课笔记</button>
      </div>
      <details>
        <summary>查看听课记录</summary>
        <ul>{heard.map(entry => <li key={entry.id} className="journal-step">
          <div className="journal-bar"><strong>第 {entry.number} 步 · 版本 {entry.revision} · {entry.status}</strong>
            <Link href={entry.source} className="text-button">查看原对话与推导</Link></div>
          {entry.quote && <p className="journal-dialogue">原讲解　{entry.quote}</p>}
          <p>{entry.message.text}</p>
          {entry.message.assessment?.misconception && !!session.finishedAt && <p>纠错练习澄清　{entry.message.assessment.misconception}</p>}
        </li>)}</ul>
      </details>
    </section>}
  </article>;
}

function Notes() {
  const { account } = useAccount();
  return <NoteWorkspace key={account?.id ?? "guest"} />;
}

function NoteWorkspace() {
  const params = useSearchParams();
  const { data, ready } = useStudy();
  const materials = usePublishedMaterials();
  const { findings } = useMaterialDiagnosticView();
  const current = lessons.find(item => item.id === (params.get("lesson") ?? data.lastLesson)) ?? lessons[2];
  const active = new Set<string>();
  const imported = materials.flatMap(material => material.points.flatMap(point => {
    const key = materialPointKey(material, point);
    active.add(key);
    const session = data.materialPractice?.[key]?.session;
    return session?.steps.some(stepHasContent) ? [{ key, material, point, session }] : [];
  }));
  const archives = Object.entries(data.materialPractice ?? {}).flatMap(([key, record]) => {
    const note = !active.has(key) && archivedMaterialNote(key, record, materials);
    return note ? [note] : [];
  });
  return <main id="main-content" className="journal-page">
    <div className="journal-heading"><BookOpenText aria-hidden="true"/><h1>学习笔记</h1></div>
    <div className="journal-tabs" role="group" aria-label="选择笔记小节">
      {lessons.map(lesson => <button key={lesson.id} type="button" aria-pressed={lesson.id === current.id}
        onClick={() => replaceModuleQuery({ lesson: lesson.id }, "")}>{lesson.number} {lesson.title}</button>)}
    </div>
    {ready && <NotebookSync lesson={current} session={data.sessions[current.id] ?? emptySession} materialNotes={imported}/>}
    {ready && <LessonNotes key={current.id} lesson={current} session={data.sessions[current.id] ?? emptySession}/>}
    {ready && (imported.length > 0 || archives.length > 0) && <section className="journal-material-notes" id="material-notes"
      aria-labelledby="imported-note-title">
      <h2 id="imported-note-title">导入讲义的学习笔记</h2>
      {imported.length > 0 && <div className="journal-list">{imported.map(({ key, material, point, session }) => {
        const note: MaterialNote = { key, materialId: material.id, pointId: point.id, snapshot: snapshotMaterialNote(material, point), session };
        const gaps = findings.filter(item => item.target.edition === key)
          .map(item => ({ question: item.finding.question, reportName: item.reportName, href: item.href }));
        return <MaterialNoteCard key={key} note={note} gaps={gaps} />;
      })}</div>}
      {archives.length > 0 && <details>
        <summary>历史讲义笔记 · {archives.length} 份</summary>
        <div className="journal-list">{archives.map(note => <MaterialNoteCard key={note.key} note={note} />)}</div>
      </details>}
    </section>}
  </main>;
}

export default function NotesPage() {
  return <Suspense fallback={<main id="main-content" className="journal-page"><h1>学习笔记</h1></main>}><Notes /></Suspense>;
}
