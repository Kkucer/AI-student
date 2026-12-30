"use client";

import { useState } from "react";
import { showModal } from "@/components/why/modal";
import { ChevronDown, RotateCcw, Search, Trash2, X } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { labelText } from "@/lib/markdown-math";
import { editRelations, purgeFromAtlas, relationsOf, removeFromAtlas, wouldCycle, type AtlasAdjustments, type Relation, type RemovedNode } from "@/lib/knowledge-atlas/adjustments";
import type { Atlas } from "@/lib/knowledge-atlas/graph";
import type { AtlasNode } from "@/lib/knowledge-atlas/topics";

export type EditorAction = { kind: "remove" | "relations"; topic: AtlasNode } | { kind: "removed" };
export type EditResult = { kind: "remove"; topic: AtlasNode } | { kind: "restore"; id: string } | { kind: "purge"; count: number } | { kind: "relations" };
type Props = {
  atlas: Atlas;
  settings: AtlasAdjustments;
  action: EditorAction;
  save: (next: AtlasAdjustments) => void;
  onDone: (result: EditResult) => void;
  onClose: () => void;
};
const titles = {remove:"删除节点", removed:"已删除的节点", relations:"编辑关联"};
const relationNames = {none:"未关联", before:"前置知识", after:"后续知识", related:"相关知识"};

function matches(title: string, subject: string, term: string) {
  return !term.trim() || [subject, title, labelText(title)].join(" ").toLowerCase().includes(term.trim().toLowerCase());
}

function FindNode({value, onChange}: {value:string; onChange:(query:string)=>void}) {
  return <label className="ka-find-node">
    <Search size={16}/><input type="search" value={value} aria-label="查找知识点" placeholder="输入名称或学科查找" onChange={event => onChange(event.target.value)}/>
  </label>;
}

