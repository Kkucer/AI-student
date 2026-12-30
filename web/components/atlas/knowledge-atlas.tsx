"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Orbit, RotateCcw, X } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { AtlasStage } from "./atlas-stage";
import { AtlasHeader, AtlasLoading } from "./header";
import { useAtlasExplorer } from "./use-explorer";
import { NodeEditor, type EditorAction, type EditResult } from "./node-editor";
import { AtlasReorganizePanel } from "./reorganize-panel";
import { AtlasImportPanel } from "./import-panel";

function AtlasTools({count, removed, onRestore, onFinish, onApply}: {
  count: number; removed: number; onRestore: () => void; onFinish: (id: string) => void; onApply: () => void;
}) {
  const [panel, setPanel] = useState<"import" | "organize" | null>(null);
  const tools = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) return;
    function dismiss(event: Event) {
      if (!tools.current?.contains(event.target as Node)) setPanel(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      tools.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
      setPanel(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);
  return <div className="ka-tools" ref={tools}>
    {removed > 0 && <button type="button" className="wb-button ka-removed" title={`已删除（${removed}）`} onClick={() => { setPanel(null); onRestore(); }}>
      <RotateCcw size={15}/><span>已删除（{removed}）</span>
    </button>}
    <AtlasImportPanel open={panel === "import"} onToggle={() => setPanel(panel === "import" ? null : "import")} onFinish={onFinish}/>
    <AtlasReorganizePanel count={count} open={panel === "organize"} onToggle={() => setPanel(panel === "organize" ? null : "organize")} onApply={onApply}/>
  </div>;
}

export function KnowledgeAtlas({ initialTopic }: { initialTopic?: string }) {
  const view = useAtlasExplorer({initialTopic});
  const {atlas, settings, save, choice, resolved, filtering, topic, reset} = view;
  const removedLink = choice && settings.removed.find(item => item.id === (resolved || choice));
  const [editor, setEditor] = useState<EditorAction | null>(null);
  const [notice, setNotice] = useState<{message:string; undo?:string} | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function edited(result: EditResult) {
    setEditor(null);
    if (result.kind === "remove") {
      view.afterRemoval(result.topic.id);
      setNotice({message:"已从图谱删除节点", undo:result.topic.id});
    } else if (result.kind === "restore") {
      reset(result.id);
      setNotice({message:"节点已恢复"});
    } else if (result.kind === "purge") {
      setNotice({message:`已永久删除 ${result.count} 个节点`});
    } else {
      if (topic) view.pick(topic.id);
      setNotice({message:"已保存关联"});
    }
  }
  function undo(id: string) {
    try {
      save({...settings, removed:settings.removed.filter(item => item.id !== id)});
      edited({kind:"restore", id});
    } catch (error) {
      setNotice({message:error instanceof Error ? error.message : "无法保存，请重试。"});
    }
  }

  return <section className="ka-page ka-library wb-wrap" aria-labelledby="ka-title">
    <AtlasHeader view="browse" topic={view.choice ? topic?.id : undefined}>
      <AtlasTools count={atlas.nodes.length} removed={settings.removed.length} onRestore={() => setEditor({kind:"removed"})}
        onFinish={reset} onApply={() => reset()}/>
    </AtlasHeader>
    {!view.ready ? <AtlasLoading/> : !atlas.nodes.length ? <div className="ka-stage ka-empty">
      <Orbit size={44} strokeWidth={1.25} aria-hidden="true"/>
      <h2>还没有知识点</h2><p>{settings.removed.length ? "可从「已删除」恢复节点，也可以继续学习新主题。" : "学习一个新主题，或从上方导入学习资料。"}</p>
      <Link className="wb-quiet-button" href="/learn">开始学习<ArrowRight size={16}/></Link>
    </div> : <>
      {!filtering && (removedLink ? <p className="ka-count" role="status">
        「<InlineMath text={removedLink.title}/>」已从图谱中删除。<button type="button" className="ka-restore" onClick={() => undo(removedLink.id)}>恢复节点</button>
      </p> : choice && !resolved && <p className="ka-count" role="status">当前浏览器的图谱尚未收录「<InlineMath text={choice}/>」。可以搜索已收录的知识点。</p>)}
      <AtlasStage view={view} onEdit={kind => { if (topic) setEditor({kind, topic}); }}/>
    </>}
    {editor && <NodeEditor action={editor} atlas={atlas} settings={settings} save={save} onDone={edited} onClose={() => setEditor(null)}/>}
    {notice && <div className="ka-notice" role="status">{notice.message}
      {notice.undo && settings.removed.some(item => item.id === notice.undo) &&
        <button type="button" onClick={() => undo(notice.undo!)}>撤销</button>}
      <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)}><X size={15}/></button>
    </div>}
  </section>;
}
