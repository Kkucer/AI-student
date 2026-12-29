import { useEffect, useRef, type ReactNode } from "react";
import { StreamingText } from "@/components/why/streaming";
import { Square, ArrowUp, CornerDownRight, LoaderCircle, LocateFixed, MessageCircle, PanelRightClose, Paperclip, X } from "lucide-react";
import type { ConceptPlan } from "@/lib/whyboard/types";
import { MathPreview } from "@/components/writing/math-preview";
import { MarkdownView } from "@/components/markdown";
import type { Notebook } from "./store";

type Props = {
  plan: Pick<ConceptPlan,"sections"|"source"|"suggestions">; notes: Notebook; busy: boolean; error: string; focusTicket: number; heading?: string;
  citation?:string; contextLabel:string; draft?:string; focus?:string; fileCount?:number;
  preview?:string; onStop?:()=>void;
  onReturnToFormula?:()=>void; returnLabel?:string;
  answerAction?: (index:number)=>ReactNode;
  onQuestion: (value: string) => void; onClearQuote: () => void; onClose: () => void; onSend: () => void;
};
function locateFormula(button:HTMLButtonElement){
  const root=button.closest(".cx-workspace");
  const node=root?.querySelector<HTMLElement>(".cx-prose [data-quoted]");
  if(!node)return;
  const bar=root?.querySelector(".wl-toolbar");
  const upper=(bar?.getBoundingClientRect().bottom ?? 110)+10;
  const panel=button.closest<HTMLElement>(".cx-conversation");
  const lower=panel && getComputedStyle(panel).position==="fixed" ? panel.getBoundingClientRect().top : innerHeight;
  const box=node.getBoundingClientRect();
  const desired=upper+Math.max(0,(lower-upper-box.height)*.4);
  window.scrollBy({top:box.top-desired,behavior:"instant"});
}

