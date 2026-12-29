"use client";

import { useDeferredValue, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import { revealSelection } from "@/components/writing/reveal-selection";
import { blockAt, markdownBlocks } from "@/lib/markdown-blocks";
import { liveMathSource, mathRanges } from "@/lib/markdown-math";
import { proofLimit } from "@/lib/whyboard/free-proof";

type Props={
  topic?:string;
  children:ReactNode;
  value:string;
  field:RefObject<HTMLTextAreaElement|null>;
  edit:(value:string,composing:boolean)=>void;
  listen:()=>void;
};

export function locate(input:HTMLTextAreaElement|null,start:number,end:number){
  if(!input || start<0)return;
  input.focus({preventScroll:true});
  input.setSelectionRange(start,end);
  revealSelection(input,start);
  input.scrollIntoView({block:"nearest"});
}

// Show only the formula at or just before the caret. The textarea always owns the entire script,
// including empty lines. Its native selection and undo history survive every AI response.
function activeMath(text:string,caret:number){
  if(!/[$]|\\[[(]/.test(text))return;
  const blocks=markdownBlocks(text);
  const block=blocks[blockAt(blocks,caret)];
  const source=liveMathSource(text.slice(block.start,block.end));
  const range=mathRanges(source).findLast(item=>item.start<=caret-block.start);
  if(!range)return;
  const start=block.start+source.indexOf(range.tex,range.start);
  return {source:source.slice(range.start,range.end),start,end:Math.min(block.end,start+range.tex.length)};
}

export function TalkPad({topic,children,value,field,edit,listen}:Props){
  const composing=useRef(false);
  const [caret,setCaret]=useState(value.length);
  const preview=activeMath(useDeferredValue(value),useDeferredValue(caret));
  useLayoutEffect(()=>{
    const input=field.current;
    if(!input)return;
    input.focus({preventScroll:true});
    input.setSelectionRange(input.value.length,input.value.length);
    input.scrollTo({top:input.scrollHeight,behavior:"instant"});
  },[field]);
  return <>
    <div className="wt-sheet">
    {topic && <div className="wt-topic"><InlineMath text={topic}/></div>}
    <textarea ref={field} className="wt-pad" aria-label="我的讲稿" rows={7} value={value} maxLength={proofLimit}
      placeholder="直接讲给 AI 听。可以写下你的思路、公式，随时换行或回头补充。"
      onChange={event=>{
        setCaret(event.currentTarget.selectionStart);
        edit(event.currentTarget.value,composing.current || (event.nativeEvent as InputEvent).isComposing);
      }}
      onSelect={event=>setCaret(event.currentTarget.selectionStart)}
      onCompositionStart={()=>{composing.current=true;edit(field.current?.value??value,true);}}
      onCompositionEnd={event=>{composing.current=false;edit(event.currentTarget.value,false);}}
      onKeyDown={event=>{
        if(event.key==="Enter" && (event.metaKey || event.ctrlKey) && !composing.current &&
          !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229){
          event.preventDefault();
          listen();
        }
      }}/>
    {children}
    </div>
    {preview && <div className="wt-formula">
      <MarkdownView source={preview.source}/>
      <button type="button" aria-label="编辑这条公式" title="回到公式源码" onMouseDown={event=>event.preventDefault()}
        onClick={()=>locate(field.current,preview.start,preview.end)}/>
    </div>}
    {value.length>=proofLimit*.9 && <span className="wt-count">{value.length} / {proofLimit} 字</span>}
  </>;
}
