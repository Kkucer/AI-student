import { useEffect, useRef } from "react";
import { ArrowUp, ArrowUpRight, CornerDownRight, LoaderCircle, MessageCircle, Minus, Paperclip, X } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import type { Attachment, DeskState } from "./state";

interface ChatProps {
  state: DeskState;
  concealed: boolean;
  busy: boolean;
  error: string;
  onClose: (returnFocus: boolean) => void;
  onQuestion: (value: string) => void;
  onRemove: () => void;
  onSubmit: () => void;
}
export function QuestionLauncher({ onOpen }: { onOpen: () => void }) {
  return <button id="wd-chat-launch" type="button" className="wd-chat-launch" aria-expanded={false} aria-haspopup="dialog" onClick={onOpen}>
    <MessageCircle size={18} aria-hidden="true"/><span>问点什么…</span><ArrowUpRight size={17} aria-hidden="true"/>
  </button>;
}
export function DeskChat({ state, concealed, busy, error, onClose, onQuestion, onRemove, onSubmit }: ChatProps) {
  const box = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const { plan, question, attachment } = state;
  const suggestions = concealed ? ["给当前这一步一条线索。", "这一步怎样核对？"] : plan.suggestions;
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    if (matchMedia("(max-width: 760px)").matches) box.current?.scrollIntoView({ block:"start",behavior:"instant" });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !box.current?.contains(event.target) && !event.target.closest("[data-wd-attach]")) onClose(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); onClose(true); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [onClose]);
  useEffect(() => {
    if (messages.current) messages.current.scrollTop = messages.current.scrollHeight;
  }, [state.messages.length, busy, error]);

  // Older saved citations may contain the original step title. A draft keeps
  // its ordinal label until that result has actually been reached.
  function citationTitle(citation: Attachment) {
    if (!concealed || state.proofs[citation.stepId]) return citation.title;
    const idx = plan.steps.findIndex(item => item.id === citation.stepId);
    return idx >= 0 ? `第 ${idx+1} 步的推导` : "引用的推导";
  }
  return <section id="wd-chat-panel" ref={box} className="wd-chat" role="dialog" aria-modal={false} aria-labelledby="wd-chat-title">
    <header className="wd-chat-head"><MessageCircle size={20} aria-hidden="true"/><h2 id="wd-chat-title">推导追问</h2><button type="button" className="wd-icon-button" aria-label="收起追问" onClick={() => onClose(true)}><Minus size={18}/></button></header>
    <div className="wd-chat-scroll" ref={messages}>
      {!state.messages.length && suggestions.length>0 && <div className="wd-suggestions"><span>可以这样问</span>{suggestions.slice(0,3).map((item,index) => <button type="button" disabled={busy} key={index} onClick={() => {onQuestion(item);field.current?.focus({preventScroll:true});}}><CornerDownRight size={14} aria-hidden="true"/>{item}</button>)}</div>}
      <div className="wd-chat-log" role="log" aria-label="追问记录" aria-relevant="additions text">
        {state.messages.map((message,index) => <div className="wd-message" data-role={message.role} key={index}>
          <span className="wd-who">{message.role === "user" ? "你" : plan.source === "model" ? "AI 助教" : "本地助教"}</span>
          {message.attachment && <details className="wd-citation"><summary><Paperclip size={13} aria-hidden="true"/>{citationTitle(message.attachment)}</summary><MarkdownView source={message.attachment.text}/></details>}
          <MarkdownView source={message.content}/>
        </div>)}
        {busy && <div className="wd-message wd-asking" role="status"><LoaderCircle size={15} className="wd-spinner"/>正在回答…</div>}
      </div>
    </div>
    <form className="wd-chat-form" onSubmit={event => {event.preventDefault();onSubmit();}}>
      {attachment && <div className="wd-attachment" title={attachment.text}><Paperclip size={14}/><span>{citationTitle(attachment)}</span><button type="button" disabled={busy} className="wd-icon-button" aria-label="移除引用的推导" onClick={onRemove}><X size={14}/></button></div>}
      <label htmlFor="wd-question" className="wd-sr">向助教追问</label>
      <div className="wd-chat-entry"><textarea rows={2} ref={field} id="wd-question" maxLength={2000} value={question} readOnly={busy} placeholder={attachment ? "想问这段推导的哪一点？" : "哪里还没想明白？"} onChange={event=>onQuestion(event.target.value)} onKeyDown={event=>{
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {event.preventDefault();onSubmit();}
      }}/><button type="submit" className="wd-send" aria-label="发送追问" title="发送追问（Enter）" disabled={busy || !question.trim()}>{busy ? <LoaderCircle size={17} className="wd-spinner"/> : <ArrowUp size={17}/>}</button></div>
      {error && <p className="wd-chat-error" role="alert">{error}</p>}
    </form>
  </section>;
}
