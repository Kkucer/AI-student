import { InlineMath } from "@/components/inline-math";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { mathRanges } from "@/lib/markdown-math";
import type { KeyboardEvent, ReactNode } from "react";
import { ArrowRight, BookOpenCheck, MessageCircleMore, Quote } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import type { FormulaReference } from "@/lib/whyboard/lecture";
import type { ConceptPlan } from "@/lib/whyboard/types";
import { FormulaInquiry, type InlineTarget } from "./inquiry";
import type { InlineDiscussion } from "./discussion";
import type { Passage } from "./store";

const quoteLimit = 6000;
type QuotePopover = { passage: Passage; node:HTMLElement; left: number; top: number };
const positionKey="whyboard:inquiry-position:v1";
function prefersSidebar(){try{return localStorage.getItem(positionKey)==="side";}catch{return false;}}
function rememberPosition(position:"side"|"below"){
  try{localStorage.setItem(positionKey,position);}catch{ /* Still switch in the current view. */ }
}

// Measure the unbroken expression against its paragraph, even after it has
// moved to its own line. Keep citation anchors and equation numbers intact.
function fitInlineMath(expressions: HTMLElement[]) {
  if (!expressions.length) return;
  const rows = expressions.flatMap(math => {
    const content = math.querySelector<HTMLElement>(":scope > .katex-html");
    const line = math.closest<HTMLElement>("p, li");
    return content && line ? [{math, content, line}] : [];
  });
  let frame = 0;
  function layout() {
    frame = 0;
    const wide = rows.map(({content, line}) => line.clientWidth > 0 && content.offsetWidth > line.clientWidth * .75);
    rows.forEach(({math}, i) => math.toggleAttribute("data-wide-math", wide[i]));
  }
  const observer = new ResizeObserver(() => { if (!frame) frame = requestAnimationFrame(layout); });
  for (const {content, line} of rows) { observer.observe(content); observer.observe(line); }
  layout();
  return () => { observer.disconnect(); cancelAnimationFrame(frame); };
}

// Recover source offsets from the rendered text leaves. KaTeX's visual and MathML trees
// share one source annotation, which is represented once, even for a partial formula selection.
function quotedSource(root: HTMLElement, body: string, selected: Range) {
  let cursor = 0;
  let from = Infinity;
  let to = -1;
  function visit(node: Node) {
    if(node instanceof HTMLElement && node.hasAttribute("data-inquiry"))return;
    if(node instanceof HTMLElement && node.dataset.equationStart!==undefined){
      const start=Number(node.dataset.equationStart),end=Number(node.dataset.equationEnd);
      cursor=end;
      if(selected.intersectsNode(node)){from=Math.min(from,start);to=Math.max(to,end);}
      return;
    }
    const formula = node instanceof Element && node.classList.contains("katex");
    if (!formula && node.nodeType !== Node.TEXT_NODE) {
      node.childNodes.forEach(visit);
      return;
    }
    const text = formula ? (node as Element).querySelector('annotation[encoding="application/x-tex"]')?.textContent : node.textContent;
    if (!text?.trim()) return;
    const index = body.indexOf(text, cursor);
    if (index < 0) return;
    cursor = index + text.length;
    if (!selected.intersectsNode(node)) return;
    let start = index + (node === selected.startContainer ? selected.startOffset : 0);
    let end = index + (node === selected.endContainer ? selected.endOffset : text.length);
    if (formula) {
      while (start > 0 && body[start - 1] === "$") start--;
      while (end < body.length && body[end] === "$") end++;
    }
    if (end > start) { from = Math.min(from, start); to = Math.max(to, end); }
  }
  visit(root);
  // Literal selections cover cases such as browser-normalized entities inside rich Markdown.
  const plain = root.querySelector("[data-inquiry]") ? "" : selected.toString().trim();
  const source = to > from ? body.slice(from,to) : body.includes(plain) && plain ? plain : "";
  const quote=source.trim();
  return {quote,at:to>from ? from+source.indexOf(quote) : undefined};
}

