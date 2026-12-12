import { useRef, useState, useEffect } from "react";
import type { PointerEvent } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, Brain, Check, CircleDot, GitBranch, GitMerge, Hand, Lightbulb, Link2, PencilLine } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { getTopic } from "@/lib/knowledge-atlas/topics";
import type { Plan, Step } from "@/lib/whyboard/types";
import { conclusionFor } from "./guidance";
import { stepNumber, type DeskMode, type DeskState } from "./state";

type Props = { state: DeskState; current: number; answer: boolean; onMode: (mode: DeskMode) => void; onPeek: (step: Step, number: number) => void; onAnswer: () => void };

type NodeProps = { step: Step; number: number; done: boolean; current: boolean; featured: boolean; reveal: boolean; canPeek: boolean; onPeek: () => void };
function PathNode({step, number, done, current, featured, reveal, canPeek,onPeek}: NodeProps) {
  const [peeking, setPeeking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{x:number; y:number} | null>(null);
  function release() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
    setPeeking(false);
  }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  function begin(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    release();
    start.current = {x:event.clientX, y:event.clientY};
    event.currentTarget.setPointerCapture(event.pointerId);
    timer.current = setTimeout(() => { setPeeking(true); onPeek(); }, 360);
  }
  const shown = reveal || (canPeek && peeking);
  return <div className="wd-node" data-current={current} data-done={done} data-featured={featured} data-shown={shown} aria-current={current ? "step" : undefined}>
    <div className="wd-node-label"><span className="wd-num">{stepNumber(number)}</span>
      {shown ? <div className="wd-node-result" id={`wd-result-${number}`} aria-live={peeking ? "polite" : undefined}><MarkdownView source={conclusionFor(step)}/></div>
        : <span>{current ? "正在推导" : "待推导"}</span>}
      {done ? <Check size={14} aria-label="已完成"/> : current && <CircleDot size={13} aria-hidden="true"/>}</div>
    {canPeek && <button type="button" className="wd-node-peek" aria-label={`第 ${number} 步，长按或按住空格查看子结论`} aria-describedby={shown ? `wd-result-${number}` : undefined}
      onPointerDown={begin} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
      onPointerMove={event => { const origin = start.current; if (origin && Math.hypot(event.clientX-origin.x, event.clientY-origin.y)>14) release(); }}
      onContextMenu={event=>event.preventDefault()} onKeyDown={event=>{ if (event.key === " ") {event.preventDefault();if (!event.repeat) {setPeeking(true);onPeek();}} }}
      onKeyUp={event=>{if (event.key === " ") {event.preventDefault();release();}}}><Hand size={13} aria-hidden="true"/>长按看子结论</button>}
  </div>;
}

function RelatedTopics({plan,rootId}:{plan:Plan;rootId:string}) {
  const topic = getTopic(rootId.split(":")[0]) ?? getTopic(plan.title);
  const links = (plan as Plan & {links?:string[]}).links;
  const labels = Array.isArray(links) && links.length ? links : topic ? [...topic.parentIds,...topic.relatedIds] : [];
  const seen = new Set<string>();
  const tags = labels.flatMap(label => {
    if (typeof label !== "string" || !label.trim()) return [];
    const match = getTopic(label.trim());
    const title = match?.title ?? label.trim();
    if (seen.has(title)) return [];
    seen.add(title);
    return [{title,id:match?.id}];
  });
  if (!tags.length) return null;
  return <div className="wd-related"><h3><Link2 size={14} aria-hidden="true"/>相关知识</h3><ul>{tags.map(tag=><li key={tag.title}>
    {tag.id ? <Link href={`/map?topic=${encodeURIComponent(tag.id)}`}>{tag.title}</Link> : <span>{tag.title}</span>}
  </li>)}</ul></div>;
}

export function DerivationPath({state, current, answer, onMode, onPeek, onAnswer}: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const {plan, proofs, branches, mode} = state;
  const focusIndex = mode === "hint" && current >= 0 ? current : current < 0 ? plan.steps.length-1 : Math.max(0, current-1);
  useEffect(() => {
    const box=frame.current;
    const node = box?.querySelector<HTMLElement>("[data-follow='true']");
    if (!box || !node || answer) return;
    const top = node.getBoundingClientRect().top-box.getBoundingClientRect().top+box.scrollTop-(box.clientHeight-node.offsetHeight)*.45;
    box.scrollTo({top,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  },[focusIndex, plan.id, mode, answer]);
  return <aside className="wd-rail" aria-label="推导路径">
    <div className="wd-section-head"><h2>推导路径</h2></div>
    <div className="wd-modes" role="group" aria-label="路径显示模式">
      <button type="button" aria-pressed={mode==="think"} disabled={answer} onClick={()=>onMode("think")}><Brain size={15} aria-hidden="true"/>思考模式</button>
      <button type="button" aria-pressed={mode==="hint"} disabled={answer} onClick={()=>onMode("hint")}><Lightbulb size={15} aria-hidden="true"/>提示模式</button>
    </div>
    <div className="wd-path-frame" ref={frame} data-reading={answer}><ol className="wd-path-list">
      {plan.steps.map((step, i)=>{
        const done = Boolean(proofs[step.id]);
        const active = i === current;
        const branch = branches.findLast(item=>item.firstId===step.id);
        const merge = branches.some(item=>item.rejoinId===step.id);
        const detour = branches.some(item=>{
          const from = plan.steps.findIndex(s=>s.id===item.firstId);
          const to = plan.steps.findIndex(s=>s.id===item.rejoinId);
          return from>=0 && i>=from && (to<0 || i<to);
        });
        return <li className="wd-path-stop" key={step.id} data-follow={i === focusIndex} data-done={done} data-detour={detour} data-merge={merge}>
          {branch && <span className="wd-connection"><GitBranch size={13} aria-hidden="true"/>分支路径</span>}
          {merge && (answer || done) && <span className="wd-connection"><GitMerge size={13} aria-hidden="true"/>{done ? "已汇合" : "汇合点"}</span>}
          <PathNode key={`${step.id}-${mode}-${answer}`} step={step} number={i+1} done={done} current={active} featured={i===focusIndex}
            reveal={done || answer || (active && mode === "hint")} canPeek={active && mode === "think" && !answer} onPeek={()=>onPeek(step,i+1)}/>
          {branch && answer && branch.original.length>0 && <div className="wd-original"><span>原路径</span><ol>{branch.original.map(s=><li key={s.id}><MarkdownView source={conclusionFor(s)}/></li>)}</ol></div>}
        </li>;
      })}
    </ol></div>
    <button type="button" className="wd-answer-toggle" aria-expanded={answer} onClick={onAnswer}>{answer ? <PencilLine size={16}/> : <BookOpen size={16}/>}<span>{answer ? "返回逐步推导" : "查看完整答案"}</span><ArrowRight className="wd-answer-arrow" size={16} aria-hidden="true"/></button>
    <RelatedTopics plan={plan} rootId={state.rootId}/>
  </aside>;
}
