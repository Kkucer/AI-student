"use client";

import { InlineMath } from "@/components/inline-math";
import { useMemo, useState, type ReactNode, type SyntheticEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowLeft, PencilLine, X } from "lucide-react";
import type { StudyMaterial } from "@/lib/whyboard/attachments";
import { useLessonDiscussion } from "@/components/concept/discussion";
import { ReadingDepth } from "@/components/concept/inquiry";
import { ConceptReading } from "@/components/concept/reading";
import { MarkdownView } from "@/components/markdown";
import { lessonSections } from "@/lib/whyboard/lecture";
import { lessonBase } from "@/lib/whyboard/progress";
import type { ConceptPlan, Plan } from "@/lib/whyboard/types";
import { Illustration } from "./illustration";
import "./workspace.css";

const Paper=dynamic(()=>import("@/components/derivation/workspace").then(mod=>mod.InlineProof),
  {loading:()=> <p role="status">正在打开推导区…</p>});

type Props={plan:Plan|ConceptPlan;sessionId:string;children:ReactNode;toolbar?:ReactNode;notice?:ReactNode;suspended?:boolean;embedded?:boolean};

// A long derivation can move by several screens when the side column opens.
function retainReadingPosition(event:SyntheticEvent<HTMLDivElement>){
  const target=event.target;
  if(!(target instanceof Element) || !target.closest(".wl-toolbar,.cx-launch,.wl-paper-heading button,.cx-chat-close,.cx-cite,.cx-selection-action,[data-equation-start]"))return;
  const root=event.currentTarget;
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
export function LessonReading({plan,sessionId,children,toolbar,notice,suspended=false,embedded=false}:Props) {
  const reading=useMemo(()=> "steps" in plan ? {
    id:plan.id,title:plan.title,source:plan.source,suggestions:plan.suggestions,
    sections:lessonSections(plan),
  } : plan,[plan]);
  const [writing,setWriting]=useState(false);
  const [work,setWork]=useState<{draft:string;materials:StudyMaterial[]}>({draft:"",materials:[]});
  const {openChat,closeChat,chat,panel,trigger,display,revisionHistory,citation,inquiry}=useLessonDiscussion(reading,lessonBase(plan,sessionId),{page:embedded && !writing ? "concept" : "guide",...(writing && work)});
  const notes=Array.isArray(plan.prerequisiteNotes) ?
    plan.prerequisiteNotes.filter(note=>note && typeof note.title==="string" && typeof note.body==="string") : [];
  const terms=notes.length ? notes :
    "prerequisites" in plan ? plan.prerequisites.map(title=>({title,body:""})) : [];
  function togglePaper(){
    if(chat){closeChat(false);setWriting(true);}
    else setWriting(!writing);
  }
  return <div className="cx-workspace wg-reading" data-chat={chat||writing} data-paper={writing && !chat}
    onClickCapture={retainReadingPosition} onKeyDownCapture={e=>{if(e.key==="Enter" || e.key===" ")retainReadingPosition(e);}}>
    {toolbar && <div className="wg-bar wl-toolbar">
      {!embedded && <Link href="/learn" className="wg-link"><ArrowLeft size={16}/><span>返回提问</span></Link>}
      <div className="wl-tools">
        <button className="wg-link" type="button" onClick={togglePaper} aria-expanded={writing && !chat}>
          <PencilLine size={16}/>{writing && chat ? "回到推导" : "自主推导"}
        </button>
        {toolbar}{trigger}
      </div>
    </div>}
    {notice}
    <div className="wg-reading-layout">
      <div className="wg-body">
        <header className="wg-reader-heading">
          <div className="cx-topic-bar"><h1><InlineMath text={plan.title}/></h1>{!toolbar && trigger}</div>
          <div className="wg-references">
            {plan.source==="model" && <ReadingDepth inquiry={inquiry} overview={plan.overview}/>}
            {plan.question!==plan.title && <details className="wg-source">
              <summary>原问题</summary>
              <MarkdownView source={plan.question}/>
            </details>}
            <Illustration plan={plan}/>
            {revisionHistory}
          </div>
          {terms.length>0 && <div className="wl-prerequisites">
            <span>前置知识</span>
            {terms.map(({title,body},i)=> <details key={i}>
              <summary><InlineMath text={title}/></summary>
              {body && <MarkdownView source={body}/>}
              <button type="button" className="cx-quiet" onClick={()=>openChat(null,"请结合这里的推导，解释「"+title+"」为什么适用。")}>问 AI</button>
            </details>)}
          </div>}
        </header>
      <ConceptReading plan={display} inquiry={plan.source==="model" ? inquiry : undefined} citation={citation} label={embedded ? "概念介绍" : "完整讲解"} onAsk={openChat} footer={children}/>
      </div>
      {writing && <aside className="wl-paper" aria-label="自主推导" hidden={chat}>
        <div className="wl-paper-heading"><h2>自主推导</h2>
          <button type="button" aria-label="收起推导" className="cx-icon cx-chat-close" onClick={()=>setWriting(false)}><X size={17}/></button>
        </div>
        <Paper plan={plan} sessionId={sessionId} onContext={setWork} onAsk={()=>openChat()}/>
      </aside>}
      {!suspended && panel}
    </div>
  </div>;
}
