"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCheck, FilePenLine, LoaderCircle, PencilLine, Plus } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { StudyAttachmentList, useStudyAttachments } from "@/components/why/study-attachments";
import { attachmentAccept, studyEvidence } from "@/lib/whyboard/attachments";
import { readAtlasPlacement } from "@/lib/knowledge-atlas/placement";
import { getTopic } from "@/lib/knowledge-atlas/topics";
import type { HintAction, LearningInput } from "@/lib/learning-agent/state";
import { memoryContext, prerequisiteContext, recordLearning, recordPrerequisiteMistakes } from "@/lib/learning-agent/memory";
import type { Plan, Step } from "@/lib/whyboard/types";
import { DeskChat, QuestionLauncher } from "./chat";
import { DerivationPath } from "./path";
import { ActiveStep, CompletedStep, LockedStep, type StepNotice } from "./step";
import { acceptedCheck, answerText, deskKey, emptyDesk, isCheckReply, requestDesk, restoreDesk } from "./state";
import type { Attachment, DeskMessage, DeskMode, DeskState } from "./state";
import "./workspace.css";

type WorkspaceProps = { plan: Plan; sessionId: string; onExit: () => void };
const subscribe = () => () => {};
const onClient = () => true;
const onServer = () => false;

function initialDesk(plan: Plan, sessionId: string) {
  try { return restoreDesk(plan, window.localStorage.getItem(deskKey(sessionId))); }
  catch { return emptyDesk(plan); }
}
function errorText(error: unknown) {
  if (error instanceof TypeError) return "连接失败，请检查网络后再试。";
  return error instanceof Error ? error.message : "请求未完成，请再试一次。";
}

function ImportButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return <button type="button" className="wd-import" disabled={disabled} aria-label={label} title={label} onClick={onClick}>
    <Plus size={19} aria-hidden="true"/>
  </button>;
}

