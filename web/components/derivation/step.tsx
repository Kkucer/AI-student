import { type ReactNode, useState } from "react";
import { ArrowRight, Brackets, Check, ChevronDown, CircleAlert, GitBranch, GitMerge, Lightbulb, LoaderCircle, LockKeyhole, MessageSquarePlus, SkipForward } from "lucide-react";
import { MarkdownEditor } from "@/components/writing/markdown-editor";
import { MarkdownView } from "@/components/markdown";
import type { Step } from "@/lib/whyboard/types";
import { methodFor } from "./guidance";
import { stepNumber, type Attachment, type DeskMode, type Proof } from "./state";

export type StepNotice = { text: string; error?: boolean };

type StepFiles = { importButton: ReactNode; files: ReactNode };

type ActiveProps = StepFiles & {
  evidence: string;
  waitingForFiles: boolean;
  step: Step;
  number: number;
  mode: DeskMode;
  draft: string;
  busy: boolean;
  notice: StepNotice | null;
  onDraft: (text: string) => void;
  onCheck: () => void;
  onHint: () => void;
  onAttach: (attachment: Attachment) => void;
};

export function ActiveStep({ step, number, mode, draft, evidence, waitingForFiles, importButton, files, busy, notice, onDraft, onCheck, onAttach, onHint }: ActiveProps) {
  const [hint, setHint] = useState(false);
  const genericLabel = `第 ${number} 步`;
  const noticeText = mode === "think" && !hint && notice && !notice.error
    ? "这一步还需要核对。可以修改演算，或打开方法提示。" : notice?.text;
  return <article className="wd-step wd-active-step" aria-labelledby="wd-active-title" aria-busy={busy}>
    <div className="wd-step-heading"><span className="wd-step-number">{stepNumber(number)}</span><h3 id="wd-active-title">写下这一步</h3>
      <button className="wd-hint" type="button" onClick={() => { if (!hint) onHint(); setHint(!hint); }} aria-expanded={hint} aria-controls="wd-step-hint"><Brackets size={16} aria-hidden="true"/>{hint ? "收起提示" : "方法提示"}</button>
      {importButton}
    </div>
    {hint && <div className="wd-hint-body" id="wd-step-hint"><Lightbulb size={16} aria-hidden="true"/><MarkdownView source={methodFor(step)} /></div>}
    <div className="wd-writing"><MarkdownEditor id="wd-draft" value={draft} label={`${genericLabel}，我的推导`} placeholder="在这里写下你的推导…" disabled={busy} maxLength={2000} onChange={onDraft} onSubmit={onCheck}/></div>
    {files}
    {notice && <div className="wd-notice" role={notice.error ? "alert" : "status"}><CircleAlert size={16} aria-hidden="true"/><MarkdownView source={noticeText ?? ""} /></div>}
    <div className="wd-step-actions"><button type="button" className="wd-link wd-attach" data-wd-attach="" disabled={!evidence || busy} onClick={() => onAttach({ stepId: step.id, title: `${genericLabel}的推导`, text: evidence })}><MessageSquarePlus size={16} />加入追问</button>
      <button type="button" className="wd-primary" onClick={onCheck} disabled={!evidence || waitingForFiles || busy} title="检查这一步（⌘ / Ctrl + Enter）">{busy ? <><LoaderCircle className="wd-spinner" size={16} />检查中</> : <>检查这一步<ArrowRight size={16} /></>}</button>
    </div>
  </article>;
}

export function CompletedStep({ step, number, proof, recent, onAttach, importButton, files }: StepFiles & { step: Step; number: number; proof: Proof; recent: boolean; onAttach: (attachment: Attachment) => void }) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const open = manualOpen ?? recent;
  const text = proof.text || step.result;
  const label = { next: "已完成", skip: "提前推出", branch: "新分支", rejoin: "已汇合", covered: "一并推出" }[proof.kind];
  const Mark = { next: Check, skip: SkipForward, branch: GitBranch, rejoin: GitMerge, covered: Check }[proof.kind];
  return <article className="wd-step wd-finished-step">
    <div className="wd-finished-heading"><button type="button" className="wd-finished-summary" aria-expanded={open} onClick={() => setManualOpen(!open)}>
      <span className="wd-step-number">{stepNumber(number)}</span><span className="wd-finished-title">{step.title}</span><span className="wd-outcome"><Mark size={14} />{label}</span><ChevronDown className="wd-caret" size={15} />
    </button>{importButton}</div>
    {files}
    {open && <div className="wd-finished-body"><MarkdownView source={text} />
      <div className="wd-finished-tools"><button type="button" className="wd-link" data-wd-attach="" onClick={() => onAttach({ stepId: step.id, title: step.title, text })}><MessageSquarePlus size={15} />加入追问</button><Check size={19} aria-label="完成" /></div>
    </div>}
  </article>;
}

export function LockedStep({ number, importButton, files }: StepFiles & { number: number }) {
  return <div className="wd-locked-step" aria-label={`第 ${number} 步，完成当前步骤后解锁`}>
    <div className="wd-step-heading"><span className="wd-step-number">{stepNumber(number)}</span><h3>下一步</h3><span className="wd-lock-label"><LockKeyhole size={14} aria-hidden="true"/>待解锁</span>{importButton}</div>
    {files}
    <div className="wd-locked-lines" aria-hidden="true"><i/><i/></div>
  </div>;
}