export function ConceptReading({plan,citation,inquiry,read,onRead,onRecall,onAsk,footer,label="概念介绍"}:{
  plan: Pick<ConceptPlan,"sections">; read?: boolean; onRead?: () => void; onRecall?: () => void;
  footer?: ReactNode; label?: string; inquiry?:InlineDiscussion; citation?:FormulaReference;
  onAsk: (passage: Passage | null) => void;
}) {
  const area = useRef<HTMLElement>(null);
  const origin=useRef<{sectionId:string;start:number;end:number}|null>(null);
  const [inline,setInline]=useState<InlineTarget>();
  const closeInline=useCallback(()=>setInline(undefined),[]);
  function moveToSidebar(target:InlineTarget,draft?:string) {
    if(!inquiry || inquiry.sidebarBusy)return;
    if(draft!==undefined)rememberPosition("side");
    inquiry.show(target.passage,draft,question=>{
      if(!area.current?.contains(target.node))return false;
      rememberPosition("below");
      setInline({...target,draft:question});
      return true;
    },!!target.text);
    closeInline();
  }
  const [warning,setWarning]=useState("");
  // KaTeX builds two parallel trees. Only the outer equation participates in focus and numbering.
  useLayoutEffect(()=>{
    const root=area.current;
    if(!root)return;
    origin.current=null;
    let number=0;
    const expressions: HTMLElement[] = [];
    for(const el of root.querySelectorAll<HTMLElement>("[data-concept-body]")){
      const section=plan.sections.find(s=>s.id===el.dataset.conceptBody);
      if(!section)continue;
      const ranges=mathRanges(section.body);
      let next=0;
      for(const math of el.querySelectorAll<HTMLElement>(".katex")){
        if(math.closest("[data-inquiry]"))continue;
        const formula=math.closest<HTMLElement>(".katex-display")??math;
        if(formula===math)expressions.push(math);
        const tex=math.querySelector("annotation")?.textContent?.trim();
        if(!tex || formula.closest("a"))continue;
        const index=ranges.findIndex((item,i)=>i>=next && item.tex.replace(/\s+/g," ")===tex.replace(/\s+/g," "));
        if(index<0)continue;
        const {start,end}=ranges[index];
        next=index+1;
        formula.dataset.equationStart=String(start);
        formula.dataset.equationEnd=String(end);
        const label=formula!==math ? "公式 "+(++number) : "行内公式";
        if(formula!==math)formula.dataset.number=String(number);
        formula.setAttribute("role","button");
        formula.tabIndex=0;
        formula.setAttribute("aria-label","追问"+label+" "+tex);
        formula.setAttribute("aria-description","点击追问，按住 Shift 点另一条公式可连续引用");
      }
    }
    return fitInlineMath(expressions);
  },[plan.sections]);
  useLayoutEffect(()=>{
    const root=area.current;
    if(!root)return;
    for(const el of root.querySelectorAll<HTMLElement>("[data-quoted]"))delete el.dataset.quoted;
    if(!citation)return;
    const positions=new Set(citation.targets.map(target=>target.sectionId+"@"+target.start));
    for(const section of root.querySelectorAll<HTMLElement>("[data-concept-body]")){
      for(const math of section.querySelectorAll<HTMLElement>("[data-equation-start]")){
        if(positions.has(section.dataset.conceptBody+"@"+math.dataset.equationStart))math.dataset.quoted="true";
      }
    }
  },[citation,plan.sections]);
  const [selection,setSelection] = useState<QuotePopover | null>(null);
  useEffect(() => {
    let pending = 0;
    function position() {
      const root = area.current;
      const selection = window.getSelection();
      if (!root || !selection || !selection.rangeCount || selection.isCollapsed) { setSelection(null); return; }
      const range = selection.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) { setSelection(null); return; }
      const bodies=[...root.querySelectorAll<HTMLElement>("[data-concept-body]")].filter(el=>range.intersectsNode(el));
      const node=bodies.flatMap(el=>[...el.querySelectorAll<HTMLElement>(".markdown-view > *")])
        .findLast(block=>!block.closest("[data-inquiry]") && range.intersectsNode(block));
      if(!node){setSelection(null);return;}
      const pieces=bodies.map(el=>quotedSource(el,plan.sections.find(s=>s.id===el.dataset.conceptBody)!.body,range));
      const first=pieces.findIndex(piece=>piece.quote);
      const sectionId=bodies[first]?.dataset.conceptBody;
      const quote=pieces.map(piece=>piece.quote).filter(Boolean).join("\n\n");
      const bounding = range.getBoundingClientRect();
      if (!sectionId || !quote || (!bounding.height && !bounding.width) || bounding.bottom < 0 || bounding.top > innerHeight) { setSelection(null); return; }
      const left = Math.max(9, Math.min(innerWidth - 119, bounding.left + bounding.width / 2 - 50));
      const top = bounding.top > 124 ? bounding.top - 48 : Math.min(innerHeight - 52, bounding.bottom + 6);
      setSelection({passage:{sectionId,quote,at:pieces[first].at},node,left,top});
    }
    function queue() { cancelAnimationFrame(pending); pending = requestAnimationFrame(position); }
    function onScroll() {
      if (window.getSelection()?.isCollapsed === false) queue();
    }
    function dismiss(e: globalThis.KeyboardEvent) { if (e.key === "Escape") setSelection(null); }
    document.addEventListener("selectionchange",queue);
    document.addEventListener("pointerup",queue);
    document.addEventListener("touchend",queue);
    window.addEventListener("scroll",onScroll,true);
    window.addEventListener("resize",queue);
    document.addEventListener("keydown",dismiss);
    return () => {
      cancelAnimationFrame(pending);
      document.removeEventListener("selectionchange",queue);
      document.removeEventListener("pointerup",queue);
      document.removeEventListener("touchend",queue);
      window.removeEventListener("scroll",onScroll,true);
      window.removeEventListener("resize",queue);
      document.removeEventListener("keydown",dismiss);
    };
  },[plan]);
  const attach = (passage: Passage,node?:HTMLElement,text=true) => {
    if(passage.quote.length>quoteLimit){setWarning("选段超过 6000 字，请缩短后再试。");setSelection(null);return;}
    setWarning("");
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    const section=plan.sections.find(item=>item.id===passage.sectionId);
    if(inquiry && section && node && area.current?.contains(node)){
      const target={node,passage,body:section.body,text};
      if(prefersSidebar() && !inquiry.sidebarBusy)moveToSidebar(target);
      else setInline(active=>!text && active?.node===node && active.passage.quote===passage.quote ? undefined : target);
      return;
    }
    closeInline();
    onAsk(passage);
  };
  function citeFormula(target:EventTarget,extend:boolean){
    const node=target instanceof Element && target.closest<HTMLElement>("[data-equation-start]");
    if(!node)return false;
    const sectionId=node.closest<HTMLElement>("[data-concept-body]")?.dataset.conceptBody;
    const section=plan.sections.find(s=>s.id===sectionId);
    if(!section || !sectionId)return false;
    const current={sectionId,start:Number(node.dataset.equationStart),end:Number(node.dataset.equationEnd)};
    const previous=origin.current;
    const left=extend && previous ? plan.sections.findIndex(s=>s.id===previous.sectionId) : -1;
    const right=plan.sections.indexOf(section);
    if(!previous || left<0){
      origin.current=current;
      const passage={sectionId,quote:section.body.slice(current.start,current.end),at:current.start};
      attach(passage,node,false);
    }else if(left===right){
      const start=Math.min(previous.start,current.start);
      const end=Math.max(previous.end,current.end);
      attach({sectionId,quote:section.body.slice(start,end),at:start},node,false);
    }else{
      const first=left<right ? previous : current;
      const last=left<right ? current : previous;
      const sections=plan.sections.slice(Math.min(left,right),Math.max(left,right)+1);
      const quote=sections.map((item,i)=>item.body.slice(i===0?first.start:0,i===sections.length-1?last.end:undefined)).join("\n\n");
      attach({sectionId:first.sectionId,quote,at:first.start},node,false);
    }
    return true;
  }
  function keyboardSelect(e: KeyboardEvent<HTMLDivElement>) {
    if((e.key==="Enter" || e.key===" ") && citeFormula(e.target,e.shiftKey)){e.preventDefault();return;}
    const root = e.currentTarget;
    if (e.target !== root) return;
    if (e.key === "Enter" && selection) { e.preventDefault();attach(selection.passage,selection.node);return; }
    if (!e.shiftKey || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) return;
    const sel = window.getSelection();
    if (!sel || typeof sel.modify !== "function") return;
    if (!sel.rangeCount || !sel.anchorNode || !root.contains(sel.anchorNode)) {
      const text = document.createTreeWalker(root,NodeFilter.SHOW_TEXT).nextNode();
      if (!text) return;
      sel.collapse(text,0);
    }
    e.preventDefault();
    const backward = e.key === "ArrowLeft" || e.key === "ArrowUp";
    sel.modify("extend",backward ? "backward" : "forward", /Up|Down/.test(e.key) ? "line" : e.altKey || e.ctrlKey ? "word" : "character");
  }

  return <article className="cx-reading" ref={area} aria-label={label}>
    {plan.sections.map((section,i) => <section className="cx-passage" key={section.id} aria-labelledby={`cx-section-${i}`}>
      <div className="cx-section-heading"><h2 id={`cx-section-${i}`}><InlineMath text={section.title}/></h2>
        <button type="button" className="cx-quiet cx-cite" onClick={event=>{
          const node=event.currentTarget.closest(".cx-passage")?.querySelector<HTMLElement>(".cx-prose > .markdown-view")?.lastElementChild;
          const block=node?.hasAttribute("data-inquiry") ? node.previousElementSibling : node;
          attach({sectionId:section.id,quote:section.body.trim(),at:section.body.indexOf(section.body.trim())},block instanceof HTMLElement ? block : undefined);
        }} aria-label={`引用本段：${section.title}`}><Quote size={15} aria-hidden="true"/>引用本段</button>
      </div>
      <div className="cx-prose" data-concept-body={section.id} tabIndex={0} aria-label={`${section.title}正文`} onKeyDown={keyboardSelect}
        onMouseDown={e=>{if(e.shiftKey && (e.target as Element).closest("[data-equation-start]"))e.preventDefault();}}
        onClick={e=>{if(e.shiftKey || !window.getSelection()?.toString())citeFormula(e.target,e.shiftKey);}}>
        <MarkdownView source={section.body}/>
      </div>
    </section>)}
    {inquiry && inline && plan.sections.some(section=>section.id===inline.passage.sectionId && section.body===inline.body) &&
      <FormulaInquiry key={JSON.stringify(inline.passage)} target={inline} inquiry={inquiry} close={closeInline} moveToSidebar={draft=>moveToSidebar(inline,draft)}/>}
    {warning && <p role="alert">{warning}</p>}
    {selection && <button type="button" className="cx-selection-action" aria-label="引用选中内容问 AI" style={{left:selection.left,top:selection.top}} onPointerDown={e=>e.preventDefault()} onMouseDown={e=>e.preventDefault()} onClick={()=>attach(selection.passage,selection.node)}><MessageCircleMore size={15} aria-hidden="true"/>问 AI</button>}
    {footer ?? <div className="cx-reading-end"><button type="button" className="cx-quiet" disabled={read} onClick={onRead}><BookOpenCheck size={17} aria-hidden="true"/>{read ? "已记为读过" : "标记已读"}</button>
      {onRecall && <button className="cx-action" type="button" onClick={onRecall}>自己复述 <ArrowRight size={16} aria-hidden="true"/></button>}</div>}
  </article>;
}
