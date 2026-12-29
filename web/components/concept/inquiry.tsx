"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, ChevronDown, ChevronUp, LoaderCircle, PanelRightOpen, X } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { InlineMath } from "@/components/inline-math";
import { MathPreview } from "@/components/writing/math-preview";
import { StopGeneration, StreamingText } from "@/components/why/streaming";
import type { InlineDiscussion } from "./discussion";
import type { Passage } from "./store";
import "./inquiry.css";

const prompts=[
  ["补全推导","这一步怎么得到的？"],
  ["变换依据","为什么要做这个变换？"],
  ["物理意义","每一项的物理意义是什么？"],
  ["改变假设","如果改变假设会怎样？"],
  ["另解","有没有更简单的推导方法？"],
] as const;
const passagePrompts=[
  ["换个说法","能用更直白的话解释这一段吗？"],
  ["举个例子","请用一个具体例子说明这段话。"],
  ["关键概念","这里的关键概念分别是什么意思？"],
  ["推理过程","这段话的推理过程是什么？"],
  ["适用条件","这段话在什么条件下成立？"],
] as const;
const depths=[
  ["完整讲解",""],
  ["30 秒速览","请用 130 字以内讲清这份讲解的核心想法、必要条件和结论。"],
  ["补全关键步骤","沿用原来的记号，找出这篇讲解中最可能让人跟不上的推理，补上缺失的中间过程与每一步成立的理由。"],
  ["直观理解","用一个贴切的几何、物理或具体例子解释这个结论，说明例子与原式的对应关系。"],
  ["条件与反例","指出这份讲解里最关键的一条假设，给出一个去掉它后结论失效的具体反例，说明哪步先失效。"],
] as const;
type Turn={question:string;answer:string};

function previous(inquiry:InlineDiscussion,passage:Passage|null){
  const turns:Turn[]=[];
  inquiry.messages.forEach((message,i)=>{
    if(message.role!=="user")return;
    const quote=message.passage;
    if(passage ? quote?.sectionId!==passage.sectionId || quote.at!==passage.at || quote.quote!==passage.quote : message.inline!=="depth")return;
    const reply=inquiry.messages[i+1];
    if(reply?.role==="assistant")turns.push({question:message.content,answer:reply.content});
  });
  return turns;
}

function useInlineResponse(inquiry:InlineDiscussion,passage:Passage|null){
  const turns=previous(inquiry,passage);
  const [turn,setTurn]=useState<Turn|undefined>(()=>passage ? turns.at(-1) : undefined);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);

  function stop(){
    active.current?.abort();
    active.current=null;
    setBusy(false);
    setTurn(undefined);
    setError("");
  }
  async function ask(prompt:string,cached?:string){
    const question=prompt.trim();
    if(!question || active.current)return false;
    setError("");
    if(cached){
      setTurn({question,answer:cached});
      return true;
    }
    const controller=new AbortController();
    active.current=controller;
    setTurn({question,answer:""});
    setBusy(true);
    try {
      const answer=await inquiry.send(question,passage,controller.signal,({body})=>{
        if(!controller.signal.aborted)setTurn({question,answer:body});
      });
      if(controller.signal.aborted)return false;
      setTurn({question,answer});
      return true;
    } catch(cause){
      if(!controller.signal.aborted){
        setTurn({question,answer:""});
        setError(cause instanceof Error && cause.name!=="TypeError" ? cause.message : "暂时没收到回复，问题已保留。");
      }
      return false;
    } finally{
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }
  const result=busy ? turn?.answer ? <StreamingText source={turn.answer}/> :
    <span className="cx-chat-wait" role="status"><LoaderCircle size={15} className="cx-spin"/>正在回答…</span> :
    error ? <div className="wi-error" role="alert">{error} <button type="button" className="cx-quiet" onClick={()=>void ask(turn!.question)}>重试</button></div> :
    turn?.answer ? <MarkdownView source={turn.answer}/> : null;
  return {ask,busy,stop,turn,turns,result};
}