export function ConceptConversation({plan,notes,busy,preview,onStop,error,focusTicket,citation,heading="概念追问",contextLabel,draft,focus,fileCount,answerAction,onQuestion,onClearQuote,onReturnToFormula,returnLabel,onClose,onSend}: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  useEffect(() => {field.current?.focus({preventScroll:true});},[focusTicket]);
  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented && !document.querySelector("dialog:modal")) {
        event.preventDefault();onClose();
      }
    }
    document.addEventListener("keydown",dismiss);
    return () => document.removeEventListener("keydown",dismiss);
  },[onClose]);
  useEffect(() => {
    // Math and responsive columns can reflow after the message was appended.
    const viewport=history.current;
    const log=viewport?.querySelector(".cx-chat-log");
    if (!viewport || !log) return;
    let height=viewport.clientHeight;
    let contentHeight=viewport.scrollHeight;
    const onScroll=()=>{
      // The browser can adjust scrollTop during a reflow, before ResizeObserver fires.
      if (height===viewport.clientHeight && contentHeight===viewport.scrollHeight) {
        followLatest.current=contentHeight-viewport.scrollTop-height<8;
      }
    };
    const observer=new ResizeObserver(()=>{
      height=viewport.clientHeight;
      contentHeight=viewport.scrollHeight;
      if (followLatest.current) viewport.scrollTop=contentHeight;
    });
    observer.observe(viewport);
    observer.observe(log);
    viewport.addEventListener("scroll",onScroll);
    return ()=>{observer.disconnect();viewport.removeEventListener("scroll",onScroll);};
  },[]);
  useEffect(() => {
    const log = history.current;
    followLatest.current=true;
    if (log) log.scrollTop=log.scrollHeight;
  },[notes.messages.length,busy]);
  const source = plan.source === "local" ? "本地助教" : "AI 助教";
  const lastLine=draft?.trim().split("\n").at(-1);
  const suggestions=notes.passage ? [
    /\$|\\[[(]/.test(notes.passage.quote) ? "这一步省略了哪些推导？" : "用具体例子解释这段话",
    "怎么从几何上理解？","能给一个条件不成立的反例吗？",
  ] : plan.suggestions;
  return <aside className="cx-conversation" id="cx-conversation" aria-labelledby="cx-chat-title">
    <div className="cx-chat-heading"><h2 id="cx-chat-title"><MessageCircle size={20} aria-hidden="true"/>{heading}</h2>
      {onReturnToFormula && <button type="button" className="cx-quiet cx-return-inline" disabled={busy} onClick={onReturnToFormula}>
        <PanelRightClose size={15} aria-hidden="true"/>{returnLabel}
      </button>}
      <button type="button" className="cx-icon cx-chat-close" onClick={onClose} aria-label="收起追问"><X size={16} aria-hidden="true"/></button></div>
    <div className="cx-chat-scroll" ref={history}>
      {!busy && (!notes.messages.length || notes.passage) && suggestions.length > 0 && <div className="cx-suggestions"><h3>可以这样问</h3>{suggestions.map((text,i)=><button type="button" key={i} disabled={busy} onClick={()=>{onQuestion(text);field.current?.focus({preventScroll:true});}}><CornerDownRight size={14} aria-hidden="true"/>{text}</button>)}</div>}
      <div className="cx-chat-log" role="log" aria-label="问答记录" aria-live="polite">{notes.messages.map((message,index)=><div key={message.id} className="cx-turn" data-role={message.role}>
        <div className="cx-bubble"><span className="cx-turn-label">{message.role === "user" ? "你" : source}</span>{message.passage && <details><summary><Paperclip size={13} aria-hidden="true"/>{plan.sections.find(s=>s.id===message.passage?.sectionId)?.title ?? "引用原文"}</summary><MarkdownView source={message.passage.quote}/></details>}
          <MarkdownView source={message.content}/></div>
        {message.role==="assistant" && answerAction?.(index)}
      </div>)}{busy && <>
        <div className="cx-turn" data-role="user"><div className="cx-bubble"><span className="cx-turn-label">你</span><MarkdownView source={notes.question}/></div></div>
        {preview ? <div className="cx-turn" data-role="assistant" aria-live="off"><div className="cx-bubble">
          <span className="cx-turn-label">{source}</span><StreamingText source={preview}/>
        </div></div> : <span className="cx-chat-wait" role="status"><LoaderCircle size={15} className="cx-spin" aria-hidden="true"/>正在回答…</span>}
      </>}</div>
    </div>
    <form className="cx-chat-compose" onSubmit={e=>{e.preventDefault();onSend();}}>
      <div className="cx-chat-context">
      <div className="cx-context">
        <span><Paperclip size={14} aria-hidden="true"/>随问题发送{contextLabel}{draft?.trim() ? " · "+draft.trim().length+" 字草稿" : ""}{fileCount ? " · "+fileCount+" 份附件" : ""}</span>
        {(lastLine || focus) && <p dir="auto">{lastLine && lastLine.length>48 ? "…"+lastLine.slice(-48) : lastLine || focus}</p>}
      </div>
      {notes.passage && <div className="cx-attachment"><Paperclip size={15} aria-hidden="true"/><div>
        {citation ? <button className="cx-locate" type="button" aria-label={citation+"，定位原式"} title="定位引用公式" onClick={event=>locateFormula(event.currentTarget)}>
          <LocateFixed size={14} aria-hidden="true"/>{citation}
        </button> : <span>{plan.sections.find(s=>s.id===notes.passage?.sectionId)?.title ?? "原文引用"}</span>}
        <div className="cx-quote-preview"><MarkdownView source={notes.passage.quote}/></div></div><button type="button" className="cx-icon" title="移除引用" aria-label="移除引用" onClick={onClearQuote} disabled={busy}><X size={14} aria-hidden="true"/></button></div>}
      <label htmlFor="cx-question" className="wb-visually-hidden">追问内容</label>
      <MathPreview value={notes.question}/>
      </div>
      {error && <p className="cx-error" role="alert">{error}</p>}
      <div className="cx-chat-field"><textarea id="cx-question" ref={field} rows={2} value={notes.question} onChange={e=>onQuestion(e.target.value)} maxLength={2000} readOnly={busy} placeholder={notes.passage ? "关于这段话，你想问什么？" : "哪里还没想明白？"}
        onKeyDown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229) { e.preventDefault();onSend(); }}}/>
        {busy && onStop ? <button key="stop" type="button" className="cx-send" title="停止生成" aria-label="停止生成" onClick={event=>{event.preventDefault();onStop();}}>
          <Square size={13} fill="currentColor" aria-hidden/>
        </button> : <button key="send" type="submit" className="cx-send" title="发送追问" aria-label="发送追问" disabled={!notes.question.trim() || busy}><ArrowUp size={19} aria-hidden="true"/></button>}</div>
    </form>
  </aside>;
}
