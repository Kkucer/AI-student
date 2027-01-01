"use client";

import { InlineMath } from "@/components/inline-math";
import { generationSummary } from "@/components/why/generation";
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, PencilLine, X } from "lucide-react";
import type { StudyMaterial } from "@/lib/whyboard/attachments";
import { useLessonDiscussion } from "@/components/concept/discussion";
import { ReadingDepth } from "@/components/concept/inquiry";
import { ConceptReading } from "@/components/concept/reading";
import { MarkdownView } from "@/components/markdown";
import { lessonSections } from "@/lib/whyboard/lecture";
import { lessonBase } from "@/lib/whyboard/progress";
import type { ConceptPlan, ConceptSection, Plan } from "@/lib/whyboard/types";
import { Illustration } from "./illustration";
import "./workspace.css";
import "./lecture.css";

const Paper=dynamic(()=>import("@/components/derivation/workspace").then(mod=>mod.InlineProof),
  {loading:()=> <p role="status">正在打开推导区…</p>});

type ReadingMode =
  | {kind:"reference"; write:()=>void; hasDraft:boolean}
  | {kind:"nodes"; sections:ConceptSection[]; focus:string};
type Props={plan:Plan|ConceptPlan;sessionId:string;children:ReactNode;toolbar?:ReactNode;notice?:ReactNode;suspended?:boolean;embedded?:boolean;mode?:ReadingMode};

// A long derivation can move by several screens when the side column opens.
function retainReadingPosition(event:SyntheticEvent<HTMLDivElement>){
  const target=event.target;
  if(!(target instanceof Element) || !target.closest(".wl-toolbar,.cx-launch,.wl-paper-heading button,.cx-chat-close,.cx-cite,.cx-selection-action,[data-equation-start]"))return;
  const root=event.currentTarget;
  if(root.dataset.focused==="true" || target.closest(".wl-fold-lesson"))return;
  const top=(root.querySelector(".wl-toolbar")?.getBoundingClientRect().bottom ?? 100)+10;
  const selection=window.getSelection();
  const mark=target.closest<HTMLElement>("[data-equation-start]") ??
    (target.closest(".cx-selection-action") && selection?.rangeCount ? selection.getRangeAt(0).startContainer.parentElement : null) ??
    [...root.querySelectorAll<HTMLElement>(".cx-prose .markdown-view > *")].find(el=>{
      const box=el.getBoundingClientRect();
      return box.top<=innerHeight*.65 && box.bottom>top;
    });
  if(!mark)return;
  const before=mark.getBoundingClientRect();
  requestAnimationFrame(()=>{
    if(!mark.isConnected || !root.getClientRects().length)return;
    const now=mark.getBoundingClientRect();
    const panel=root.querySelector<HTMLElement>(".cx-conversation,.wl-paper:not([hidden])");
    const cutoff=panel && getComputedStyle(panel).position==="fixed" ? panel.getBoundingClientRect().top-12 : innerHeight;
    const goal=before.top<top ? before.top : Math.max(top,Math.min(before.top,cutoff-now.height));
    if(Math.abs(now.top-goal)>1)window.scrollBy({top:now.top-goal,behavior:"instant"});
  });
}

