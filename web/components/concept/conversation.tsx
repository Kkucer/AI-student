import { useEffect, useRef } from "react";
import { ArrowUp, CornerDownRight, LoaderCircle, MessageCircleMore, Paperclip, X } from "lucide-react";
import type { ConceptPlan } from "@/lib/whyboard/types";
import { MarkdownView } from "@/components/markdown";
import type { Notebook } from "./store";

type Props = {
  plan: ConceptPlan; notes: Notebook; busy: boolean; error: string; focusTicket: number;
  onQuestion: (value: string) => void; onClearQuote: () => void; onClose: () => void; onSend: () => void;
};
export function ConceptConversation({plan,notes,busy,error,focusTicket,onQuestion,onClearQuote,onClose,onSend}: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {field.current?.focus({preventScroll:true});},[focusTicket]);
  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {event.preventDefault();onClose();}
    }
    document.addEventListener("keydown",dismiss);
    return () => document.removeEventListener("keydown",dismiss);
  },[onClose]);
  useEffect(() => {
    const log = history.current;
    if (log) log.scrollTop=log.scrollHeight;
  },[notes.messages.length,busy]);
  const source = plan.source === "local" ? "本地助教" : "AI 助教";
  return <aside className="cx-conversation" id="cx-conversation" aria-labelledby="cx-chat-title">
    <div className="cx-chat-heading"><h2 id="cx-chat-title"><MessageCircleMore size={18} aria-hidden="true"/>概念追问</h2>
      <button type="button" className="cx-icon" onClick={onClose} aria-label="收起追问"><X size={16} aria-hidden="true"/></button></div>
    <div className="cx-chat-scroll" ref={history}>
      {!notes.messages.length && plan.suggestions.length > 0 && <div className="cx-suggestions"><h3>可以这样问</h3>{plan.suggestions.map((text,i)=><button type="button" key={i} disabled={busy} onClick={()=>{onQuestion(text);field.current?.focus();}}><CornerDownRight size={14} aria-hidden="true"/>{text}</button>)}</div>}
      <div className="cx-chat-log" role="log" aria-label="问答记录" aria-live="polite">{notes.messages.map(message=><div key={message.id} className="cx-turn" data-role={message.role}>
        <span className="cx-turn-label">{message.role === "user" ? "你" : source}</span>
        <div className="cx-bubble">{message.passage && <details><summary><Paperclip size={13} aria-hidden="true"/>{plan.sections.find(s=>s.id===message.passage?.sectionId)?.title ?? "引用原文"}</summary><MarkdownView source={message.passage.quote}/></details>}
          <MarkdownView source={message.content}/></div>
      </div>)}{busy && <span className="cx-chat-wait" role="status"><LoaderCircle size={15} className="cx-spin" aria-hidden="true"/>正在回答…</span>}</div>
    </div>
    <form className="cx-chat-compose" onSubmit={e=>{e.preventDefault();onSend();}}>
      {notes.passage && <div className="cx-attachment"><Paperclip size={15} aria-hidden="true"/><div><span>{plan.sections.find(s=>s.id===notes.passage?.sectionId)?.title ?? "原文引用"}</span><q>{notes.passage.quote}</q></div><button type="button" className="cx-icon" title="移除引用" aria-label="移除引用" onClick={onClearQuote} disabled={busy}><X size={14} aria-hidden="true"/></button></div>}
      <label htmlFor="cx-question" className="wb-visually-hidden">追问内容</label>
      <div className="cx-chat-field"><textarea id="cx-question" ref={field} rows={2} value={notes.question} onChange={e=>onQuestion(e.target.value)} maxLength={2000} readOnly={busy} placeholder={notes.passage ? "关于这段话，你想问什么？" : "写下想问的问题…"}
        onKeyDown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229) { e.preventDefault();onSend(); }}}/>
        <button type="submit" className="cx-send" title="发送追问" aria-label="发送追问" disabled={!notes.question.trim() || busy}><ArrowUp size={19} aria-hidden="true"/></button></div>
      {error && <p className="cx-error" role="alert">{error}</p>}
    </form>
  </aside>;
}
