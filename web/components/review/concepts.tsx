"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Shuffle } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import { noteHref, noteId } from "@/components/books/store";
import { useNotes } from "@/components/books/use-notes";
import { recordLearning, type TopicMemory } from "@/lib/learning-agent/memory";

export function ConceptReview({topic,draw,shuffle}:{topic:TopicMemory;draw:boolean;shuffle?:(random:number)=>void}){
  const {byId}=useNotes();
  const note=byId.get(noteId(topic.topicId));
  const cards=note?.sections.filter(section=>section.title!=="思考问题") ?? [];
  const [index,setIndex]=useState(()=>Math.floor(Math.random()*cards.length));
  const [open,setOpen]=useState(false);
  const [done,setDone]=useState(false);
  const card=cards[index] ?? cards[0];
  function next(){
    setIndex((index+1+Math.floor(Math.random()*(cards.length-1)))%cards.length);
    setOpen(false);
  }
  function complete(){
    recordLearning({topicId:topic.topicId,title:topic.title,source:topic.source,subject:topic.subject,mode:topic.mode,
      kind:"review-self-complete",detail:draw?"抽取概念并对照笔记完成回想。":"阅读主题笔记后自行完成复习。"});
    setDone(true);
  }
  return <article className="rv-exercise rv-concepts" aria-labelledby="rv-topic-title" aria-live="polite">
    {!card ? <p>还没有概念讲解。<Link href={`/learn?topic=${encodeURIComponent(topic.topicId)}`}>学习这个知识点</Link>后，讲解会自动加入笔记。</p> :
      draw ? <>
        <h3><InlineMath text={card.title}/></h3>
        {open ? <MarkdownView source={card.body}/> : <p>先用自己的话讲一遍，再对照笔记检查。</p>}
        <div className="rv-start-actions">
          <button type="button" className="rv-primary" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"收起解释":"查看解释"}</button>
          {cards.length>1 && <button type="button" className="rv-text" onClick={next}><Shuffle size={16}/>再抽一个</button>}
        </div>
      </> : cards.map(section=><section key={section.id}>
        <h3><InlineMath text={section.title}/></h3><MarkdownView source={section.body}/>
      </section>)}
    {draw && shuffle && <button type="button" className="rv-text" onClick={()=>shuffle(Math.random())}>随机换知识点</button>}
    {card && (!draw || open) && <div className="rv-start-actions">
      {done ? <span role="status">已完成复习</span> : <button type="button" className="rv-text" onClick={complete}>完成复习</button>}
      {note && <Link className="rv-text" href={noteHref(note.id)}>阅读完整笔记<ArrowRight size={15}/></Link>}
    </div>}
  </article>;
}
