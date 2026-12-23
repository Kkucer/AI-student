"use client";

import { useLessonRequest } from "@/components/why/lesson-request";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, BookOpen, Check, Lightbulb, List, LoaderCircle, PenLine } from "lucide-react";
import { MathPreview } from "@/components/writing/math-preview";
import { MarkdownView } from "@/components/markdown";
import { answerDraftKey, saveDraft } from "@/components/why/drafts";
import { prerequisiteContext } from "@/lib/learning-agent/memory";
import { currentKey, nextAttempt, passedChecks, type GuideAction, type Progress } from "@/lib/whyboard/progress";
import { letters, questionFor, type Guide } from "@/lib/whyboard/guide";
import { isRecord, readable } from "@/lib/whyboard/validation";

type Props = {
  draft:string;
  setDraft:(value:string)=>void;
  planId: string;
  embedded?: boolean;
  sessionId: string;
  topicId: string;
  guide: Guide;
  progress: Progress;
  onAction: (action: GuideAction, mistakes?: unknown) => void;
};

export function GuideQuestion({embedded,sessionId,planId,topicId,guide,progress,onAction,draft,setDraft}: Props) {
  const requestDesk=useLessonRequest();
  const key=currentKey(progress);
  const question=questionFor(guide,key)!;
  const practice=key==="practice";
  const helped=progress.hints.includes(key);
  const prior=progress.attempts.at(-1);
  const index=passedChecks(progress).length;
  const draftKey=answerDraftKey(sessionId,key);
  const [write,setWrite]=useState(Boolean(draft));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const input=useRef<HTMLTextAreaElement>(null);
  const request=useRef<AbortController | null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{ if (write) input.current?.focus(); },[write]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text=draft.trim();
    if (!text || request.current) return;
    const controller=new AbortController();
    request.current=controller;
    setBusy(true);setError("");
    try {
      const reply=await requestDesk({action:"respond",source:"model",planId,key,text,prerequisites:prerequisiteContext(topicId)},controller.signal);
      if (controller.signal.aborted) return;
      if (!isRecord(reply) || reply.kind!=="response" || typeof reply.passed!=="boolean" || !readable(reply.feedback,1200)) {
        throw new Error("没有收到完整的核对结果，请保留回答再试一次。");
      }
      onAction(nextAttempt(guide,progress,{text,reply:{kind:"response",passed:reply.passed,feedback:reply.feedback}}),reply.prerequisiteMistakes);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error && error.name!=="TypeError" ? error.message : "暂时无法核对。回答已保留，可以重试或改用选项。");
    } finally {
      request.current=null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="wg-quiz" aria-busy={busy}>
    {!practice && prior?.passed && <details className="wg-previous"><summary><Check size={16} aria-hidden="true"/>上一步答对了，查看理由</summary>
      <MarkdownView source={prior.feedback ?? questionFor(guide,prior.key)!.explanation}/>
    </details>}
    <div className="wg-counter">
      <span>{practice?"加练 · 换个情境":prior&&!prior.passed?"换个例子":progress.read?"回想关键一步":"先试一步"}</span>
      {!practice && guide.checks.length>1 && <span>{index+1} / {guide.checks.length}</span>}
    </div>
    <MarkdownView source={question.prompt} className="wg-prompt"/>
    {write ? <form className="wg-write" onSubmit={submit}>
      <label className="wb-visually-hidden" htmlFor="wg-answer">你的回答</label>
      <textarea id="wg-answer" ref={input} rows={3} value={draft} maxLength={1200} placeholder="写一句话或一个算式…" readOnly={busy}
        onChange={event=>{setDraft(event.target.value);saveDraft(event.target.value,draftKey);setError("");}}
        onKeyDown={event=>{
          if (event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229) {
            event.preventDefault();event.currentTarget.form?.requestSubmit();
          }
        }}/>
      <MathPreview value={draft}/>
      <div className="wg-write-actions"><span>提交后由已连接的模型核对</span>
        <button type="submit" className="wb-button" disabled={busy||!draft.trim()}>{busy?<><LoaderCircle className="wb-spin" size={16}/>正在核对…</>:<>核对回答<ArrowRight size={16} aria-hidden="true"/></>}</button>
      </div>
      {error && <p role="alert" className="wg-error">{error}</p>}
    </form> : <div className="wg-choices" role="group" aria-label="选择你的答案">
      {question.choices.map((choice,i)=><button type="button" key={i} onClick={()=>onAction(nextAttempt(guide,progress,i))}>
        <span className="wg-letter">{letters[i]}</span><MarkdownView source={choice}/>
      </button>)}
    </div>}
    {helped && <div role="status" className="wg-hint"><Lightbulb size={18} aria-hidden="true"/><MarkdownView source={question.hint}/></div>}
    <div className="wg-options">
      <button type="button" className="wg-link" disabled={busy} onClick={()=>{setWrite(!write);setError("");}}>
        {write ? <><List size={16} aria-hidden="true"/>改用选项</> : <><PenLine size={16} aria-hidden="true"/>用自己的话回答</>}
      </button>
      {!helped && <button type="button" className="wg-link" disabled={busy} onClick={()=>onAction("hint")}><Lightbulb size={16} aria-hidden="true"/>给点提示</button>}
      {practice
        ? <button type="button" className="wg-link" disabled={busy} onClick={()=>onAction("summary")}>结束加练</button>
        : !embedded && <button type="button" className="wg-link" disabled={busy} onClick={()=>onAction("read")}><BookOpen size={16} aria-hidden="true"/>{progress.read?"回看讲解":"我还不会，先看讲解"}</button>}
    </div>
  </div>;
}
