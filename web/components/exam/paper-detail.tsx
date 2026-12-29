"use client";

import { ArrowLeft, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MarkdownView } from "@/components/markdown";
import { paperStatus, questionResolved, wrongQuestions, type ExamPaper, type PaperGrade } from "@/lib/exam/paper";
import { syncPaperLearning } from "@/lib/exam/paper-learning";
import { updateExamPaper } from "@/lib/exam/paper-store";
import { ExamAnswer, type ExamSubmission } from "./answer";
import { PaperChat } from "./paper-chat";
import { examError, readGrades, readMarkdown, requestExamWork } from "./request";

const verdictLabel={correct:"正确",incorrect:"有误",unanswered:"未作答"};

function download(paper:ExamPaper) {
  const url=URL.createObjectURL(new Blob([paper.markdown],{type:"text/markdown;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=url;
  link.download=paper.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_")+".md";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),5_000);
}

export function PaperStatus({paper}:{paper:ExamPaper}) {
  const state=paperStatus(paper);
  return <span className="rv-state" data-status={state==="完成"?"learned":state==="有错题"?"weak":"unlearned"}>{state}</span>;
}

function Feedback({grade}:{grade:PaperGrade}) {
  return <MarkdownView source={grade.feedback}/>;
}

export function PaperDetail({paper,backLabel,onBack}:{paper:ExamPaper;backLabel:string;onBack:()=>void}) {
  const wrong=wrongQuestions(paper);
  const [selected,setSelected]=useState(wrong.find(item=>!questionResolved(paper,item.id))?.id ?? wrong[0]?.id ?? "");
  const [method,setMethod]=useState<"original"|"variant">("original");
  const [chatQuestion,setChatQuestion]=useState("");
  const [busy,setBusy]=useState<"grade"|"repair"|"variant"|null>(null);
  const [error,setError]=useState("");
  const request=useRef<AbortController|null>(null);
  const question=wrong.find(item=>item.id===selected) ?? wrong[0];
  const repair=question && paper.repairs[question.id];
  const review=question && paper.submission?.grades.find(grade=>grade.questionId===question.id);
  const resolved=!!question && questionResolved(paper,question.id);
  const variant=method==="variant" ? repair?.variant : undefined;
  const lastAttempt=repair?.attempts.findLast(attempt=>attempt.method===method);
  const chatTarget=chatQuestion || question?.id || paper.questions[0].id;
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{syncPaperLearning(paper);},[paper]);

  async function run(action:NonNullable<typeof busy>,work:(signal:AbortSignal)=>Promise<void>) {
    if (request.current) return;
    const controller=new AbortController();
    request.current=controller;
    setError("");
    setBusy(action);
    const milliseconds=action==="grade" ? 85_000*Math.ceil(paper.questions.length/6)+10_000 : 90_000;
    try { await work(AbortSignal.any([controller.signal,AbortSignal.timeout(milliseconds)])); }
    catch (failure) { if (!controller.signal.aborted) setError(examError(failure)); }
    finally { if (request.current===controller) {request.current=null;setBusy(null);} }
  }

  function grade(resolve:ExamSubmission) {
    void run("grade",async signal=>{
      const {answer,materials}=await resolve(signal);
      const result=await requestExamWork({action:"grade",topics:paper.topics,questions:paper.questions,answer,materials},signal);
      signal.throwIfAborted();
      const grades=readGrades(result.grades,paper.questions);
      const saved=updateExamPaper(paper.id,current=>{
        if (current.submission) throw new Error("这份考卷已提交，请查看已有批改。");
        return {...current,submission:{id:crypto.randomUUID(),answer,grades}};
      });
      syncPaperLearning(saved);
      const first=wrongQuestions(saved)[0];
      setSelected(first?.id ?? "");
      setChatQuestion(first?.id ?? "");
      requestAnimationFrame(()=>{
        const section=document.getElementById("exam-grading-title");
        section?.focus({preventScroll:true});
        section?.scrollIntoView({block:"start"});
      });
    });
  }

  function generateVariant() {
    if (!question || resolved) return;
    void run("variant",async signal=>{
      const result=await requestExamWork({action:"variant",topics:paper.topics,questions:[question],feedback:review?.feedback},signal);
      signal.throwIfAborted();
      const markdown=readMarkdown(result.markdown);
      updateExamPaper(paper.id,current=>{
        if (questionResolved(current,question.id)) throw new Error("本题已经完成。");
        const currentRepair=current.repairs[question.id];
        if (currentRepair?.variant) return current;
        return {...current,repairs:{...current.repairs,[question.id]:{variant:markdown,attempts:currentRepair?.attempts ?? []}}};
      });
      setMethod("variant");
      setChatQuestion(question.id);
    });
  }

  function retry(resolve:ExamSubmission) {
    if (!question || resolved) return;
    void run("repair",async signal=>{
      const {answer,materials}=await resolve(signal);
      const result=await requestExamWork({action:"repair",topics:paper.topics,questions:[question],answer,variant,materials},signal);
      signal.throwIfAborted();
      const [grade]=readGrades(result.grades,[question]);
      const saved=updateExamPaper(paper.id,current=>{
        if (questionResolved(current,question.id)) throw new Error("本题已经完成。");
        const currentRepair=current.repairs[question.id];
        if (variant && currentRepair?.variant!==variant) throw new Error("这道变式已更新，请查看题面后再提交。");
        return {...current,repairs:{...current.repairs,[question.id]:{...currentRepair,
          attempts:[...(currentRepair?.attempts ?? []),{id:crypto.randomUUID(),answer,method,variant,grade}],
        }}};
      });
      syncPaperLearning(saved);
    });
  }

  return <div className="ex-detail">
    <div className="ex-detail-top ex-navigation">
      <button type="button" className="rv-text" onClick={onBack}><ArrowLeft size={17} aria-hidden="true"/>{backLabel}</button>
      <span aria-live="polite"><PaperStatus paper={paper}/></span>
    </div>
    <div className="ex-detail-main">
      <article aria-label="原始考卷">
        <MarkdownView className="ex-paper" source={paper.markdown}/>
        <button className="ex-secondary" type="button" onClick={()=>download(paper)}><Download size={17} aria-hidden="true"/>导出 Markdown</button>
      </article>
      {!paper.submission ? <section className="ex-result" aria-labelledby="exam-answer-title">
        <h2 id="exam-answer-title">我的作答</h2>
        <p>请标明每题的题号，方便逐题批改。</p>
        <ExamAnswer label="整卷作答" busy={!!busy} onSubmit={grade}/>
        {busy==="grade" && <p className="ex-progress" role="status">正在逐题批改…</p>}
        {error && <p className="rv-error" role="alert">{error}</p>}
      </section> : <section className="ex-result" aria-labelledby="exam-grading-title">
        <h2 id="exam-grading-title" tabIndex={-1}>逐题批改</h2>
        <details className="ex-submission"><summary>查看已提交的作答</summary><MarkdownView source={paper.submission.answer}/></details>
        <ol className="ex-grades">{paper.submission.grades.map(grade=>{
          const item=paper.questions.find(question=>question.id===grade.questionId);
          return <li key={grade.questionId}>
            <div className="ex-grade-heading"><h3>{item?.label}</h3><span className="rv-state" data-status={grade.verdict==="correct"?"learned":grade.verdict==="incorrect"?"weak":"unlearned"}>{verdictLabel[grade.verdict]}</span></div>
            <Feedback grade={grade}/>
          </li>;
        })}</ol>
      </section>}
      {question && <section className="ex-result ex-corrections" aria-labelledby="exam-repair-title">
        <div className="ex-grade-heading"><h2 id="exam-repair-title">错题订正</h2><span className="ex-model-note" role="status">已完成 {wrong.filter(item=>questionResolved(paper,item.id)).length} / {wrong.length} 题</span></div>
        <div className="ex-repair-tabs" role="group" aria-label="选择错题">
          {wrong.map(item=><button type="button" key={item.id} className="ex-secondary" aria-pressed={item.id===question.id} disabled={!!busy}
            onClick={()=>{setSelected(item.id);setMethod("original");setChatQuestion(item.id);setError("");}}>
            {item.label}{questionResolved(paper,item.id) && <span>已完成</span>}
          </button>)}
        </div>
        <div className="ex-repair-item" key={question.id}>
          <div className="ex-grade-heading">
            <h3>{question.label}</h3>
            {resolved && <span className="rv-state" data-status="learned">已完成</span>}
          </div>
          {repair?.variant && <div className="ex-repair-tabs" role="group" aria-label="订正方式">
            <button type="button" className="ex-secondary" aria-pressed={!variant} disabled={!!busy}
              onClick={()=>{setMethod("original");setChatQuestion(question.id);setError("");}}>原题</button>
            <button type="button" className="ex-secondary" aria-pressed={!!variant} disabled={!!busy}
              onClick={()=>{setMethod("variant");setChatQuestion(question.id);setError("");}}>变式</button>
          </div>}
          <MarkdownView className="ex-question-body" source={variant || question.text}/>
          {!resolved && <ExamAnswer key={method+":"+(lastAttempt?.id ?? "")} label={variant?"变式作答":"原题重做"} busy={!!busy}
            submitLabel={variant?"提交变式":"提交订正"} onSubmit={retry}/>}
          {!repair?.variant && !resolved && <button type="button" className="ex-secondary ex-make-variant" onClick={generateVariant} disabled={!!busy}>
            {busy==="variant"?"正在生成变式…":"生成错题变式"}
          </button>}
          {busy==="repair" && <p className="ex-progress" role="status">正在检查这次订正…</p>}
          {error && paper.submission && <p className="rv-error" role="alert">{error}</p>}
          {lastAttempt && <div className="ex-last-attempt" role="status">
            <h4>{lastAttempt.method==="variant"?"变式":"原题"}批改 · {verdictLabel[lastAttempt.grade.verdict]}</h4>
            <Feedback grade={lastAttempt.grade}/>
          </div>}
        </div>
      </section>}
    </div>
    <PaperChat paper={paper} questionId={chatTarget} variant={question?.id===chatTarget ? variant : undefined}
      onQuestion={setChatQuestion}/>
  </div>;
}
