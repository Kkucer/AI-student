"use client";

import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { liveMathSource, mathRanges } from "@/lib/markdown-math";
import type { KeyboardEvent, Ref } from "react";
import { Code2, TextCursorInput } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { blockAt, markdownBlocks, replaceBlock, type BlockRange } from "./blocks";
import { revealSelection } from "./reveal-selection";
import "./editor.css";

export type MarkdownEditorMode = "source" | "live";
export type EditorHandle = {
  select: (start:number,end?:number) => void;
  wrapFormula: () => void;
};
type Change = {caret:number;inputType?:string;composing?:boolean};
export type MarkdownEditorProps = {
  ref?: Ref<EditorHandle>;
  value: string;
  onChange: (value: string, change:Change) => void;
  label: string;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  onSubmit?: () => void;
  mode?: MarkdownEditorMode;
  onModeChange?: (mode: MarkdownEditorMode) => void;
};

const modeKey = "whyboard:writing-mode:v1";
const modeEvent = "whyboard-writing-mode";
let fallbackMode: MarkdownEditorMode = "live";
function readMode(): MarkdownEditorMode {
  try { return localStorage.getItem(modeKey) === "source" ? "source" : "live"; }
  catch { return fallbackMode; }
}
function listenMode(listener: () => void) {
  window.addEventListener(modeEvent, listener);
  window.addEventListener("storage", listener);
  return () => { window.removeEventListener(modeEvent, listener); window.removeEventListener("storage", listener); };
}
function rememberMode(next: MarkdownEditorMode) {
  fallbackMode = next;
  try { localStorage.setItem(modeKey, next); } catch { /* The in-memory preference covers this tab. */ }
  window.dispatchEvent(new Event(modeEvent));
}
const initialMode = (): MarkdownEditorMode => "live";
type Selection = { start: number; end: number };
type Revision = { value: string; caret: number };

function fitText(element:HTMLTextAreaElement){
  element.style.height="auto";
  element.style.height=`${element.scrollHeight + element.offsetHeight-element.clientHeight}px`;
}