export type InlineTarget={node:HTMLElement;passage:Passage;body:string;text:boolean;draft?:string};

/** The host is a sibling of a Markdown block, never a descendant of KaTeX.
 * Keep the source annotation and the formula's horizontal scroll area intact. */
export function FormulaInquiry({target,inquiry,close,moveToSidebar}:{target:InlineTarget;inquiry:InlineDiscussion;close:()=>void;moveToSidebar:(draft:string)=>void}){
  const {node,passage,text}=target;
  const [host]=useState(()=>{
    const container=document.createElement("div");
    container.className="wi-host";
    container.setAttribute("data-inquiry","");
    return container;
  });
  const {ask,stop,turn,turns,busy,result}=useInlineResponse(inquiry,passage);
  const [showAll,setShowAll]=useState(!turn);
  const [draft,setDraft]=useState(target.draft ?? "");
  const returning=target.draft!==undefined;
  const field=useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>{
    const block=node.closest(".markdown-view > *");
    if(!block)return;
    block.after(host);
    if(!text)node.setAttribute("aria-expanded","true");
    const key=(event:KeyboardEvent)=>{
      if(event.key!=="Escape" || event.isComposing || event.defaultPrevented || document.querySelector("dialog:modal"))return;
      if(!host.contains(document.activeElement) && document.activeElement!==node)return;
      event.preventDefault();
      close();
      node.focus({preventScroll:true});
    };
    document.addEventListener("keydown",key,true);
    // Do not summon a mobile keyboard when the student just wants a quick prompt.
    if(window.matchMedia("(pointer:fine)").matches)field.current?.focus({preventScroll:true});
    const frame=requestAnimationFrame(()=>{
      if(returning)node.scrollIntoView({block:"center",behavior:"instant"});
      const bottom=host.getBoundingClientRect().top+Math.min(140,host.offsetHeight);
      const room=node.getBoundingClientRect().top-135;
      const move=text ? bottom-innerHeight+20 : Math.min(bottom-innerHeight+20,room);
      if(move>1)window.scrollBy({top:move,behavior:"instant"});
    });
    return ()=>{
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown",key,true);
      if(!text)node.removeAttribute("aria-expanded");
      host.remove();
    };
  },[host,node,close,returning,text]);
  async function send(prompt:string,cached?:string){
    if(busy || !prompt.trim())return;
    setShowAll(false);
    const ok=await ask(prompt,cached);
    if(ok && prompt===draft)setDraft("");
  }
  function collapseFromEnd(){
    const bar=node.closest(".wg-reading")?.querySelector(".wl-toolbar");
    const top=bar?.getBoundingClientRect().bottom ?? 0;
    const next=host.nextElementSibling;
    const before=next?.getBoundingClientRect().top ?? host.getBoundingClientRect().bottom;
    const scrolledPast=node.getBoundingClientRect().top<top;
    close();
    node.focus({preventScroll:true});
    // Keep the paragraph below a long answer steady even without scroll anchoring.
    if(scrolledPast)requestAnimationFrame(()=>{
      if(!node.isConnected || host.isConnected)return;
      const after=next?.isConnected ? next.getBoundingClientRect().top : node.getBoundingClientRect().bottom;
      window.scrollBy({top:after-Math.min(before,innerHeight-60),behavior:"instant"});
    });
  }
  const label=text ? "选中内容" : node.dataset.number ? "公式 ("+node.dataset.number+")" : "行内公式";
  return createPortal(<aside className="wi-inline" aria-label={label+" 原地追问"}>
    <div className="wi-row">
      <span className="wi-label">{label}</span>
      {!text && !turn && !busy && <span className="wi-range-hint">按住 Shift 点另一条公式可连续引用</span>}
      {!busy && turn && <button type="button" className="wi-link" onClick={()=>setShowAll(!showAll)} aria-expanded={showAll}>换个问法<ChevronDown size={13}/></button>}
      <span className="wi-space"/>
      {busy ? <StopGeneration stop={()=>{stop();setShowAll(true);}}/> :
        <button type="button" className="wi-link" title="在侧栏继续追问" aria-label="在侧栏继续追问" disabled={inquiry.sidebarBusy} onClick={()=>moveToSidebar(draft)}>
          <PanelRightOpen size={15}/>侧栏追问
        </button>}
      <button type="button" className="wi-dismiss" aria-label={(busy ? "停止并" : "")+(text ? "收起选段追问" : "收起公式追问")}
        onClick={()=>{close();node.focus({preventScroll:true});}}><X size={16}/></button>
    </div>
    {text && <details className="wi-excerpt"><summary><InlineMath text={passage.quote.split("\n\n")[0]} compact/></summary><MarkdownView source={passage.quote}/></details>}
    {showAll && !busy && <div className="wi-prompts">
      {(text ? passagePrompts : prompts).map(([title,question])=><button type="button" key={title} title={question} aria-label={question}
        onClick={()=>void send(question,turns.findLast(item=>item.question===question)?.answer)}>{title}</button>)}
    </div>}
    {turn && <div className="wi-result">
      <MarkdownView className="wi-question" source={turn.question}/>
      {result}
    </div>}
    {turns.length>1 && !busy && <details className="wi-history">
      <summary>{text ? "选段问答" : "本式问答"} · {turns.length}</summary>
      {turns.map((item,index)=><button type="button" key={index} onClick={e=>{
        e.currentTarget.closest("details")?.removeAttribute("open");
        void send(item.question,item.answer);
      }}><MarkdownView source={item.question}/></button>)}
    </details>}
    <div className="wi-footer">
    {!busy && <form className="wi-compose" onSubmit={event=>{event.preventDefault();void send(draft);}}>
      <MathPreview value={draft}/>
      <div><textarea aria-label={text ? "关于这段文字的追问" : "关于这条公式的追问"} placeholder={turn?"继续追问…":text ? "想问这段话里的什么？" : "也可以直接问这一步…"} rows={1} maxLength={2000}
        ref={field} value={draft} onChange={event=>setDraft(event.target.value)} onKeyDown={event=>{
          if(event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229){
            event.preventDefault();void send(draft);
          }
        }}/>
        <button type="submit" aria-label={text ? "发送选段追问" : "发送公式追问"} disabled={!draft.trim()}><ArrowUp size={17}/></button>
      </div>
    </form>}
    {turn && <button type="button" className="wi-collapse" onClick={collapseFromEnd}>
      <ChevronUp size={16} aria-hidden="true"/>{busy ? "停止并收起" : "收起"}
    </button>}
    </div>
  </aside>,host);
}

