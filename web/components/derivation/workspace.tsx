"use client";

import { MarkdownEditor, type EditorHandle } from "@/components/writing/markdown-editor";
import type { StudyMaterial } from "@/lib/whyboard/attachments";
import { StudySheet } from "@/components/why/study-sheet";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, CheckCheck, CircleCheck, Eye, FileUp, LoaderCircle, PencilLine, Sigma } from "lucide-react";
import { ProofDiscussion } from "./chat";
import { MarkdownView } from "@/components/markdown";
import { LessonReading } from "@/components/guide/reading";
import { useHydrated } from "@/components/why/library";
import { StudyAttachmentList, useStudyAttachments } from "@/components/why/study-attachments";
import { recordLearning } from "@/lib/learning-agent/memory";
import { attachmentAccept } from "@/lib/whyboard/attachments";
import { proofLimit } from "@/lib/whyboard/free-proof";
import { lessonBase } from "@/lib/whyboard/progress";
import type { ConceptPlan, Plan, ReviewStyle } from "@/lib/whyboard/types";
import { loadPaper, paperKey } from "./paper";
import { Conclusions } from "./path";
import { useRecognition } from "./use-recognition";
import "./workspace.css";

type WorkspaceProps = { plan:Plan; sessionId:string; onExit:()=>void; embedded?:boolean; readFirst?:boolean };
type View = "write"|"preview"|"answer";

type InlineProps={plan:Plan|ConceptPlan;sessionId:string;onAsk:()=>void;
  onContext:(context:{draft:string;materials:StudyMaterial[]})=>void};

