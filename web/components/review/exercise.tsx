"use client";

import { InlineMath } from "@/components/inline-math";
import Link from "next/link";
import { ArrowRight, Check, ChevronRight, Clock3, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MathPreview } from "@/components/writing/math-preview";
import { MarkdownView } from "@/components/markdown";
import { examFocus } from "@/lib/exam/plan";
import { focusEvent, type Drill, type ReviewResult } from "@/lib/learning-agent/drills";
import { memoryContext, prerequisiteContext, recordLearning, recordPrerequisiteMistakes, type TopicMemory } from "@/lib/learning-agent/memory";
import { eventStep, kindLabel, record } from "@/lib/learning-agent/state";

import { dateText } from "@/components/why/library";

async function post(body:object, signal:AbortSignal) {
  const response=await fetch("/api/learning-review",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify(body),signal:AbortSignal.any([signal,AbortSignal.timeout(42_000)])});
  const data:unknown=await response.json();
  if (!response.ok || !record(data)) throw new Error(record(data) && typeof data.message==="string" ? data.message : "复习请求未完成，请重试。");
  return data;
}
export function ReviewExercise({topic,onChoose,onNext,hasNext,exam=false}:{topic:TopicMemory;onChoose:()=>void;onNext:()=>void;hasNext:boolean;exam?:boolean}) {
  const [question,setQuestion]=useState<(Drill & {transfer:boolean})|null>(null);
  const [answer,setAnswer]=useState("");
  const [selfCompleted,setSelfCompleted]=useState(false);
  const [result,setResult]=useState<ReviewResult|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState<"question"|"answer"|"transfer"|null>(null);
  const operation=useRef<AbortController|null>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const [focusWhenOpen,setFocusWhenOpen] = useState<ReturnType<typeof focusEvent>>(undefined);
  const attempt=useRef("");
  const assisted=useRef(false);
  const eventTopic={topicId:topic.topicId,title:topic.title,mode:topic.mode,parentIds:topic.parentIds,subject:topic.subject,question:topic.question};
  const focus=question ? focusWhenOpen : exam ? examFocus(topic) : focusEvent(topic);
  useEffect(()=>()=>operation.current?.abort(),[]);
  useEffect(()=>{if(question && !result)input.current?.focus({preventScroll:true});},[question,result]);
  async function begin(transfer=false) {
    if (operation.current) return;
    onChoose();setError("");
    const controller=new AbortController();operation.current=controller;
    setBusy(transfer?"transfer":"question");
    try {
      const response=await post({action:"question",source:"model",topicId:topic.topicId,title:topic.title,context:memoryContext(topic.topicId,topic.title),
        ...(transfer && {transfer:true}),
        previous:(question?.prompt || focus?.reviewPrompt || topic.question || "").slice(0,900),
        focus:[focus && kindLabel[focus.kind],focus?.studyFocus?.label,focus && eventStep(focus),focus?.reviewPrompt,focus?.evidence,
          focus?.detail!==focus?.reviewPrompt && focus?.detail,question?.focus].filter(Boolean).join("\n").slice(0,1600),
        reference:(result?.reference || focus?.reviewAnswer || topic.question || "").slice(0,1600)},controller.signal);
      if (typeof response.key!=="string" || typeof response.prompt!=="string" || typeof response.focus!=="string") throw new Error("模型未返回完整题面，请重新出题。");
      const next={key:response.key,prompt:response.prompt,focus:response.focus,transfer};
      if (!controller.signal.aborted) {setQuestion(next);setFocusWhenOpen(focus);setResult(null);setAnswer("");attempt.current=crypto.randomUUID();assisted.current=false;}
    } catch(err) { if (!controller.signal.aborted) setError(err instanceof Error && err.name!=="TypeError" ? err.message : "无法连接复习服务，请检查连接后重试。"); }
    finally {if (!controller.signal.aborted) setBusy(null); operation.current=null;}
  }
  async function submit(event?:FormEvent) {
    event?.preventDefault();
    if (!question || operation.current || result) return;
    if (!answer.trim()) {setError("先写下你的答案。");input.current?.focus();return;}
    const controller=new AbortController();operation.current=controller;setBusy("answer");setError("");
    try {
      const response=await post({action:"answer",source:"model",topicId:topic.topicId,key:question.key,
        answer:answer.trim(),prerequisites:prerequisiteContext(topic.topicId)},controller.signal);
      if(typeof response.passed!=="boolean" || typeof response.feedback!=="string" || typeof response.reference!=="string") throw new Error("模型未返回完整判断，请保留作答重试。");
      const feedback:ReviewResult={passed:response.passed,feedback:response.feedback,reference:response.reference,
        quality:response.quality==="partial" || response.quality==="basic" || response.quality==="strong" ? response.quality : undefined};
      if(controller.signal.aborted) return;
      recordLearning({...eventTopic,id:`review:${attempt.current}`,kind:feedback.passed?"review-pass":"review-retry",source:"model",reviewPrompt:question.prompt,reviewAnswer:feedback.reference,evidence:answer.trim(),detail:(question.transfer?"迁移练习 · ":"")+feedback.feedback,
        reviewOf:focus?.kind==="review-retry" ? focus.reviewOf ?? focus.id : focus?.id, stepId:focus?.stepId, stepTitle:focus?.stepTitle, stepNumber:focus?.stepNumber,
        sessionId:focus?.sessionId, studyFocus:focus?.studyFocus, assisted:assisted.current, quality:feedback.quality});
      if (!feedback.passed) {
        recordPrerequisiteMistakes(response.prerequisiteMistakes,answer.trim(),{
          topicId:topic.topicId,title:topic.title,attemptId:"review:"+attempt.current,
          sessionId:focus?.sessionId,stepId:focus?.stepId,stepTitle:focus?.stepTitle ?? "问答复习",stepNumber:focus?.stepNumber,
        });
      }
      setResult(feedback);
    } catch(err) {if(!controller.signal.aborted) setError(err instanceof Error && err.name!=="TypeError" ? err.message : "无法核对作答，请重试。");}
    finally {if(!controller.signal.aborted) setBusy(null);operation.current=null;}
  }
  function complete() {
    if (operation.current || selfCompleted) return;
    onChoose();
    recordLearning({...eventTopic,source:topic.source,kind:"review-self-complete",studyFocus:focus?.studyFocus,detail:"自行完成复习，记忆保留率设为 80%。"});
    setError("");
    setSelfCompleted(true);
  }
  function retry(){setError("");setResult(null);attempt.current=crypto.randomUUID();assisted.current=true;}
  function reset(){setQuestion(null);setError("");setResult(null);setAnswer("");}
  const transferAction=<button type="button" className="rv-text" disabled={!!busy}
    title="改变一个条件或换个例子，检验原方法是否仍然适用" onClick={()=>void begin(true)}>
    {busy==="transfer" ? "正在换题…" : "换个情境练"}
  </button>;
  return <article className="rv-exercise" aria-labelledby="rv-topic-title">
    <div className="rv-exercise-head"><h2 id="rv-topic-title"><InlineMath text={topic.title}/></h2></div>
    {focus && <details className="rv-context"><summary><Clock3 size={14} aria-hidden="true"/>{focus.kind==="hint" ? "上次用过的提示" : focus.kind==="question" ? "上次的追问" : focus.kind==="mistake" || focus.kind==="review-retry" || focus.kind==="exam-mistake" ? "上次的错处" : "上次的学习记录"}<ChevronRight size={14} aria-hidden="true"/></summary>
      <div>{focus.studyFocus && <p><InlineMath text={focus.studyFocus.label}/></p>}{eventStep(focus) && <p><InlineMath text={eventStep(focus) ?? ""}/></p>}{focus.detail && <MarkdownView source={focus.detail}/>} {focus.evidence && <blockquote><MarkdownView source={focus.evidence}/></blockquote>}</div>
    </details>}
    <p className="rv-privacy">点击出题或核对时，该主题的学习记录和作答会发送给所连接的模型。 <Link href="/settings">模型设置</Link></p>
    {selfCompleted ? <div className="rv-start">
      <p role="status">已完成复习，记忆保留率设为 80%。</p>
      {hasNext ? <button type="button" className="rv-text" onClick={onNext}>复习下一项 <ArrowRight size={15} aria-hidden="true"/></button>
        : <button type="button" className="rv-text" onClick={()=>setSelfCompleted(false)}>再次复习</button>}
    </div> : !question ? <div className="rv-start">
      <p>{focus?.kind==="question" ? "从你上次追问的地方出题，试着独立讲清这一步。" :
        focus?.kind==="mistake" || focus?.kind==="review-retry" || focus?.kind==="exam-mistake" ? "从上次出错的地方出题，检验这次能否独立判断。" :
        focus?.kind==="hint" ? "回到上次用过提示的地方，试着独立完成。" : "根据这个知识点的学习记录，出一道针对性问答。"}</p>
      <div className="rv-start-actions">
        <button type="button" className="rv-primary" disabled={!!busy} onClick={()=>void begin()}>{busy==="question" ? "正在出题…" : "开始复习"}<ArrowRight size={16}/></button>
        {focus && transferAction}
        <button type="button" className="rv-text" disabled={!!busy} onClick={complete}>完成复习</button>
      </div>
    </div> : <div className="rv-question"><h3>{question.transfer ? "迁移练习" : "复习问题"}</h3><MarkdownView source={question.prompt}/>
      <form onSubmit={submit}><label htmlFor="rv-answer">你的回答</label><textarea ref={input} id="rv-answer" maxLength={2000} value={answer} readOnly={!!busy || !!result}
        placeholder="写下你的结论或等式…" onChange={e=>{setAnswer(e.target.value);setError("");}} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();void submit();}}}/>
        <MathPreview value={answer}/>
        {!result && <div className="rv-answer-tools"><button className="rv-text" type="button" disabled={!!busy} onClick={reset}>重新出题</button><button className="rv-primary" type="submit" disabled={!!busy}>{busy==="answer"?"正在核对…":"核对回答"}<Check size={16}/></button></div>}
      </form>
      {result && <section className="rv-feedback" data-passed={result.passed} aria-live="polite"><h3>{result.passed?<Check size={17}/>:<RotateCcw size={16}/>} {result.passed?"回答正确":"还需巩固"}</h3><MarkdownView source={result.feedback}/>
        <div className="rv-reference"><strong>参考答案</strong><MarkdownView source={result.reference}/></div>
        {topic.dueAt!==null && <p className="rv-schedule">{topic.status==="weak" || topic.status==="due" ? "现在可以继续巩固" : <>下次建议复习 <time dateTime={new Date(topic.dueAt).toISOString()}>{dateText(topic.dueAt)}</time></>}</p>}
        <div className="rv-result-actions">{!result.passed && <button type="button" className="rv-primary" disabled={!!busy} onClick={retry}>重新作答</button>}
          {transferAction}
          {hasNext ? <button className="rv-text" type="button" onClick={onNext}>复习下一项 <ArrowRight size={15}/></button> : <button className="rv-text" type="button" disabled={!!busy} onClick={reset}>回到复习清单</button>}</div>
      </section>}
    </div>}
    {error && <p className="rv-error" role="alert">{error}</p>}
  </article>;
}
