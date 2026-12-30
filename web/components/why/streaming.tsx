"use client";

import { LoaderCircle, Square } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import { markdownBlocks } from "@/lib/markdown-blocks";
import { streamingMarkdown } from "@/lib/markdown-math";
import type { Preview } from "@/lib/whyboard/stream";
import "./streaming.css";

/** Memoized finished paragraphs stay mounted while the last one is growing. */
export function StreamingText({source}:{source:string}){
  const body=streamingMarkdown(source);
  return <div className="wb-stream-text" aria-busy="true">
    {markdownBlocks(body).map(({start,end})=>{
      const block=body.slice(start,end).trimEnd();
      return block ? <MarkdownView key={start} source={block}/> : null;
    })}
  </div>;
}

export function StopGeneration({stop}:{stop:()=>void}){
  return <button type="button" className="wb-stop" onClick={stop} aria-label="停止生成">
    <Square size={11} fill="currentColor" aria-hidden/>停止
  </button>;
}

export function StreamingLecture({draft,stop}:{draft:Preview;stop?:()=>void}){
  return <section className="wb-live-lecture" aria-label="正在生成的讲解">
    <div className="wb-live-tools">
      <span role="status"><LoaderCircle size={15} className="wb-spin" aria-hidden/>{stop ? "正在生成讲解" : "正在打开讲义"}</span>
      {stop && <StopGeneration stop={stop}/>}
    </div>
    <article>
      {draft.title ? <h1><InlineMath text={streamingMarkdown(draft.title)}/></h1> : <div className="wb-title-space" aria-hidden="true"/>}
      <StreamingText source={draft.body}/>
    </article>
  </section>;
}

// When the final document replaces a long preview, preserve the paragraph the
// student was reading, even if headings and prerequisites have moved.
let anchor:{id:string;text:string;top:number;scroll:number}|undefined;
export function rememberPreview(id:string){
  if(window.scrollY<64)return;
  const block=[...document.querySelectorAll<HTMLElement>(".wb-live-lecture .markdown-view > *")].find(node=>{
    const box=node.getBoundingClientRect();
    return box.bottom>Math.min(190,innerHeight*.36) && box.top<innerHeight && (node.textContent?.length??0)>4;
  });
  if(block)anchor={id,text:block.textContent??"",top:block.getBoundingClientRect().top,scroll:window.scrollY};
}
export function restorePreview(id:string){
  if(anchor?.id!==id)return false;
  const saved=anchor;
  anchor=undefined;
  const block=[...document.querySelectorAll<HTMLElement>(".wl-lecture .cx-prose .markdown-view > *")]
    .find(node=>node.textContent===saved.text);
  window.scrollTo({top:block ? window.scrollY+block.getBoundingClientRect().top-saved.top : saved.scroll,behavior:"instant"});
  return true;
}