/** Use one reading surface before, during and after exercise generation. */
export function LessonReading({plan,sessionId,children,toolbar,notice,suspended=false,embedded=false,mode}:Props) {
  const steps=mode?.kind==="nodes" ? mode : undefined;
  const timing=!steps && generationSummary(sessionId);
  const sections=steps?.sections;
  const hasToolbar=!!toolbar || !!mode;
  const reading=useMemo(()=>({
    id:plan.id,title:plan.title,source:plan.source,suggestions:plan.suggestions,
    sections:sections ?? lessonSections(plan),nodeLesson:!!sections,
  }),[plan,sections]);
  const [writing,setWriting]=useState(false);
  const [folded,setFolded]=useState(false);
  const lessonId=useId();
  const readingPosition=useRef<number|null>(null);
  const focused=writing && folded;
  useLayoutEffect(()=>{
    if(focused){
      // The draft scrolls independently; don't carry the lesson's page offset over.
      window.scrollTo({top:0,behavior:"instant"});
    }else if(readingPosition.current!==null){
      window.scrollTo({top:readingPosition.current,behavior:"instant"});
      readingPosition.current=null;
    }
  },[focused]);
  const [work,setWork]=useState<{draft:string;materials:StudyMaterial[]}>({draft:"",materials:[]});
  const {openChat,closeChat,chat,panel,trigger,display,revisionHistory,citation,inquiry}=useLessonDiscussion(reading,lessonBase(plan,sessionId),
    steps && !writing ? {page:"nodes",focus:steps.focus} : {page:embedded && !writing && !mode ? "concept" : "guide",...(writing && work)});
  const notes=Array.isArray(plan.prerequisiteNotes) ?
    plan.prerequisiteNotes.filter(note=>note && typeof note.title==="string" && typeof note.body==="string") : [];
  const terms=notes.length ? notes :
    "prerequisites" in plan ? plan.prerequisites.map(title=>({title,body:""})) : [];
  function closePaper(){setWriting(false);setFolded(false);}
  function togglePaper(){
    if(chat){closeChat(false);setWriting(true);}
    else if(writing)closePaper();
    else setWriting(true);
  }
  return <div className="cx-workspace wg-reading" data-chat={chat||writing} data-paper={writing && !chat} data-focused={focused}
    onClickCapture={retainReadingPosition} onKeyDownCapture={e=>{if(e.key==="Enter" || e.key===" ")retainReadingPosition(e);}}>
    {hasToolbar && <div className="wg-bar wl-toolbar">
      {!embedded && <Link href="/learn" className="wg-link"><ArrowLeft size={16}/><span>返回提问</span></Link>}
      {steps && toolbar}
      <div className="wl-tools">
        {mode?.kind==="reference" ? <button className="wg-link" type="button" onClick={mode.write}>
          <PencilLine size={16}/>{mode.hasDraft ? "回到我的推导" : "自主推导"}
        </button> : <button className="wg-link" type="button" onClick={togglePaper} aria-expanded={writing && !chat}>
          <PencilLine size={16}/>{writing && chat ? "回到推导" : "自主推导"}
        </button>}
        {!steps && toolbar}{trigger}
      </div>
    </div>}
    {notice}
    <div className="wg-reading-layout">
      <div className="wg-body" id={lessonId} hidden={focused}>
        <header className="wg-reader-heading">
          <div className="cx-topic-bar"><h1><InlineMath text={plan.title}/></h1>{!hasToolbar && trigger}</div>
          <div className="wg-references">
            {!steps && plan.source==="model" && <ReadingDepth inquiry={inquiry} overview={plan.overview}/>}
            {plan.question!==plan.title && <details className="wg-source">
              <summary>原问题</summary>
              <MarkdownView source={plan.question}/>
            </details>}
            {!steps && <Illustration plan={plan}/>}
            {!steps && revisionHistory}
            {timing && <details className="wg-source">
              <summary>生成用时</summary>
              <p className="wg-generation-time">{timing}</p>
            </details>}
          </div>
          {!steps && terms.length>0 && <div className="wl-prerequisites">
            <span>前置知识</span>
            {terms.map(({title,body},i)=> <details key={i}>
              <summary><InlineMath text={title}/></summary>
              {body && <MarkdownView source={body}/>}
              <button type="button" className="cx-quiet" onClick={()=>openChat(null,"请结合这里的推导，解释「"+title+"」为什么适用。")}>问 AI</button>
            </details>)}
          </div>}
        </header>
      <ConceptReading plan={display} inquiry={plan.source==="model" ? inquiry : undefined} citation={citation}
        label={steps ? "关键节点讲解" : mode?.kind==="reference" ? "参考推导" : embedded ? "概念介绍" : "完整讲解"} onAsk={openChat} footer={children}/>
      </div>
      {writing && <aside className="wl-paper" aria-label="自主推导" hidden={chat && !focused}>
        <div className="wl-paper-heading"><h2>自主推导</h2>
          <button type="button" className="cx-quiet wl-fold-lesson" aria-expanded={!focused} aria-controls={lessonId}
            onMouseDown={event=>event.preventDefault()} onClick={()=>{
              if(!focused)readingPosition.current=window.scrollY;
              else if(chat)closeChat(false);
              setFolded(!focused);
            }}>
            {focused ? <><PanelLeftOpen size={16}/>展开讲解</> : <><PanelLeftClose size={16}/>收起讲解</>}
          </button>
          <button type="button" aria-label="收起推导" className="cx-icon cx-chat-close" onClick={closePaper}><X size={17}/></button>
        </div>
        <Paper plan={plan} sessionId={sessionId} onContext={setWork} onAsk={()=>openChat()}/>
      </aside>}
      {!suspended && panel}
    </div>
  </div>;
}