export function MarkdownEditor({ ref, value, onChange, label, id, placeholder = "在这里书写…", disabled = false, maxLength, onSubmit, mode, onModeChange }: MarkdownEditorProps) {
  const generatedId = useId();
  const fieldId = id ?? `wb-editor-${generatedId}`;
  const preferred = useSyncExternalStore(listenMode, readMode, initialMode);
  const live = (mode ?? preferred) === "live";
  const [anchor, setAnchor] = useState<number | null>(null);
  const [composition, setComposition] = useState<BlockRange | null>(null);
  const composing = useRef(false);
  const pressed=useRef(false);
  const collapse=useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<Selection | null>(null);
  const caret = useRef<Selection>({start:value.length,end:value.length});
  const [selectionTicket,selectAgain]=useState(0);
  const [formula,setFormula]=useState<BlockRange|null>(null);
  const [wide,setWide]=useState<BlockRange|null>(null);
  const undo = useRef<Revision[]>([]);
  const redo = useRef<Revision[]>([]);
  const blocks = useMemo(() => markdownBlocks(value), [value]);
  const editing = !live || anchor !== null || !value.trim();
  const active = blockAt(blocks, anchor ?? 0);
  const scope = !live ? { start: 0, end: value.length } : composition ?? formula ?? wide ?? blocks[active];
  const visibleSource = value.slice(scope.start, scope.end);
  const preview = live && formula ? blocks[active] : scope;
  const compiledSource=live && editing ? liveMathSource(value.slice(preview.start,preview.end)) : "";

  // Collapsing a long source block on pointer-down moves the control being
  // clicked. Wait for release so the first click on a button below still lands.
  useEffect(()=>{
    if(!live || !editing)return;
    let frame=0;
    const down=()=>{pressed.current=true;};
    const release=()=>{
      pressed.current=false;
      if(!collapse.current)return;
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        if(collapse.current && field.current!==document.activeElement){
          setAnchor(null);setFormula(null);setWide(null);
        }
        collapse.current=false;
      });
    };
    document.addEventListener("pointerdown",down,true);
    document.addEventListener("pointerup",release,true);
    document.addEventListener("pointercancel",release,true);
    window.addEventListener("blur",release);
    return ()=>{
      cancelAnimationFrame(frame);
      pressed.current=false;collapse.current=false;
      document.removeEventListener("pointerdown",down,true);
      document.removeEventListener("pointerup",release,true);
      document.removeEventListener("pointercancel",release,true);
      window.removeEventListener("blur",release);
    };
  },[editing,live]);

  // Native selection offsets are local to the textarea. Preserve absolute offsets
  // when a new paragraph is inserted, pasted or selected via the keyboard.
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    fitText(element);
    const target = pending.current;
    if (target) {
      pending.current = null;
      caret.current = target;
      element.focus({ preventScroll: true });
      element.setSelectionRange(Math.max(0, target.start - scope.start), Math.max(0, target.end - scope.start));
      if(target.start!==target.end)revealSelection(element,Math.max(0,target.start-scope.start));
    }
  }, [anchor, live, scope.start, scope.end, visibleSource, selectionTicket]);

  // Reflow long lines when the adjacent lesson opens or closes, even if the
  // text and viewport have not changed. Ignore our own height adjustments.
  useLayoutEffect(()=>{
    const element=field.current;
    if(!element || !editing)return;
    let width=element.clientWidth;
    const observer=new ResizeObserver(()=>{
      if(element.clientWidth===width)return;
      width=element.clientWidth;
      if(width)fitText(element);
    });
    observer.observe(element);
    return ()=>observer.disconnect();
  },[editing]);

  const selectAt = (position: number, end = position) => {
    pending.current = { start: position, end };
    setAnchor(position);
    selectAgain(n=>n+1);
  };
  function selectRange(start:number,end=start) {
    if(disabled)return;
    setFormula(null);
    const first=blocks[blockAt(blocks,start)];
    const last=blocks[blockAt(blocks,Math.max(start,end-1))];
    setWide(first!==last ? {start:first.start,end:last.end} : null);
    selectAt(start,end);
  }
  useImperativeHandle(ref,()=>({
    select(start,end){
      selectRange(start,end);
      requestAnimationFrame(()=>field.current?.scrollIntoView({block:"nearest"}));
    },
    wrapFormula(){
      if(disabled || (maxLength!==undefined && value.length+2>maxLength))return;
      const {start,end}=caret.current;
      remember(start);
      const next=value.slice(0,start)+"$"+value.slice(start,end)+"$"+value.slice(end);
      selectRange(start+1,end+1);
      onChange(next,{caret:end+1,inputType:"insertText"});
    },
  }));
  // The accessible block button overlays the rendered Markdown. Hit-test below it
  // to locate the exact formula, including the second copy of a repeated formula.
  function formulaAt(node:HTMLElement,x:number,y:number,block:BlockRange){
    const hit=document.elementsFromPoint(x,y).find(el=>node.contains(el) && el.closest(".katex"));
    const formula=hit?.closest<HTMLElement>(".katex");
    if(!formula)return false;
    const index=[...node.querySelectorAll<HTMLElement>(".katex")].indexOf(formula);
    const source=value.slice(block.start,block.end);
    const range=mathRanges(source)[index];
    if(!range)return false;
    const offset=source.indexOf(range.tex,range.start);
    if(offset<range.start || offset>=range.end)return false;
    setWide(null);
    setFormula({start:block.start+range.start,end:block.start+range.end});
    selectAt(block.start+offset,block.start+offset+range.tex.length);
    return true;
  }
  const selectBlock = (range: BlockRange) => {
    if (disabled) return;
    const contentEnd = range.start + value.slice(range.start, range.end).trimEnd().length;
    // A caret at an inter-block boundary belongs to the following block.
    selectRange(contentEnd < range.end || range.end === value.length ? contentEnd : range.end - 1);
  };
  function switchMode(next: MarkdownEditorMode) {
    if (disabled || (next === "live") === live) return;
    if (!mode) rememberMode(next);
    onModeChange?.(next);
    setFormula(null);
    setWide(null);
    setComposition(null);
    setAnchor(null);
  }
  function remember(caret: number) {
    undo.current.push({ value, caret });
    if (undo.current.length > 80) undo.current.shift();
    redo.current = [];
  }
  function changed(input: HTMLTextAreaElement,native: InputEvent) {
    const edit = replaceBlock(value, scope, input.value, maxLength);
    const start = scope.start + Math.min(input.selectionStart, edit.entered.length);
    const end = scope.start + Math.min(input.selectionEnd, edit.entered.length);
    caret.current={start,end};
    if(wide)setWide(null);
    if (!composing.current) remember(Math.min(start, scope.end));
    if (composing.current && live) setComposition({ start: scope.start, end: scope.start + edit.entered.length });
    // Within the same paragraph the native selection, including IME underlines,
    // stays untouched. Only remap after the raw textarea's range changes.
    if(formula){
      const segment=mathRanges(edit.entered)[0];
      if(composing.current || (segment && segment.start===0 && segment.end===edit.entered.length)){
        setFormula({start:scope.start,end:scope.start+edit.entered.length});
      }else{
        setFormula(null);
        pending.current={start,end};
      }
    }else if (!composing.current && live) {
      const ranges = markdownBlocks(edit.value);
      if (ranges[blockAt(ranges, start)].start !== scope.start) pending.current = { start, end };
    }
    setAnchor(start);
    onChange(edit.value,{caret:start,inputType:native.inputType,composing:composing.current || native.isComposing});
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (disabled || composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const input = event.currentTarget;
    const start = scope.start + input.selectionStart;
    const end = scope.start + input.selectionEnd;
    const command = event.metaKey || event.ctrlKey;
    if (command && event.key === "Enter" && onSubmit) { event.preventDefault(); onSubmit(); return; }
    if (command && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
      const backwards = event.key.toLowerCase() === "z" && !event.shiftKey;
      const past = backwards ? undo : redo;
      const record = past.current.pop();
      if (!record) return;
      event.preventDefault();
      (backwards ? redo : undo).current.push({ value, caret: start });
      selectAt(record.caret);
      setFormula(null);setWide(null);
      onChange(record.value,{caret:record.caret,inputType:backwards?"historyUndo":"historyRedo"});
      return;
    }
    if (event.key === "Escape" && live) {
      event.preventDefault();
      input.closest(".wb-md-editor")?.querySelector<HTMLButtonElement>(".wb-md-modes [aria-pressed='true']")?.focus();
      return;
    }
    if (!live || start !== end || command || event.shiftKey || event.altKey) return;
    if(formula){
      if(event.key==="Enter" || (end===scope.end && (event.key==="ArrowRight" || event.key==="ArrowDown"))){
        event.preventDefault();selectRange(scope.end);
      }else if(start===scope.start && (event.key==="ArrowLeft" || event.key==="ArrowUp" || event.key==="Backspace")){
        event.preventDefault();selectRange(scope.start);
      }
      return;
    }
    const before = start === scope.start && active > 0;
    const after = end === scope.end && active < blocks.length - 1;
    if (before && event.key === "Backspace") {
      event.preventDefault(); remember(start); selectAt(start - 1);
      onChange(value.slice(0, start - 1) + value.slice(start),{caret:start-1,inputType:"deleteContentBackward"});
    } else if (before && (event.key === "ArrowLeft" || event.key === "ArrowUp")) {
      event.preventDefault(); selectAt(start - 1);
    } else if (after && (event.key === "ArrowRight" || event.key === "ArrowDown")) {
      event.preventDefault(); selectAt(blocks[active + 1].start);
    }
  }

  function displayBlock(block: BlockRange, index: number) {
    const source = value.slice(block.start, block.end);
    const previewId = `${fieldId}-paragraph-${index}`;
    const description = `编辑${label}，第 ${index + 1} 段`;
    return <div className="wb-md-rest" key={`p-${block.start}`}>
      <div id={previewId}>{source.trim() ? <MarkdownView source={source}/> : <span className="wb-md-placeholder">{placeholder}</span>}</div>
      <button type="button" className="wb-md-open" id={!editing && index === 0 ? fieldId : undefined} disabled={disabled}
        aria-label={description} aria-describedby={source.trim() ? previewId : undefined}
        onMouseDown={event=>{if(!disabled && event.button===0){
          event.preventDefault();
          if(!formulaAt(event.currentTarget.parentElement!,event.clientX,event.clientY,block))selectBlock(block);
        }}}
        onFocus={() => selectBlock(block)} onClick={() => selectBlock(block)}/>
    </div>;
  }

  const textarea = <div className="wb-md-current" key="active" data-equation={!!formula}>
    {live && formula && <div className="wb-md-equation-mode"><span>公式源码</span>
      <button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>selectRange(formula.end)}>编辑整段</button>
    </div>}
    <textarea ref={field} id={fieldId} aria-label={label} placeholder={placeholder} spellCheck={false}
      value={visibleSource} readOnly={disabled} maxLength={maxLength === undefined ? undefined : Math.max(0, maxLength - value.length + visibleSource.length)}
      onFocus={() => { collapse.current=false; if (anchor === null) setAnchor(scope.start); }}
      onBlur={event => {
        composing.current = false;
        setComposition(null);
        const next = event.relatedTarget;
        if (next instanceof Element && next.matches(".wb-md-open") && event.currentTarget.closest(".wb-md-document")?.contains(next)) return;
        pending.current = null;
        if(pressed.current){collapse.current=true;return;}
        setWide(null);setFormula(null);setAnchor(null);
      }}
      onCompositionStart={event => { remember(scope.start + event.currentTarget.selectionStart); composing.current = true; if (live) setComposition(scope); }}
      onCompositionEnd={event => { composing.current = false; setComposition(null); selectAt(scope.start + event.currentTarget.selectionStart, scope.start + event.currentTarget.selectionEnd); }}
      onSelect={event=>{caret.current={start:scope.start+event.currentTarget.selectionStart,end:scope.start+event.currentTarget.selectionEnd};}}
      onChange={event => changed(event.currentTarget,event.nativeEvent as InputEvent)} onKeyDown={keyDown}
      rows={!live || (!value.trim() && blocks.length === 1) ? 4 : 1}/>
    {live && compiledSource.trim() && <div className="wb-md-compiled" aria-label="本段排版"
      onMouseDown={event=>{if(event.button===0 && formulaAt(event.currentTarget,event.clientX,event.clientY,preview))event.preventDefault();}}>
      <MarkdownView source={compiledSource}/></div>}
  </div>;
  // Freeze a composition region even if the IME inserts Markdown delimiters mid-composition.
  const extended=composition ?? wide;
  const before = extended ? blocks.filter(block => block.end <= extended.start && block.start < extended.start) : blocks.slice(0, active);
  const after = extended ? blocks.filter(block => block.start >= extended.end && block.end > extended.end) : blocks.slice(active + 1);
  return <div className="wb-md-editor" data-mode={live ? "live" : "source"}>
    <div className="wb-md-modes" role="group" aria-label={`${label}的编辑模式`}>
      <button type="button" aria-pressed={live} disabled={disabled} onClick={() => switchMode("live")}><TextCursorInput size={15} aria-hidden="true"/>实时阅览</button>
      <button type="button" aria-pressed={!live} disabled={disabled} onClick={() => switchMode("source")}><Code2 size={15} aria-hidden="true"/>源码模式</button>
    </div>
    <div className="wb-md-document">
      {!live ? textarea : !editing ? blocks.map(displayBlock) : <>{before.map(displayBlock)}{textarea}{after.map((block, i) => displayBlock(block, blocks.length - after.length + i))}</>}
    </div>
    {maxLength !== undefined && value.length >= maxLength * .9 && <span className="wb-md-count">{value.length} / {maxLength} 字</span>}
  </div>;
}