function DeskSession({ plan: initialPlan, sessionId, onExit }: WorkspaceProps) {
  const [state, setState] = useState<DeskState>(() => initialDesk(initialPlan, sessionId));
  const files = useStudyAttachments(state.files);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<string | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [answer, setAnswer] = useState(false);
  const [chat, setChat] = useState(false);
  const [checkBusy, setCheckBusy] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [notice, setNotice] = useState<StepNotice | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [askError, setAskError] = useState("");
  const checkRequest = useRef<AbortController | null>(null);
  const askRequest = useRef<AbortController | null>(null);
  const chatTrigger = useRef<HTMLElement | null>(null);
  const { plan, proofs } = state;
  const total = plan.steps.length;
  const completed = plan.steps.filter(item => proofs[item.id]).length;
  const current = plan.steps.findIndex(item => !proofs[item.id]);
  const step = plan.steps[current];
  const currentFiles = files.readyItems.filter(item => item.scope === step?.id).map(({name, text}) => ({name, text}));
  const waitingForFiles = files.items.some(item => item.scope === step?.id && item.status !== "ready");
  const draft = step ? (state.drafts[step.id] ?? "").trim() : "";
  const evidence = studyEvidence(draft, currentFiles);
  const headerTarget = step ?? plan.steps.at(-1);
  const title = initialPlan.title;
  const learning = useMemo(() => {
    const rootId = initialPlan.id.split(":")[0];
    const atlas = readAtlasPlacement(initialPlan.atlas);
    const topic = getTopic(rootId) ?? getTopic(initialPlan.title);
    const topicId = atlas?.topicId ?? topic?.id ?? (initialPlan.source === "model" ? initialPlan.title.normalize("NFKC").trim() : rootId);
    return { topicId, title: atlas?.title ?? initialPlan.title, sessionId, source: initialPlan.source, mode: "derivation" as const,
      studyFocus: atlas?.studyFocus, question: initialPlan.question, subject: initialPlan.subject, parentIds: atlas?.parentIds ?? topic?.parentIds };
  }, [initialPlan, sessionId]);
  const { topicId } = learning;

  const trackHint = useCallback((target: Step, number: number, hintAction: HintAction) => {
    const action = {method:"打开了方法提示",path:"在提示模式中看到了子结论",peek:"长按查看了子结论"}[hintAction];
    const id = hintAction === "path" ? `hint:${sessionId}:${target.id}:path` : undefined;
    recordLearning({...learning, id, kind:"hint", hintAction,
      stepId:target.id,stepTitle:target.title,stepNumber:number,detail:action,
      reviewPrompt:`独立给出「${target.title}」这一步的结论和使用条件。`,reviewAnswer:target.result});
  },[learning,sessionId]);
  useEffect(() => {
    if (step && state.mode === "hint" && !chat && !answer) trackHint(step,current+1,"path");
  },[step,current,state.mode,chat,answer,trackHint]);

  useEffect(() => {
    let failed = false;
    try { localStorage.setItem(deskKey(sessionId), JSON.stringify({ ...state, files: files.readyItems })); } catch { failed = true; }
    const frame = requestAnimationFrame(() => setStorageFailed(failed));
    return () => cancelAnimationFrame(frame);
  }, [state, sessionId, files.readyItems]);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("whyboard-progress", { detail: { sessionId, completed, total } }));
  }, [sessionId, completed, total]);
  useEffect(() => () => { checkRequest.current?.abort(); askRequest.current?.abort(); }, []);

  function pickFiles(stepId: string) {
    fileTarget.current = stepId;
    fileInput.current?.click();
  }

  function fileList(id: string) {
    return <StudyAttachmentList items={files.items.filter(item => item.scope === id)}
      error={files.errorScope === id ? files.error : ""} disabled={checkBusy} onRemove={files.remove}/>;
  }

  async function check() {
    if (!step || checkRequest.current || waitingForFiles) return;
    if (!evidence) { setNotice({ text: "先写下推导或导入手写稿，再检查这一步。" }); document.getElementById("wd-draft")?.focus(); return; }
    const shouldFocus = Boolean(document.activeElement?.closest(".wd-active-step"));
    const controller = new AbortController();
    checkRequest.current = controller;
    setCheckBusy(true);
    setNotice(null);
    try {
      const result = await requestDesk({action:"check",source:plan.source,planId:plan.id,stepId:step.id,text:draft,memory:memoryContext(topicId,title),
        ...(plan.source==="model" && {prerequisites:prerequisiteContext(topicId)}),
        ...(currentFiles.length > 0 && {materials:currentFiles})},controller.signal);
      if (controller.signal.aborted) return;
      if (!isCheckReply(result)) throw new Error("未收到完整的步骤判断，推导已保留，请再试一次。");
      if (result.verdict === "retry") {
        setNotice({ text: result.message || "这一步还需要核对。" });
        const attemptId=crypto.randomUUID();
        const location={stepId:step.id,stepTitle:step.title,stepNumber:current+1};
        recordLearning({ ...learning, ...location, id:attemptId, kind: "mistake",
          detail: `${step.title}。${result.message}`, evidence,
          reviewPrompt: `给出「${step.title}」的结论，说明本步使用的条件。`, reviewAnswer: step.result });
        recordPrerequisiteMistakes(result.prerequisiteMistakes,evidence,{...learning,...location,attemptId});
        return;
      }
      const next = acceptedCheck(state, step.id, evidence, result);
      const reached = next.plan.steps.findLast(item => result.completedStepIds.includes(item.id)) ?? step;
      recordLearning({...learning,id:`desk-step:${sessionId}:${step.id}`,kind:"step-pass",stepId:step.id,stepTitle:step.title,
        stepNumber:current+1,detail:result.message || `完成了「${step.title}」。`,evidence,
        reviewPrompt:`请给出「${step.title}」这一步的关键依据与结论。`,reviewAnswer:reached.result});
      if (!next.plan.steps.some(item => item.id === step.id)) files.move(step.id, reached.id);
      setState(latest => ({ ...latest, plan: next.plan, proofs: next.proofs, branches: next.branches }));
      setAnnouncement(({next:"已完成这一步。", skip:"已提前推出后续结论。", branch:"已记录你的分支路径。", rejoin:"推导路径已汇合。"})[result.verdict]);
      if (result.nextStepId === null) {
        recordLearning({ ...learning, kind: "learned", id: `desk-complete:${sessionId}`, detail: `完成了「${title}」的推导。`, evidence,
          reviewPrompt: `说明「${title}」最终结论的含义和适用条件。`, reviewAnswer: next.plan.steps.at(-1)?.result ?? next.plan.answer });
      }
      if (shouldFocus) requestAnimationFrame(() => {
        if (document.activeElement?.closest(".wd-chat")) return;
        const target = document.getElementById("wd-draft") ?? document.getElementById("wd-done-action");
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      });
    } catch (error) { if (!controller.signal.aborted) setNotice({ text: errorText(error), error: true }); }
    finally {
      if (checkRequest.current === controller) checkRequest.current = null;
      if (!controller.signal.aborted) setCheckBusy(false);
    }
  }

  async function ask() {
    if (askRequest.current || !state.question.trim()) return;
    const question = state.question.trim();
    const attached = state.attachment;
    const stepIndex = attached ? plan.steps.findIndex(item=>item.id===attached.stepId) : current;
    const target = plan.steps[stepIndex];
    const historySummary = memoryContext(topicId,title);
    const event: LearningInput = {...learning,id:`desk-ask:${crypto.randomUUID()}`,kind:"question",
      stepId:target?.id ?? attached?.stepId,stepTitle:target?.title ?? attached?.title,
      stepNumber:stepIndex>=0 ? stepIndex+1 : undefined,detail:question,evidence:attached?.text,reviewPrompt:question};
    recordLearning(event);
    const controller = new AbortController();
    askRequest.current = controller;
    setAskBusy(true);
    setAskError("");
    try {
      const payload = await requestDesk({ action: "ask", source: plan.source, planId: plan.id, stepId: attached?.stepId ?? step?.id, question,
        ...(attached && { draft: attached.text.slice(0, 2000).trimEnd() }), memory: historySummary,
        history: state.messages.slice(-8).map(msg => ({ role: msg.role, content: (msg.attachment ? `${msg.content}\n\n引用的推导：\n${msg.attachment.text}` : msg.content).slice(0, 2000) })),
      }, controller.signal);
      if (controller.signal.aborted) return;
      const reply = answerText(payload);
      const turn: DeskMessage[] = [{ role: "user", content: question, ...(attached && { attachment: attached }) }, { role: "assistant", content: reply }];
      setState(latest => ({ ...latest, question: "", attachment: latest.attachment === attached ? null : latest.attachment, messages: [...latest.messages, ...turn] }));
      recordLearning({...event,evidence:attached?.text ?? reply,reviewAnswer:reply});
    } catch (error) { if (!controller.signal.aborted) setAskError(errorText(error)); }
    finally {
      if (askRequest.current === controller) askRequest.current = null;
      if (!controller.signal.aborted) setAskBusy(false);
    }
  }

  function openChat() {
    chatTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setChat(true);
  }
  const closeChat = useCallback((returnFocus: boolean) => {
    setChat(false);
    if (returnFocus) requestAnimationFrame(() => (chatTrigger.current?.isConnected ? chatTrigger.current : document.getElementById("wd-chat-launch"))?.focus());
  }, []);
  function attach(value: Attachment) {
    setState(latest => ({ ...latest, attachment: value }));
    setAskError("");
    openChat();
    requestAnimationFrame(() => document.getElementById("wd-question")?.focus({ preventScroll: true }));
  }
  function changeMode(mode: DeskMode) {
    if (mode === "hint" && step) trackHint(step,current+1,"path");
    setState(latest => ({...latest,mode}));
  }
  function toggleAnswer() {
    if (!answer) recordLearning({...learning,id:`desk-solution:${sessionId}:${step?.id ?? "complete"}`,kind:"solution",
      stepId:step?.id,stepTitle:step?.title,stepNumber:step ? current+1 : undefined,detail:"打开了完整推导答案。",
      ...(step && {reviewPrompt:`独立解释「${step.title}」这一步。`,reviewAnswer:step.result})});
    setAnswer(!answer);
    setAnnouncement(answer ? "已返回逐步推导，草稿和进度已保留。" : "完整推导路径和答案已展开。");
    requestAnimationFrame(() => document.getElementById("wd-sheet-title")?.focus());
  }

  return <div className="wb-desk" data-chat={chat} data-reading={answer}>
    <div className="wd-wrap"><header className="wd-heading">
      <div className="wd-heading-nav"><button type="button" className="wd-back" onClick={onExit}><ArrowLeft size={16}/>返回学习</button>
        <span className="wd-record"><span>{plan.source === "model" ? "联网模型" : "本地例题"}</span><span className="wd-record-divider" aria-hidden="true"/>{storageFailed ? "本机存储不可用" : <><CheckCheck size={15}/>已在本机保存</>}</span></div>
      <div className="wd-title-row"><h1>{plan.title || "公式推导"}</h1>{total > 0 && <div className="wd-progress" role="group" aria-label={`已完成 ${completed} 步，共 ${total} 步`}>
        <span><strong>{completed}</strong> / {total} 步已完成</span><div className="wd-ticks" aria-hidden="true">{plan.steps.map(s => <i key={s.id} data-done={Boolean(proofs[s.id])} data-current={s.id === step?.id}/>)}</div></div>}</div>
      {plan.question.trim() && plan.question.trim() !== plan.title.trim() && <div className="wd-problem"><MarkdownView source={plan.question}/></div>}
    </header>
    {total === 0 ? <section className="wd-empty"><FilePenLine size={28}/><h2>还没有推导步骤</h2><p>返回学习页重新提交这道题。</p><button type="button" className="wd-primary" onClick={onExit}>返回学习<ArrowRight size={16}/></button></section> :
      <div className="wd-body">
        {!chat && <DerivationPath state={state} current={current} answer={answer} onMode={changeMode} onPeek={(target,number)=>trackHint(target,number,"peek")} onAnswer={toggleAnswer}/>}
        <section className="wd-sheet" key="sheet" aria-labelledby="wd-sheet-title">
          {plan.source === "model" && <input ref={fileInput} type="file" accept={attachmentAccept} multiple hidden onChange={event => {
            const selected = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            const target = fileTarget.current;
            if (target && selected.length) {
              if (target === step?.id) setNotice(null);
              void files.add(selected, target);
            }
          }}/>}
          <div className="wd-section-head"><h2 id="wd-sheet-title" tabIndex={-1}>{answer ? "完整答案" : "我的推导"}</h2>
            {answer ? <BookOpen size={18}/> : plan.source === "model" && headerTarget
              ? <ImportButton label={`导入手写稿到第 ${step ? current + 1 : total} 步`} disabled={files.importing || checkBusy} onClick={() => pickFiles(headerTarget.id)}/>
              : <PencilLine size={18}/>}</div>
          {answer ? <article className="wd-answer"><MarkdownView source={plan.answer.trim() || plan.steps.map(s => s.result).join("\n\n")}/><button type="button" className="wd-link" onClick={toggleAnswer}><ArrowLeft size={15}/>返回我的推导</button></article> : <div className="wd-pages">
            {plan.steps.map((item, index) => {
              const imports = {
                importButton: plan.source === "model" && <ImportButton label={`第 ${index + 1} 步导入文件`}
                  disabled={files.importing || checkBusy} onClick={() => pickFiles(item.id)}/>,
                files: fileList(item.id),
              };
              if (proofs[item.id]) return <CompletedStep {...imports} key={item.id} step={item} number={index + 1} proof={proofs[item.id]} recent={index === (current === -1 ? total : current) - 1} onAttach={attach}/>;
              if (index === current) return <ActiveStep {...imports} evidence={evidence} waitingForFiles={waitingForFiles} key={`${item.id}:${state.mode}`} step={item} mode={state.mode} number={index + 1} draft={state.drafts[item.id] ?? ""} busy={checkBusy} notice={notice} onDraft={text => { setNotice(null); setState(latest => ({ ...latest, drafts: { ...latest.drafts, [item.id]: text } })); }} onCheck={check} onAttach={attach} onHint={()=>trackHint(item,index+1,"method")}/>;
              if (index === current + 1) return <LockedStep {...imports} key={item.id} number={index + 1}/>;
              return null;
            })}
            {current === -1 && <div className="wd-complete"><Check size={23}/><h3>推导完成</h3><button id="wd-done-action" type="button" className="wd-link" onClick={toggleAnswer}>阅读完整答案<ArrowRight size={16}/></button></div>}
          </div>}
        </section>
        {chat && <DeskChat state={state} concealed={state.mode === "think" && !answer && current >= 0} busy={askBusy} error={askError} onClose={closeChat}
          onRemove={() => setState(latest => ({ ...latest, attachment: null }))} onQuestion={question => { setAskError(""); setState(latest => ({ ...latest, question })); }} onSubmit={ask}/>}
      </div>}
    </div>
    {!chat && total > 0 && <QuestionLauncher onOpen={openChat}/>}
    <span className="wd-sr" role="status">{announcement}</span>
  </div>;
}

export function DerivationWorkspace(props: WorkspaceProps) {
  const mounted = useSyncExternalStore(subscribe, onClient, onServer);
  if (!mounted) return <div className="wb-desk"><div className="wd-wrap wd-loading" role="status"><LoaderCircle size={20} className="wd-spinner"/>正在打开推导…</div></div>;
  return <DeskSession key={`${props.sessionId}:${props.plan.id}`} {...props}/>;
}