export function ReadingDepth({inquiry,overview}:{inquiry:InlineDiscussion;overview?:string}){
  const {ask,stop,busy,turn,turns,result}=useInlineResponse(inquiry,null);
  const depth=depths.findIndex(([,prompt])=>prompt===turn?.question);
  const select=(index:number)=>{
    stop();
    const question=depths[index]?.[1];
    if(!question)return;
    const cached=turns.findLast(item=>item.question===question)?.answer;
    void ask(question,index===1 && typeof overview==="string" && overview.trim() ? overview : cached);
  };
  return <div className="wi-depth" data-open={!!turn}>
    <div className="wi-row">
      <label className="wi-picker">
        <span aria-hidden>{depths[Math.max(depth,0)][0]}</span><ChevronDown size={14} aria-hidden/>
        <select aria-label="讲解深度" value={Math.max(depth,0)} onChange={event=>select(Number(event.target.value))}>
          {depths.map(([name],i)=><option value={i} key={name}>{name}</option>)}
        </select>
      </label>
      {turn && <><span className="wi-space"/>{busy ? <StopGeneration stop={stop}/> :
        <button type="button" className="wi-link" onClick={stop}>收起<X size={14}/></button>}</>}
    </div>
    {turn && <div className="wi-supplement">{result}</div>}
  </div>;
}
