import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { ArrowRight, BookOpenCheck, MessageCircleMore, Quote } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import type { ConceptPlan } from "@/lib/whyboard/types";
import type { Passage } from "./store";

const quoteLimit = 1200;
type QuotePopover = { passage: Passage; left: number; top: number };

// Recover source offsets from the rendered text leaves. KaTeX's visual and MathML trees
// share one source annotation, which is represented once, even for a partial formula selection.
function quotedSource(root: HTMLElement, body: string, selected: Range) {
  let cursor = 0;
  let from = Infinity;
  let to = -1;
  function visit(node: Node) {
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
  const plain = selected.toString().trim();
  const source = to > from ? body.slice(from,to) : body.includes(plain) && plain ? plain : body;
  return source.trim().slice(0, quoteLimit);
}

export function ConceptReading({plan,read,onRead,onRecall,onAsk}:{
  plan: ConceptPlan; read: boolean; onRead: () => void; onRecall: () => void;
  onAsk: (passage: Passage | null) => void;
}) {
  const area = useRef<HTMLElement>(null);
  const [selection,setSelection] = useState<QuotePopover | null>(null);
  useEffect(() => {
    let pending = 0;
    function position() {
      const root = area.current;
      const selection = window.getSelection();
      if (!root || !selection || !selection.rangeCount || selection.isCollapsed) { setSelection(null); return; }
      const range = selection.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) { setSelection(null); return; }
      const first = [...root.querySelectorAll<HTMLElement>("[data-concept-body]")].find(el => range.intersectsNode(el));
      const section = plan.sections.find(s => s.id === first?.dataset.conceptBody);
      if (!first || !section) { setSelection(null); return; }
      const quote = quotedSource(first,section.body,range);
      const bounding = range.getBoundingClientRect();
      if (!quote || (!bounding.height && !bounding.width) || bounding.bottom < 0 || bounding.top > innerHeight) { setSelection(null); return; }
      // For multi-section drags, the popup and citation begin with the first selected section.
      const left = Math.max(9, Math.min(innerWidth - 119, bounding.left + bounding.width / 2 - 50));
      const top = bounding.top > 124 ? bounding.top - 48 : Math.min(innerHeight - 52, bounding.bottom + 6);
      setSelection({passage:{sectionId:section.id,quote},left,top});
    }
    function queue() { cancelAnimationFrame(pending); pending = requestAnimationFrame(position); }
    function dismiss(e: globalThis.KeyboardEvent) { if (e.key === "Escape") setSelection(null); }
    document.addEventListener("selectionchange",queue);
    document.addEventListener("pointerup",queue);
    document.addEventListener("touchend",queue);
    window.addEventListener("scroll",queue,true);
    window.addEventListener("resize",queue);
    document.addEventListener("keydown",dismiss);
    return () => {
      cancelAnimationFrame(pending);
      document.removeEventListener("selectionchange",queue);
      document.removeEventListener("pointerup",queue);
      document.removeEventListener("touchend",queue);
      window.removeEventListener("scroll",queue,true);
      window.removeEventListener("resize",queue);
      document.removeEventListener("keydown",dismiss);
    };
  },[plan]);
  const attach = (passage: Passage) => {
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    onAsk(passage);
  };
  function keyboardSelect(e: KeyboardEvent<HTMLDivElement>) {
    const root = e.currentTarget;
    if (e.target !== root) return;
    if (e.key === "Enter" && selection) { e.preventDefault();attach(selection.passage);return; }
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

  return <article className="cx-reading" ref={area} aria-label="概念介绍">
    {plan.sections.map((section,i) => <section className="cx-passage" key={section.id} aria-labelledby={`cx-section-${i}`}>
      <div className="cx-section-heading"><h2 id={`cx-section-${i}`}>{section.title}</h2>
        <button type="button" className="cx-quiet cx-cite" onClick={() => attach({sectionId:section.id,quote:section.body.trim().slice(0,quoteLimit)})} aria-label={`引用本段：${section.title}`}><Quote size={15} aria-hidden="true"/>引用本段</button>
      </div>
      <div className="cx-prose" data-concept-body={section.id} tabIndex={0} aria-label={`${section.title}正文`} onKeyDown={keyboardSelect}>
        <MarkdownView source={section.body}/>
      </div>
    </section>)}
    {selection && <button type="button" className="cx-selection-action" style={{left:selection.left,top:selection.top}} onPointerDown={e=>e.preventDefault()} onMouseDown={e=>e.preventDefault()} onClick={()=>attach(selection.passage)}><MessageCircleMore size={15} aria-hidden="true"/>问 AI</button>}
    <div className="cx-reading-end"><button type="button" className="cx-quiet" disabled={read} onClick={onRead}><BookOpenCheck size={17} aria-hidden="true"/>{read ? "已记为读过" : "标记已读"}</button>
      <button className="cx-action" type="button" onClick={onRecall}>自己复述 <ArrowRight size={16} aria-hidden="true"/></button></div>
  </article>;
}
