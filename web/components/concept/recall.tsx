import { useRef, useState, type ReactNode } from "react";
import { markdownBlocks } from "@/components/writing/blocks";
import { ArrowLeft, Check, CircleCheck, ListChecks, LoaderCircle, PencilLine } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { MarkdownEditor } from "@/components/writing/markdown-editor";
import type { Assessment } from "./store";

interface RecallProps {
  value: string;
  result: Assessment | null;
  busy: boolean;
  error: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onEdit: () => void;
  onRead?: () => void;
}

function ReviewedText({ result, selected, onSelect }: {result: Assessment; selected: number; onSelect: (n: number) => void}) {
  // A quotation can span paragraphs. Keep it in one piece so its note has one exact target.
  const starts = markdownBlocks(result.text).map(block => block.start).filter(start =>
    start < result.text.length && !result.annotations.some(note => note.start < start && start < note.end));
  return <div className="cx-marked-text" aria-label="提交的复述原文">{starts.map((start, block) => {
    const end = starts[block + 1] ?? result.text.length;
    const first = result.annotations.findIndex(note => note.start >= start && note.start < end);
    if (first < 0) return <MarkdownView key={start} source={result.text.slice(start,end)}/>;

    const pieces: ReactNode[] = [];
    let cursor = start;
    for (let index = first; index < result.annotations.length; index++) {
      const note = result.annotations[index];
      if (note.start >= end) break;
      pieces.push(result.text.slice(cursor,note.start),
        <mark key={index} data-current={selected === index} id={`cx-mark-${index}`} tabIndex={0} role="button"
          title={`查看批注 ${index + 1}`} aria-label={`批注 ${index + 1}，${note.quote}`}
          onClick={() => onSelect(index)} onKeyDown={event => {
            if (event.key === "Enter" || event.key === " ") {event.preventDefault(); onSelect(index);}
          }}>{note.quote}</mark>);
      cursor = note.end;
    }
    return <div key={start} className="cx-quoted-source">{pieces}{result.text.slice(cursor,end)}</div>;
  })}</div>;
}
function FeedbackSheet({result,onEdit,onRead}:{result: Assessment;onEdit: () => void;onRead?: () => void}) {
  const [selected,setSelected] = useState(-1);
  const sheet = useRef<HTMLDivElement>(null);
  function locate(index: number, anchor: "mark" | "note") {
    setSelected(index);
    const element = sheet.current?.querySelector<HTMLElement>(`#cx-${anchor}-${index}`);
    element?.focus({preventScroll:true});
    element?.scrollIntoView({block:"nearest",behavior:"instant"});
  }
  return <div className="cx-graded wb-study-content" ref={sheet}>
    <section className="cx-submission" aria-labelledby="cx-submission-heading">
      <div className="cx-section-heading"><h2 id="cx-submission-heading">我的复述</h2><button type="button" className="cx-quiet" onClick={onEdit}><PencilLine size={15} aria-hidden="true"/>重新编辑</button></div>
      {result.annotations.length > 0 ? <ReviewedText result={result} selected={selected} onSelect={index=>locate(index,"note")}/> : <div className="cx-prose"><MarkdownView source={result.text}/></div>}
    </section>
    <aside className="cx-feedback wb-study-feedback" data-passed={result.passed} aria-label="本次复述批注" aria-live="polite">
      <div className="cx-feedback-title">{result.passed ? <CircleCheck size={20} aria-hidden="true"/> : <ListChecks size={20} aria-hidden="true"/>}<h2>{result.passed ? "复述通过" : "复述批注"}</h2></div>
      <MarkdownView className="cx-feedback-summary" source={result.summary}/>
      {result.annotations.length > 0 && <ol className="cx-notes">{result.annotations.map((note,index)=><li key={`${note.start}-${note.end}`} data-current={selected===index}>
        <button id={`cx-note-${index}`} className="cx-note" type="button" onClick={()=>locate(index,"mark")} aria-label={`定位批注 ${index + 1} 的原句`}><span className="cx-note-index">{index+1}</span><q>{note.quote}</q></button>
        <MarkdownView source={note.comment}/>
      </li>)}</ol>}
      {result.missing.length > 0 && <div className="cx-missing"><h3>可以补上的要点</h3><ul>{result.missing.map((item,i)=><li key={i}><MarkdownView source={item}/></li>)}</ul></div>}
      {onRead && <button type="button" className="cx-quiet" onClick={onRead}><ArrowLeft size={15} aria-hidden="true"/>回看介绍</button>}
    </aside>
  </div>;
}

export function ConceptRecall({value,result,busy,error,onChange,onSubmit,onEdit,onRead}:RecallProps) {
  if (result) return <FeedbackSheet result={result} onEdit={onEdit} onRead={onRead}/>;
  return <section className="cx-recall wb-study-content" aria-labelledby="cx-recall-heading">
    <h2 id="cx-recall-heading" className={onRead ? undefined : "wb-visually-hidden"}>自己复述</h2>
    <p className="cx-instruction">用自己的话讲清概念、适用条件，再举个例子。</p>
    <MarkdownEditor id="cx-recall-input" label="我的复述" value={value} onChange={onChange} onSubmit={onSubmit} maxLength={6000} placeholder="我对这个概念的理解是…"/>
    {error && <p className="cx-error" role="alert">{error}</p>}
    <div className="cx-recall-tools"><span className="cx-counter">{value.length} / 6000</span><button type="button" className="cx-action" disabled={busy || !value.trim()}
      onMouseDown={event => {
        // Live source collapses on blur. Keep the submit target under the pointer until click.
        if (event.button === 0 && document.activeElement?.id === "cx-recall-input") event.preventDefault();
      }} onClick={onSubmit}>
      {busy ? <LoaderCircle className="cx-spin" size={16} aria-hidden="true"/> : <Check size={16} aria-hidden="true"/>}{busy ? "正在核对…" : "完成"}
    </button></div>
  </section>;
}