function DeskSession(props:WorkspaceProps|InlineProps) {
  const {plan,sessionId}=props;
  const onContext="onContext" in props ? props.onContext : undefined;
  const [initial]=useState(()=>loadPaper(plan,sessionId,!onContext));
  const [paper,setPaper]=useState(initial.paper);
  const [view,setView]=useState<View>(()=>"readFirst" in props && props.readFirst && !initial.paper.text && !initial.files.length ? "answer" : "write");
  const [storageFailed,setStorageFailed]=useState(false);
  const fileInput=useRef<HTMLInputElement>(null);
  const editor=useRef<EditorHandle>(null);
  const [style,setStyle]=useState<ReviewStyle>("first");
  const files=useStudyAttachments(initial.files);
  const reader=useRecognition(plan,sessionId,paper,setPaper,files.materials,files.importing,style);
  const {text,complete,conclusions,feedback}=paper;
  useEffect(()=>{
    onContext?.({draft:text,materials:files.materials});
  },[text,files.materials,onContext]);
  const previousCompletion=useRef(complete);
  const online=plan.source==="model";
  const busy=reader.status==="reading" || reader.reviewing;

  useEffect(()=>{
    let failed=false;
    try { localStorage.setItem(paperKey(sessionId),JSON.stringify({...paper,rootId:plan.id,files:files.readyItems.filter(item=>!item.ocrFile && !item.image)})); }
    catch {failed=true;}
    const frame=requestAnimationFrame(()=>setStorageFailed(failed));
    return ()=>cancelAnimationFrame(frame);
  },[paper,files.readyItems,plan.id,sessionId]);
  useEffect(()=>{
    // Merely opening a legacy notebook must not reset its completion history.
    if (previousCompletion.current===complete) return;
    previousCompletion.current=complete;
    window.dispatchEvent(new CustomEvent("whyboard-progress",{detail:{sessionId,completed:complete?1:0,total:1}}));
  },[sessionId,complete]);

  function select(start:number,end:number) {
    setView("write");
    requestAnimationFrame(()=>editor.current?.select(start,end));
  }
  function toggleReference() {
    if (!("steps" in plan)) return;
    window.scrollTo({top:0,behavior:"instant"});
    if (view==="answer") {setView("write");return;}
    setView("answer");
    recordLearning({...lessonBase(plan,sessionId),id:"desk-solution:"+sessionId,kind:"solution",
      detail:"查看了完整参考推导。",reviewPrompt:plan.question,reviewAnswer:plan.answer});
  }
  if(view==="answer" && "onExit" in props) {
    const hasDraft=!props.readFirst || !!text || !!files.items.length;
    return <section className="wg-stage wb-wrap wl-lecture wd-answer" data-phase="read">
      <LessonReading plan={props.plan} sessionId={sessionId} embedded={props.embedded}
        mode={{kind:"reference",write:toggleReference,hasDraft}}>
        <div className="wg-actions wg-reading-end">
          <button type="button" className="wg-link" onClick={toggleReference}><PencilLine size={16}/>{hasDraft ? "回到我的推导" : "开始自己推导"}</button>
        </div>
      </LessonReading>
    </section>;
  }
  const context=view==="preview" ? "正在预览自己的演算。" : "正在自由推导。";
  const board=<>
      <div className="wd-board">
        {(!onContext || !!conclusions.length) && <Conclusions text={text} quotes={conclusions} materials={files.materials} onSelect={select}/>}
        <section className="wd-sheet" aria-labelledby="wd-sheet-title">
          <div className="wd-header">
            <h2 id="wd-sheet-title" className={onContext ? "wb-visually-hidden" : undefined}>我的推导</h2>
            <div className="wd-tools">
              {view==="write" && <>
                <button type="button" className="wd-tool" title="插入公式" aria-label="插入公式" onMouseDown={event=>event.preventDefault()} onClick={()=>editor.current?.wrapFormula()} disabled={text.length+2>proofLimit}>
                  <Sigma size={17}/><span>公式</span>
                </button>
                {online && <button type="button" className="wd-tool" title="导入手写稿" aria-label="导入手写稿" disabled={files.importing} onClick={()=>fileInput.current?.click()}>
                  <FileUp size={17}/><span>导入</span>
                </button>}
              </>}
              {!onContext && <button type="button" className="wd-tool" disabled={!text.trim()} aria-pressed={view==="preview"}
                onClick={()=>setView(view==="preview"?"write":"preview")}>
                {view==="preview" ? <><PencilLine size={17}/>继续书写</> : <><Eye size={17}/>预览</>}
              </button>}
            </div>
          </div>
          <input ref={fileInput} type="file" accept={attachmentAccept} multiple hidden onChange={event=>{
            const selected=Array.from(event.currentTarget.files??[]);
            event.currentTarget.value="";
            if (selected.length) {
              reader.cancel();
              void files.add(selected).then(imported=>{if (imported) reader.changeFiles(files.materials);});
            }
          }}/>
          <div hidden={view!=="write"} className="wd-editor" onClick={event=>{
            if(onContext && event.target instanceof Element && event.target.matches(".wb-md-document"))editor.current?.select(text.length);
          }}>
            <MarkdownEditor id="wd-draft" ref={editor} value={text} label="我的推导" maxLength={proofLimit}
              placeholder={onContext ? "从第一步开始写…" : "写下算式或思路，行内用 $…$，独立公式用 $$…$$"}
              onChange={(value,change)=>reader.edit(value,change.caret,change.inputType,change.composing)}
              onSubmit={reader.review}/>
          </div>
            {view==="preview" && <MarkdownView className="wd-preview" source={text}/>}
            <StudyAttachmentList items={files.items} error={files.error} disabled={files.importing} onRemove={id=>{
              if (files.readyItems.some(item=>item.id===id)) reader.changeFiles(files.readyItems.filter(item=>item.id!==id));
              files.remove(id);
            }}/>
            {feedback && <div className="wd-review" role="status"><MarkdownView source={feedback}/></div>}
            <div className="wd-footer">
              {online && <label className="wd-auto" title="换行只发送演算文字和文字附件。">
                <input type="checkbox" role="switch" checked={paper.auto} onChange={reader.toggleAuto}/>
                <span>换行自动识别</span>
              </label>}
              <div className="wd-status" role="status" aria-live="polite">
                {busy ? <><LoaderCircle size={15} className="wb-spin"/>{reader.reviewing?"正在检查…":"正在识别…"}</> :
                  complete ? <><CircleCheck size={15}/>已推出结论</> :
                  reader.status==="empty" && !conclusions.length ? "暂未发现关键结论" :
                  files.hasImages ? "图片仅本次使用" : storageFailed ? null : <><CheckCheck size={15}/>已保存</>}
              </div>
              {"onAsk" in props && <button type="button" className="wd-tool wd-ask" onClick={props.onAsk}>带上推导问 AI</button>}
              {online && <div className="wd-review-actions">
                <select aria-label="推导反馈方式" value={style} disabled={reader.reviewing}
                  onChange={event=>setStyle(event.target.value as ReviewStyle)}>
                  <option value="first">只找首错</option><option value="hint">给个提示</option>
                  <option value="strict">严格审阅</option><option value="compare">对照解法</option>
                </select>
                <button type="button" className="wb-button wd-check" disabled={!reader.canReview || reader.reviewing}
                onClick={reader.review} title="检查推导（⌘ / Ctrl + Enter）">检查推导</button></div>}
            </div>
            {reader.error && <div className="wd-notice" role="alert">{reader.error}
              <button type="button" className="wb-inline-action" onClick={reader.review} disabled={!reader.canReview}>重新检查</button>
            </div>}
            {text.length>=proofLimit && <p className="wd-notice" role="status">演算最多 {proofLimit.toLocaleString("zh-CN")} 字，原稿已保留。</p>}
        </section>
      </div>
      {storageFailed && <p className="wd-notice" role="alert">无法写入浏览器存储，请在离开前复制演算。</p>}
      {online && (!onContext || paper.auto) && <p className="wd-note">{paper.auto ?
        "换行后会把演算和文字附件发给已连接的模型，可能产生费用。" :
        "自动识别已关闭。点击「检查推导」可更新结论并查看反馈。"}</p>}
  </>;
  if("onContext" in props)return <div className="wb-desk wd-compact">{board}</div>;
  if(!("steps" in plan))return null;
  const {onExit,embedded}=props;
  return <section className="wb-desk wb-wrap">
    {!embedded && <button type="button" className="wb-study-back" onClick={onExit}><ArrowLeft size={16}/>返回学习</button>}
    <ProofDiscussion plan={plan} sessionId={sessionId} draft={text} materials={files.materials} legacy={initial.legacy}
      focus={[context,feedback].filter(Boolean).join("\n")}>
    {trigger=><StudySheet className="wd-paper" title={plan.title} question={plan.question.trim()!==plan.title.trim() ? plan.question : undefined}
      actions={<>
        <button type="button" className="wb-study-tool" onClick={toggleReference}>
          <BookOpen size={17}/>查看参考推导
        </button>
        {trigger}
      </>}>
      {board}
    </StudySheet>}
    </ProofDiscussion>
  </section>;
}

export function InlineProof(props:InlineProps) {
  return <DeskSession key={props.sessionId} {...props}/>;
}

export function DerivationWorkspace(props:WorkspaceProps) {
  const ready=useHydrated();
  if (!ready) return <p className="wb-wait" role="status">正在打开演算纸…</p>;
  return <DeskSession key={props.sessionId+":"+props.plan.id} {...props}/>;
}
