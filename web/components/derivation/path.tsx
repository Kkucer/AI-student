import { useEffect, useRef, useState } from "react";
import { BookmarkCheck, ChevronDown, CornerDownLeft, FileText, LocateFixed } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { locateFindings } from "@/lib/whyboard/free-proof";
import { normalizeMarkdownMath } from "@/lib/markdown-math";
import type { StudyMaterial } from "@/lib/whyboard/attachments";

type Props={text:string;quotes:string[];materials:StudyMaterial[];onSelect:(start:number,end:number)=>void};

function renderQuote(quote:string) {
  if (!/[$\n\p{Script=Han}]/u.test(quote) && !/\\[([]/.test(quote) && /[=→≤≥]|\\(?:implies|leq|geq)/.test(quote)) return "$"+quote+"$";
  return normalizeMarkdownMath(quote,true);
}

export function Conclusions({text,quotes,materials,onSelect}:Props) {
  const items=locateFindings(quotes,text,materials);
  const [collapsed,setCollapsed]=useState(false);
  const list=useRef<HTMLDivElement>(null);
  const lastQuote=items.at(-1)?.quote;
  useEffect(()=>{
    const container=list.current;
    if (container && lastQuote && !collapsed) container.scrollTop=container.scrollHeight;
  },[lastQuote,collapsed]);
  return <aside className="wd-findings" aria-label="关键结论" data-collapsed={collapsed}>
    <div className="wd-finding-head">
      <h2><BookmarkCheck size={19} aria-hidden="true"/>关键结论</h2>
      <span className="wd-count" aria-live="polite">{items.length ? items.length+" 条" : ""}</span>
      <button className="wd-tool wd-collapse" type="button" onClick={()=>setCollapsed(value=>!value)}
        aria-label={collapsed?"展开关键结论":"收起关键结论"} aria-expanded={!collapsed} aria-controls="wd-conclusions"><ChevronDown size={18}/></button>
    </div>
    <div id="wd-conclusions" ref={list}>
      {!items.length ? <p className="wd-empty"><CornerDownLeft size={15} aria-hidden="true"/>你推出来的关键结论会显示在这里。</p> :
        <ul>{items.map(item=><li key={item.quote}>
          {item.file===undefined ?
            <button type="button" className="wd-quote" title="在演算纸上定位原文" onClick={()=>onSelect(item.start,item.end)}>
              <MarkdownView source={renderQuote(item.quote)}/><LocateFixed size={15} aria-hidden="true"/>
            </button> :
            <div className="wd-file-quote">
              <MarkdownView source={renderQuote(item.quote)}/>
              <span><FileText size={13} aria-hidden="true"/>{materials[item.file].name}</span>
            </div>}
        </li>)}</ul>}
    </div>
  </aside>;
}