export function NodeEditor({atlas, settings, action, save, onDone, onClose}: Props) {
  const [term, setTerm] = useState("");
  const [edits, setEdits] = useState(new Map<string, Relation>());
  const [error, setError] = useState("");
  const [purge, setPurge] = useState<{snapshot: AtlasAdjustments; items: RemovedNode[]}>();
  const [initialSettings] = useState(settings);
  const topic = action.kind === "removed" ? undefined : action.topic;
  const missing = topic && !atlas.nodes.some(node => node.id === topic.id);
  const original = relationsOf(atlas, topic?.id ?? "");
  const others = atlas.nodes.filter(node => node.id !== topic?.id);
  const linked = others.filter(node => original.has(node.id));
  const rows = [...linked, ...others.filter(node => !original.has(node.id))].filter(node => matches(node.title, node.subject, term));
  const proposed = new Map([...original, ...edits]);
  const cycle = topic && edits.size > 0 && wouldCycle(atlas, topic.id, proposed);
  const removed = settings.removed.filter(item => matches(item.title, item.subject, term));

  function confirmPurge(items: RemovedNode[]) {
    setError("");
    setPurge({snapshot:settings, items});
  }
  function cancelPurge() {
    setError("");
    setPurge(undefined);
  }

  function commit(next: AtlasAdjustments, result: EditResult) {
    try { save(next); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : "修改未保存，请重试。");
      return;
    }
    onDone(result);
  }
  function change(id: string, value: Relation) {
    const next = new Map(edits);
    if (value === (original.get(id) ?? "none")) next.delete(id);
    else next.set(id, value);
    setEdits(next);
    setError("");
  }
  return <dialog className="ka-dialog" ref={showModal} aria-labelledby="ka-editor-title"
    onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="ka-dialog-body">
      <header>
        <h2 id="ka-editor-title">{titles[action.kind]}</h2>
        <button type="button" onClick={onClose} aria-label="关闭窗口"><X size={18}/></button>
      </header>
      {missing ? <p>图谱已更新，这个节点已不在图谱中。</p>
        : initialSettings !== settings && action.kind !== "removed" ? <p>图谱已在其他页面更新，请关闭窗口后重新检查关联。</p>
        : action.kind === "removed" ? <>
          <p>恢复后，节点和仍然有效的关联会重新显示在图谱中。</p>
          {(settings.removed.length > 5 || term) && <FindNode value={term} onChange={setTerm}/>}
          <ul className="ka-edit-list">{removed.map(item => <li key={item.id}>
            <span><strong><InlineMath text={item.title}/></strong><small>{item.subject}</small></span>
            <div className="ka-removed-actions">
              <button type="button" className="ka-restore" onClick={() => commit(
                {...settings, removed:settings.removed.filter(other => other.id !== item.id)}, {kind:"restore", id:item.id})}>
                <RotateCcw size={14}/>恢复
              </button>
              <button type="button" className="ka-purge" onClick={() => confirmPurge([item])}><Trash2 size={14}/>永久删除</button>
            </div>
          </li>)}</ul>
          {!removed.length && <p>没有匹配的已删除节点。</p>}
          {!term.trim() && removed.length > 1 && <button type="button" className="ka-purge ka-clear" onClick={() => confirmPurge(removed)}>
            <Trash2 size={14}/>清空已删除（{removed.length}）
          </button>}
          {purge && <dialog className="ka-dialog" ref={showModal} aria-labelledby="ka-purge-title" aria-describedby="ka-purge-description"
            onCancel={event => { event.stopPropagation(); cancelPurge(); }}
            onClick={event => { if (event.target === event.currentTarget) cancelPurge(); }}>
            <div className="ka-dialog-body">
              <h2 id="ka-purge-title">{purge.items.length === 1 ? "永久删除这个节点？" : `永久删除全部 ${purge.items.length} 个节点？`}</h2>
              {purge.items.length === 1 && <h3><InlineMath text={purge.items[0].title}/> · {purge.items[0].subject}</h3>}
              <p id="ka-purge-description">节点和相关连线将从图谱中永久删除，无法恢复。笔记、学习记录和复习进度会保留。</p>
              {purge.snapshot !== settings ? <p role="alert">图谱已在其他页面更新，请取消后重新选择。</p> : error && <p role="alert">{error}</p>}
              <footer>
                <button type="button" onClick={cancelPurge}>取消</button>
                <button type="button" className="ka-danger" disabled={purge.snapshot !== settings}
                  onClick={() => commit(purgeFromAtlas(settings, purge.items.map(item => item.id)), {kind:"purge", count:purge.items.length})}>
                  <Trash2 size={15}/>确认永久删除
                </button>
              </footer>
            </div>
          </dialog>}
        </> : action.kind === "remove" ? <>
          <h3><InlineMath text={action.topic.title}/></h3>
          <p>此节点将从知识图谱和考试选点中移除。学习记录和复习进度会保留，之后可在「已删除」中恢复。</p>
          {linked.length > 0 && <div className="ka-affected">
            <strong>同时断开 {linked.length} 条关联，其他节点会保留</strong>
            <ul>{linked.map(node => <li key={node.id}><InlineMath text={node.title}/></li>)}</ul>
          </div>}
          <footer>
            <button type="button" onClick={onClose}>取消</button>
            <button type="button" className="ka-danger" onClick={() => commit(removeFromAtlas(settings, action.topic, atlas.nodes),
              {kind:"remove", topic:action.topic})}><Trash2 size={15}/>确认删除</button>
          </footer>
        </> : <>
          <h3><InlineMath text={action.topic.title}/></h3>
          <p>为当前知识点选择前置、后续或相关知识。选择「未关联」可断开连线，手动设置优先于 AI 的判断。</p>
          <FindNode value={term} onChange={setTerm}/>
          <ul className="ka-edit-list">{rows.map(node => <li key={node.id} data-changed={edits.has(node.id)}>
            <span><strong><InlineMath text={node.title}/></strong><small>{node.subject}</small></span>
            <label><select aria-label={`${labelText(node.title)}的关联`} value={proposed.get(node.id) ?? "none"}
              onChange={event => change(node.id, event.target.value as Relation)}>
              {Object.entries(relationNames).map(([kind,name]) => <option key={kind} value={kind}>{name}</option>)}
            </select><ChevronDown size={14}/></label>
          </li>)}</ul>
          {!rows.length && <p>没有匹配的其他知识点。</p>}
          {cycle && <p role="alert">这些前置和后续知识会形成循环，请调整关联方向。</p>}
          <footer>
            <button type="button" onClick={onClose}>取消</button>
            <button type="button" className="ka-save" disabled={!edits.size || cycle}
              onClick={() => commit(editRelations(settings, action.topic.id, edits), {kind:"relations"})}>
              保存关联{edits.size > 0 && `（${edits.size}）`}
            </button>
          </footer>
        </>}
      {!purge && error && <p role="alert">{error}</p>}
    </div>
  </dialog>;
}
