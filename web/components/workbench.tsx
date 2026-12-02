"use client";

import { BookOpen, Check, FileText, List, MessageCircle, Network, PenLine, Plus, Presentation, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { boardSelectionMessages, boardSourceRegion, createBoardSelection, type BoardBounds, type BoardSelection } from "@/lib/board-selection";
import { finishLessonReview } from "@/lib/review-store";
import { demoFormula, demoQuestion } from "@/lib/demo";
import { concepts, getConcept } from "@/lib/knowledge";
import { useKnowledgeView } from "@/lib/knowledge-view";
import { featuredLesson, lessonPath, lessons, type Lesson } from "@/lib/lessons";
import { replaceModuleQuery } from "@/lib/module-location";
import { stepQuestion } from "@/lib/notebook";
import { acknowledgeStudentReply, askAboutMark, chatDraftKey, changeStepMarkdown, emptySession, findBoardSource, newStep, retryTurn, submitTurn, syncNotesSteps, updateChatDraft, updateSession, updateStudy, type Message, type Step } from "@/lib/study";
import { getHistoricalTopic, type StudentRole } from "@/lib/tutor";
import { workspaceScopeChanged } from "@/lib/workspace-storage";
import { runAgent } from "@/lib/agent-client";
import { LessonGraph } from "./knowledge-map";
import { emptyNotes, stepMarkdown, type NoteMark } from "@/lib/derivation-notes";
import { DerivationNotes } from "./derivation-notes";
import { MarkdownView } from "./markdown";
import { MathPreview, renderFormula } from "./math";
import { Hero } from "./shell";
import { restoreChatFocus, StudentChat } from "./student-chat";
import { BoardSelectionPreview, Whiteboard } from "./whiteboard";

function ChapterLinks({ lesson }: { lesson: Lesson }) {
  return (
    <nav aria-label="讲义目录">
      {lessons.map((item) => (
        <Link className="chapter-link" key={item.id} href={lessonPath(item.id)} aria-current={item.id === lesson.id ? "page" : undefined}>
          <FileText size={16} aria-hidden="true" /><span><span className="chapter-number">{item.number}</span> {item.title}</span>
        </Link>
      ))}
    </nav>
  );
}

function focusWorksheetItem(id: string) {
  requestAnimationFrame(() => {
    const item = document.getElementById(id);
    item?.focus({ preventScroll: true });
    item?.scrollIntoView({ block: "nearest" });
  });
}

export function Workbench({ lesson, nodeId, returnMap, historyTopic, linkedTurn }: {
  lesson: Lesson; nodeId?: string; returnMap?: string; historyTopic?: string; linkedTurn?: string;
}) {
  const knowledge = useKnowledgeView();
  const { data, ready, status } = knowledge;
  const params = useSearchParams();
  const selectedNode = params.get("node") ?? nodeId;
  const session = data.sessions[lesson.id] ?? emptySession;
  const active = session.steps.find((step) => step.id === session.activeStep) ?? session.steps[0];
  const featured = lesson.id === featuredLesson.id;
  const historical = getHistoricalTopic(historyTopic);
  const [historyRole, setHistoryRole] = useState<StudentRole>("historian");
  const role = historical ? historyRole : session.studentRole ?? "strict";
  const tutor = { role, mode: data.tutorMode ?? "local", provider: data.tutorProvider, historyTopic: historical ? historyTopic : undefined } as const;
  const lessonView = params.get("panel") === "chapters" ? "chapters" : "graph";
  const mode = params.get("paper") === "board" ? "board" : "derivation";
  const [chat, setChat] = useState<{ stepId?: string; anchor?: string; sketch?: BoardSelection } | null>(null);
  const [boardSelection, setBoardSelection] = useState<BoardSelection | null>(null);
  const [boardSource, setBoardSource] = useState<{ snapshot: BoardSelection; region: BoardBounds; stepId: string } | null>(null);
  const [boardSourceNotice, setBoardSourceNotice] = useState("");
  const [boardScope, setBoardScope] = useState(0);
  const [stepSnapshot, setStepSnapshot] = useState<Message | null>(null);
  const [reviewError, setReviewError] = useState(false);
  const [validation, setValidation] = useState<{ stepId: string; text: string } | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const openedLink = useRef<string | undefined>(undefined);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const latest = session.messages.findLast((message) => message.role === "student");
  const target = chat && (session.messages.find((message) => message.id === chat.anchor)?.step ??
    session.steps.find((step) => step.id === chat.stepId));

  function setLessonView(view: "graph" | "chapters") {
    replaceModuleQuery({ panel: view === "chapters" ? view : "" });
  }

  function setMode(view: "derivation" | "board") {
    replaceModuleQuery({ paper: view === "board" ? view : "" }, view === "board" ? "" : undefined);
  }

  function selectNode(id: string) {
    replaceModuleQuery({ node: id }, "");
  }

  useEffect(() => {
    if (ready) updateStudy((study) => study.lastLesson === lesson.id ? study : { ...study, lastLesson: lesson.id });
  }, [lesson.id, ready]);

  useEffect(() => {
    function changeScope() {
      setBoardScope(scope => scope + 1);
      setBoardSelection(null);
      setBoardSource(null);
      setBoardSourceNotice("");
      setChat(null);
      setStepSnapshot(null);
      openedLink.current = undefined;
    }
    window.addEventListener(workspaceScopeChanged, changeScope);
    return () => window.removeEventListener(workspaceScopeChanged, changeScope);
  }, []);

  const markSeen = useCallback((id: string) => {
    updateSession(lesson.id, value => acknowledgeStudentReply(value, id));
  }, [lesson.id]);

  function focusStep(id: string, edit = false) {
    focusWorksheetItem((edit ? "step-text-" : "step-") + id);
  }

  useEffect(() => {
    if (!ready) return;
    function locate() {
      const stepId = window.location.hash.match(/^#step-([a-zA-Z0-9_-]+)$/)?.[1];
      if (stepId) {
        replaceModuleQuery({ paper: "" });
        updateSession(lesson.id, value => value.steps.some(step => step.id === stepId) && value.activeStep !== stepId
          ? { ...value, activeStep: stepId } : value);
        focusStep(stepId);
      }
    }
    locate();
    window.addEventListener("hashchange", locate);
    return () => window.removeEventListener("hashchange", locate);
  }, [lesson.id, nodeId, ready]);

  useEffect(() => {
    if (!linkedTurn) {
      openedLink.current = undefined;
      return;
    }
    const message = session.messages.find(item => item.id === linkedTurn && item.role === "student");
    if (!message || openedLink.current === linkedTurn) return;
    const frame = requestAnimationFrame(() => {
      openedLink.current = linkedTurn;
      trigger.current = launcher.current;
      setChat({ stepId: message.step.id, anchor: message.id });
    });
    return () => cancelAnimationFrame(frame);
  }, [linkedTurn, session.messages]);

  function jumpFromGraph(stepId: string, showQuestion: boolean, button: HTMLElement) {
    const step = session.steps.find(item => item.id === stepId);
    if (!step) return;
    const question = showQuestion ? stepQuestion(session, step) : undefined;
    const fromDrawer = drawer.current?.open;
    if (fromDrawer) drawer.current?.close();
    selectStep(step);
    setMode("derivation");
    if (showQuestion && question) openChat(fromDrawer ? launcher.current ?? button : button, step, question.id);
    else focusStep(stepId);
  }

  function sectionTabs() {
    return <div className="mode-tabs graph-tabs" role="group" aria-label="本节侧栏">
      <button type="button" aria-pressed={lessonView === "graph"} onClick={() => setLessonView("graph")}><Network size={15} aria-hidden="true" />本节图谱</button>
      <button type="button" aria-pressed={lessonView === "chapters"} onClick={() => setLessonView("chapters")}><List size={15} aria-hidden="true" />讲义目录</button>
    </div>;
  }

  function selectStep(step: Step) {
    setStepSnapshot(null);
    setValidation(null);
    updateSession(lesson.id, (value) => value.activeStep === step.id ? value : { ...value, activeStep: step.id });
  }

  function addStep() {
    const step = newStep();
    setMode("derivation");
    updateSession(lesson.id, (value) => ({ ...value, steps: [...value.steps, step], activeStep: step.id }));
    focusStep(step.id, true);
  }

  function openChat(button: HTMLElement, step?: Step, anchor?: string, sketch?: BoardSelection) {
    trigger.current = button;
    setChat({ stepId: step?.id, anchor, sketch });
  }

  function closeChat(restoreFocus = true) {
    setChat(null);
    if (restoreFocus) requestAnimationFrame(() => restoreChatFocus(trigger.current, launcher.current));
  }

  function jumpToSource(message: Message) {
    closeChat(false);
    setMode("derivation");
    const current = session.steps.find(step => step.id === message.step.id);
    if (current) selectStep(current);
    if (current?.revision === message.step.revision) {
      focusStep(message.step.id);
      return;
    }
    setStepSnapshot(message);
    focusWorksheetItem("lesson-step-snapshot");
  }

  function jumpToBoard(message: Message) {
    const snapshot = findBoardSource(message, session.messages);
    if (!snapshot) return;
    const region = boardSourceRegion(snapshot, message.assessment?.boardObservation?.region);
    setBoardSource({ snapshot, region, stepId: message.step.id });
    setBoardSourceNotice("");
    closeChat(false);
    setMode("board");
    focusWorksheetItem("lesson-whiteboard");
  }

  function followUpOnBoard(button: HTMLElement) {
    if (!boardSource || session.pending) return;
    const next = createBoardSelection(session.board, boardSource.snapshot.bounds);
    if (!next.selection) {
      setBoardSourceNotice(boardSelectionMessages[next.reason]);
      return;
    }
    setBoardSourceNotice("");
    const step = session.steps.find(item => item.id === boardSource.stepId) ?? active;
    openChat(button, step, undefined, next.selection);
  }

  function writeFromChat() {
    closeChat(false);
    setMode("derivation");
    if (active) focusStep(active.id, true);
    else addStep();
  }

  function presentStep(step: Step, button: HTMLElement) {
    if (!step.text.trim() && !step.formula.trim()) {
      setValidation({ stepId: step.id, text: "先写一句解释或输入一个公式。" });
      focusStep(step.id, true);
      return;
    }
    if (step.formula.trim() && renderFormula(step.formula) === null) {
      setValidation({ stepId: step.id, text: "请修正公式格式，再讲给 AI 听。" });
      requestAnimationFrame(() => document.getElementById("step-text-" + step.id)?.focus());
      return;
    }
    selectStep(step);
    submitTurn(lesson.id, step, step.text.trim() || "我写下了这一步。", tutor);
    openChat(button, step);
  }

  function askMark(mark: NoteMark, button: HTMLElement) {
    if (session.pending) return;
    const step = askAboutMark(lesson.id, mark, tutor);
    openChat(button, step);
  }

  function sendChat(value: string) {
    if (!chat || session.pending) return;
    if (target && !session.steps.some((step) => step.id === target.id && step.revision === target.revision)) return;
    const step = target ?? { ...newStep(), text: value };
    if (!submitTurn(lesson.id, step, value, tutor, { sketch: chat.sketch, draftKey: chatDraftKey(target || null), addStep: !target })) return;
    if (!target || chat.sketch) setChat({ stepId: step.id });
  }

  async function finishLesson() {
    try {
      syncNotesSteps(lesson.id);
      await finishLessonReview(lesson.id);
      setReviewError(false);
    } catch {
      setReviewError(true);
    }
  }

  const required = featured ? concepts.filter(node => node.lessonId === lesson.id && node.point) : [];
  const checked = required.filter(node => ["verified", "due"].includes(status(node))).length;
  const theoremStatus = featured ? status(getConcept(lesson.id)!) : "untested";
  const clarifications = session.finishedAt ? [...new Set(session.messages.flatMap(message =>
    message.assessment?.misconception ? [message.assessment.misconception] : []))] : [];

  return (
    <>
      <main id="main-content">
        <Hero trail="大学物理 / 功与能" title={lesson.title} />
        <div className="learning-layout">
          <aside className="chapter-sidebar">
            {sectionTabs()}
            {lessonView === "graph" ? <LessonGraph key={nodeId} nodeId={selectedNode} returnMap={returnMap} lesson={lesson} knowledge={knowledge} onJump={jumpFromGraph} onSelectNode={selectNode} /> : <ChapterLinks lesson={lesson} />}
          </aside>
          <div className="work-area">
            <div className="mobile-chapter">
              <button className="secondary-button" type="button" aria-haspopup="dialog" onClick={() => { drawer.current?.showModal(); setDrawerOpen(true); }}>
                <Network size={17} aria-hidden="true" />本节图谱 / 目录
              </button>
              <span>{lesson.number} {lesson.title}</span>
            </div>
            <section className="worksheet" aria-labelledby="worksheet-title">
              <header className="worksheet-bar">
                <h2 id="worksheet-title"><PenLine size={20} aria-hidden="true" />我的推导</h2>
                <div className="mode-tabs" role="group" aria-label="学习区视图">
                  <button type="button" aria-pressed={mode === "derivation"} onClick={() => setMode("derivation")}><PenLine size={15} aria-hidden="true" />推导</button>
                  <button type="button" aria-pressed={mode === "board"} onClick={() => setMode("board")}><Presentation size={16} aria-hidden="true" />白板</button>
                </div>
              </header>
              <div hidden={mode !== "derivation"} className="worksheet-content">
                <div className="lesson-task">
                  <p className="task-label">{lesson.number} · 本节讲解</p>
                  <h3>{lesson.prompt}</h3>
                  <p>{featured ? "设质量恒定的物体沿直线运动。把每一步的理由讲给 AI 学生听。" : lesson.summary}</p>
                  {historical && <div className="historical-scenario">
                    <strong>为什么发明{historical.title}？</strong>
                    <p>历史学者的设问　{historical.setting}</p>
                  </div>}
                  <details className="example">
                    <summary><BookOpen size={16} aria-hidden="true" />{featured ? "看一段示例" : "查看本节公式"}</summary>
                    <div className="example-body">
                      {featured && <span className="example-label">示例</span>}
                      <MathPreview source={featured ? demoFormula : lesson.formula} />
                      {featured && <p><strong>AI 学生</strong> {demoQuestion}</p>}
                    </div>
                  </details>
                </div>
                <DerivationNotes lessonId={lesson.id} notes={session.notes ?? emptyNotes} tutor={tutor} busy={!!session.pending}
                  placeholder={featured ? "把你对「动能定理」的全部理解写在这里：它是什么、怎么推出来、每一步为什么成立。例如：质量恒定时 $F=ma$，所以……"
                    : "把你对「" + lesson.title + "」的全部理解写在这里：它是什么、怎么得到、每一步为什么成立。"}
                  onAsk={askMark} />
                {!session.steps.length && (session.notes?.text.trim() ?? "") !== "" && <div className="lesson-finish">
                  <button type="button" className="secondary-button" disabled={!!session.pending} onClick={() => void finishLesson()}>结束本次讲解</button>
                </div>}
                {stepSnapshot && <aside className="step-snapshot" id="lesson-step-snapshot" tabIndex={-1} aria-labelledby="lesson-step-snapshot-title">
                  <div className="step-snapshot-header">
                    <h3 id="lesson-step-snapshot-title">第 {stepSnapshot.index + 1} 步 · 第 {stepSnapshot.step.revision} 版推导</h3>
                    <button type="button" className="icon-button" aria-label="关闭历史推导" onClick={() => {
                      const step = session.steps.find(item => item.id === stepSnapshot.step.id);
                      setStepSnapshot(null);
                      if (step) focusStep(step.id);
                      else launcher.current?.focus({ preventScroll: true });
                    }}><X size={16} aria-hidden="true" /></button>
                  </div>
                  {stepSnapshot.step.text && <p>{stepSnapshot.step.text}</p>}
                  {stepSnapshot.step.formula && <MathPreview source={stepSnapshot.step.formula} />}
                </aside>}
                {session.steps.length > 0 && (
                  <div className="steps">
                    {featured && <div className="verification" aria-label="本节考察点">
                      <span>本节已讲清 {checked}/{required.length}</span>
                      {theoremStatus === "verified" && <span className="outcome-passed"><Check size={15} aria-hidden="true" />已验证</span>}
                      {theoremStatus === "due" && <span className="outcome-pending">待复习</span>}
                      {theoremStatus === "gap" && <span className="outcome-pending">有待补充</span>}
                    </div>}
                    {session.steps.map((step, index) => {
                      const selected = step.id === active?.id;
                      const question = step.outcome === "needs-explanation" ? stepQuestion(session, step) : undefined;
                      return (
                        <article className={"step-card" + (selected ? " is-current" : "")} key={step.id} id={"step-" + step.id} tabIndex={-1}>
                          <div className="step-heading">
                            <button type="button" className="step-select" aria-pressed={selected} onClick={() => selectStep(step)}>第 {index + 1} 步</button>
                            {step.outcome === "needs-explanation" && question
                              ? <button type="button" className="step-flag" onClick={(event) => { selectStep(step); openChat(event.currentTarget, step, question.id); }}>
                                  <MessageCircle size={14} aria-hidden="true" />待补充
                                </button>
                              : step.outcome === "explained"
                                ? <span className="outcome-passed"><Check size={15} aria-hidden="true" />已讲清</span>
                                : (step.text || step.formula) && <span className="outcome-pending">待验证</span>}
                          </div>
                          <label htmlFor={"step-text-" + step.id}>推导说明（Markdown，公式用 $ 包裹）</label>
                          <textarea id={"step-text-" + step.id} rows={3} value={stepMarkdown(step)} spellCheck={false}
                            placeholder={index === 0 ? String.raw`写下你的第一步，例如：由 $dW = F\,dx$，再代入 $F=ma$。` : "写下这一步和它的理由…"}
                            onFocus={() => selectStep(step)} onChange={(event) => changeStepMarkdown(lesson.id, step.id, event.target.value)} />
                          <MarkdownView source={stepMarkdown(step)} />
                          {validation?.stepId === step.id && <p role="alert" className="validation">{validation.text}</p>}
                          <div className="step-actions">
                            <button type="button" className={selected ? "primary-button" : "secondary-button"} disabled={!!session.pending}
                              onClick={(event) => presentStep(step, event.currentTarget)}><MessageCircle size={16} aria-hidden="true" />讲给 AI 听</button>
                          </div>
                        </article>
                      );
                    })}
                    <div className="lesson-finish">
                      <button type="button" className="secondary-button add-step" onClick={addStep}><Plus size={17} aria-hidden="true" />添加一步</button>
                      {session.steps.some(step => step.text.trim() || step.formula.trim()) && <button type="button" className="secondary-button" disabled={!!session.pending}
                        onClick={() => void finishLesson()}>结束本次讲解</button>}
                    </div>
                    {reviewError && <p className="validation" role="alert">复习卡保存失败。 <button className="text-button" type="button" onClick={() => void finishLesson()}>重试保存</button></p>}
                    {session.finishedAt && <p className="lesson-saved" role="status">讲解已整理。 <Link className="text-button" href={"/notes?lesson=" + lesson.id}>查看学习笔记</Link> <Link className="text-button" href="/review">查看复习</Link></p>}
                    {clarifications.length > 0 && <section className="historical-scenario" aria-label="纠错练习澄清">
                      <strong>课后澄清</strong>
                      <ul>{clarifications.map(text => <li key={text}>{text}</li>)}</ul>
                    </section>}
                  </div>
                )}
              </div>
              <div className="worksheet-content board-content" hidden={mode !== "board"}>
                <Whiteboard key={lesson.id + ":" + boardScope} board={session.board} onSelection={setBoardSelection} highlight={boardSource?.region}
                  onChange={(board) => updateSession(lesson.id, (value) => ({ ...value, board }))}
                  attachment={boardSelection && <button className="primary-button" type="button" disabled={!!session.pending}
                    onClick={(event) => openChat(event.currentTarget, active, undefined, boardSelection)}>
                    <MessageCircle size={16} aria-hidden="true" />带选区问 AI
                  </button>} />
                {boardSource && <div className="mt-3 flex flex-wrap items-start gap-3 text-sm">
                  <BoardSelectionPreview snapshot={boardSource.snapshot} highlight={boardSource.region} />
                  <div><strong>当时的白板选区</strong>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <button type="button" className="secondary-button" disabled={!!session.pending}
                        onClick={event => followUpOnBoard(event.currentTarget)}>重查原选区</button>
                      <button type="button" className="text-button" onClick={() => {
                        setBoardSource(null);
                        setBoardSourceNotice("");
                        document.getElementById("lesson-whiteboard")?.focus({ preventScroll: true });
                      }}>清除定位</button>
                    </div>
                    {boardSourceNotice && <p className="mt-1" role="status">{boardSourceNotice}</p>}
                  </div>
                </div>}
              </div>
            </section>
          </div>
        </div>
      </main>
      <dialog className="directory-drawer" ref={drawer} onClose={() => setDrawerOpen(false)} aria-labelledby="directory-title"
        onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
        <header><h2 id="directory-title">本节导航</h2><button type="button" className="icon-button" aria-label="收起本节导航" onClick={() => drawer.current?.close()}><X size={20} aria-hidden="true" /></button></header>
        {sectionTabs()}
        <div onClick={(event) => { if ((event.target as HTMLElement).closest("a")) drawer.current?.close(); }}>
          {drawerOpen && lessonView === "graph" ? <LessonGraph key={nodeId} nodeId={selectedNode} returnMap={returnMap} lesson={lesson} knowledge={knowledge} onJump={jumpFromGraph} onSelectNode={selectNode} /> : lessonView === "chapters" && <ChapterLinks lesson={lesson} />}
        </div>
      </dialog>
      <StudentChat session={session} opened={chat !== null} target={target || null} anchor={chat?.anchor ?? null} launcherRef={launcher}
        sketch={chat?.sketch} onRemoveSketch={() => setChat(current => current && { ...current, sketch: undefined })} onJumpBoard={jumpToBoard}
        role={role} mode={tutor.mode} onRetry={local => retryTurn(lesson.id, local)}
        onRole={next => {
          if (historical) setHistoryRole(next);
          else updateSession(lesson.id, saved => ({ ...saved, studentRole: next }));
        }}
        onOpen={(button) => {
          if (active && session.drafts[chatDraftKey(active)]?.trim()) {
            openChat(button, active);
            return;
          }
          if (!session.pending && session.drafts[chatDraftKey(null)]?.trim()) {
            openChat(button);
            return;
          }
          const source = session.pending?.step ?? latest?.step;
          const matching = source && session.steps.find((step) => step.id === source.id && step.revision === source.revision);
          openChat(button, matching ?? active);
        }}
        onClose={() => closeChat()} onJump={jumpToSource} onWrite={writeFromChat}
        onDraft={(value, onlyIfEmpty) => {
          updateSession(lesson.id, saved => updateChatDraft(saved, target || null, value, onlyIfEmpty));
        }}
        onSend={sendChat} onSeen={markSeen}
        onAgent={(instruction, local) => runAgent(lesson.id, instruction, tutor, id => { const node = getConcept(id); return node ? status(node) : "untested"; }, local)} />
    </>
  );
}
