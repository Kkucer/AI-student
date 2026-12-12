"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { Code2, TextCursorInput } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { blockAt, markdownBlocks, replaceBlock, type BlockRange } from "./blocks";
import "./editor.css";

export type MarkdownEditorMode = "source" | "live";
export type MarkdownEditorProps = {
  value: string;
  onChange: (value: string) => void;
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

export function MarkdownEditor({ value, onChange, label, id, placeholder = "在这里书写…", disabled = false, maxLength, onSubmit, mode, onModeChange }: MarkdownEditorProps) {
  const generatedId = useId();
  const fieldId = id ?? `wb-editor-${generatedId}`;
  const preferred = useSyncExternalStore(listenMode, readMode, initialMode);
  const live = (mode ?? preferred) === "live";
  const [anchor, setAnchor] = useState<number | null>(null);
  const [composition, setComposition] = useState<BlockRange | null>(null);
  const composing = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<Selection | null>(null);
  const undo = useRef<Revision[]>([]);
  const redo = useRef<Revision[]>([]);
  const blocks = useMemo(() => markdownBlocks(value), [value]);
  const editing = !live || anchor !== null || !value.trim();
  const active = blockAt(blocks, anchor ?? 0);
  const scope = !live ? { start: 0, end: value.length } : composition ?? blocks[active];
  const visibleSource = value.slice(scope.start, scope.end);

  // Native selection offsets are local to the textarea. Preserve absolute offsets
  // when a new paragraph is inserted, pasted or selected via the keyboard.
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
    const target = pending.current;
    if (target) {
      pending.current = null;
      element.focus({ preventScroll: true });
      element.setSelectionRange(Math.max(0, target.start - scope.start), Math.max(0, target.end - scope.start));
    }
  }, [anchor, live, scope.start, scope.end, visibleSource]);

  const selectAt = (position: number, end = position) => {
    pending.current = { start: position, end };
    setAnchor(position);
  };
  const selectBlock = (range: BlockRange) => {
    if (disabled) return;
    const contentEnd = range.start + value.slice(range.start, range.end).trimEnd().length;
    // A caret at an inter-block boundary belongs to the following block.
    selectAt(contentEnd < range.end || range.end === value.length ? contentEnd : range.end - 1);
  };
  function switchMode(next: MarkdownEditorMode) {
    if (disabled || (next === "live") === live) return;
    if (!mode) rememberMode(next);
    onModeChange?.(next);
    setComposition(null);
    setAnchor(null);
  }
  function remember(caret: number) {
    undo.current.push({ value, caret });
    if (undo.current.length > 80) undo.current.shift();
    redo.current = [];
  }
  function changed(input: HTMLTextAreaElement) {
    const edit = replaceBlock(value, scope, input.value, maxLength);
    const start = scope.start + Math.min(input.selectionStart, edit.entered.length);
    const end = scope.start + Math.min(input.selectionEnd, edit.entered.length);
    if (!composing.current) remember(Math.min(start, scope.end));
    if (composing.current && live) setComposition({ start: scope.start, end: scope.start + edit.entered.length });
    // Within the same paragraph the native selection, including IME underlines,
    // stays untouched. Only remap after the raw textarea's range changes.
    if (!composing.current && live) {
      const ranges = markdownBlocks(edit.value);
      if (ranges[blockAt(ranges, start)].start !== scope.start) pending.current = { start, end };
    }
    setAnchor(start);
    onChange(edit.value);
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
      onChange(record.value);
      return;
    }
    if (event.key === "Escape" && live) {
      event.preventDefault();
      input.closest(".wb-md-editor")?.querySelector<HTMLButtonElement>(".wb-md-modes [aria-pressed='true']")?.focus();
      return;
    }
    if (!live || start !== end || command || event.shiftKey || event.altKey) return;
    const before = start === scope.start && active > 0;
    const after = end === scope.end && active < blocks.length - 1;
    if (before && event.key === "Backspace") {
      event.preventDefault(); remember(start); selectAt(start - 1);
      onChange(value.slice(0, start - 1) + value.slice(start));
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
        onFocus={() => selectBlock(block)} onClick={() => selectBlock(block)}/>
    </div>;
  }

  const textarea = <div className="wb-md-current" key="active">
    <textarea ref={field} id={fieldId} aria-label={label} placeholder={placeholder} spellCheck={false}
      value={visibleSource} readOnly={disabled} maxLength={maxLength === undefined ? undefined : Math.max(0, maxLength - value.length + visibleSource.length)}
      onFocus={() => { if (anchor === null) setAnchor(scope.start); }}
      onBlur={event => {
        composing.current = false;
        setComposition(null);
        const next = event.relatedTarget;
        if (next instanceof Element && next.matches(".wb-md-open") && event.currentTarget.closest(".wb-md-document")?.contains(next)) return;
        pending.current = null;
        setAnchor(null);
      }}
      onCompositionStart={event => { remember(scope.start + event.currentTarget.selectionStart); composing.current = true; if (live) setComposition(scope); }}
      onCompositionEnd={event => { composing.current = false; setComposition(null); selectAt(scope.start + event.currentTarget.selectionStart, scope.start + event.currentTarget.selectionEnd); }}
      onChange={event => changed(event.currentTarget)} onKeyDown={keyDown}
      rows={!live || (!value.trim() && blocks.length === 1) ? 4 : 1}/>
    {live && visibleSource.trim() && <div className="wb-md-compiled" aria-label="本段排版"><MarkdownView source={visibleSource}/></div>}
  </div>;
  // Freeze a composition region even if the IME inserts Markdown delimiters mid-composition.
  const before = composition ? blocks.filter(block => block.end <= composition.start && block.start < composition.start) : blocks.slice(0, active);
  const after = composition ? blocks.filter(block => block.start >= composition.end && block.end > composition.end) : blocks.slice(active + 1);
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
