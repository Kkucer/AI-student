"use client";

import { InlineMath } from "@/components/inline-math";
import { useNotes } from "@/components/books/use-notes";
import { noteHref } from "@/components/books/store";
import Link from "next/link";
import { ArrowRight, BookOpenText, ChevronRight, CornerLeftUp, MessageCircle, PencilLine, Trash2 } from "lucide-react";
import { statusNames } from "@/lib/knowledge-atlas/graph";
import type { StudyFocus } from "@/lib/knowledge-atlas/study-focus";
import { studyDetails, studyLink } from "@/lib/knowledge-atlas/study-options";
import { topicDetailLabels, type TopicDetailKind } from "@/lib/knowledge-atlas/topic-details";
import { MarkdownView } from "@/components/markdown";
import { TopicMemoryPanel } from "@/components/why/topic-memory";
import type { TopicMemory } from "@/lib/learning-agent/state";
import type { AtlasNode } from "@/lib/knowledge-atlas/topics";

interface DetailsProps {
  topic: AtlasNode;
  memory?: TopicMemory;
  byId: Map<string, AtlasNode>;
  next: string[];
  showRelated: boolean;
  onLocate: (id: string) => void;
  onReturn: () => void;
  onEdit: (action: "remove" | "relations") => void;
}

function LinksRow({ heading, ids, byId, onLocate }: {
  heading: string; ids: string[]; byId: Map<string, AtlasNode>; onLocate: (id: string) => void;
}) {
  if (!ids.length) return null;
  return <div className="ka-relations">
    <h3>{heading}</h3>
    <ul>{ids.map(id => <li key={id}><button type="button" onClick={() => onLocate(id)}>
      <span><InlineMath text={byId.get(id)?.title ?? id}/></span><ChevronRight size={13} aria-hidden="true"/>
    </button></li>)}</ul>
  </div>;
}

export function Details({ topic, memory, byId, next, showRelated, onLocate, onReturn, onEdit }: DetailsProps) {
  const sources = [...new Set(memory?.events.flatMap(event => event.kind === "imported" && event.materialName ? [event.materialName] : []))];
  const topicDetails = studyDetails(memory);
  function trackStatus(entry: StudyFocus) {
    const track = memory?.tracks?.find(item => item.id === entry.id);
    const status = statusNames[track?.status ?? "unlearned"];
    return track?.retention == null ? status : `${status} · 保留 ${Math.round(track.retention * 100)}%`;
  }
  const detailKinds = Object.keys(topicDetailLabels) as TopicDetailKind[];
  const query = new URLSearchParams({ topic: topic.id }).toString();
  const note=useNotes().rows.find(row=>row.topicId===topic.id || row.id==="note:"+topic.id);
  return <>
    <button type="button" className="ka-return" onClick={onReturn}><CornerLeftUp size={14} aria-hidden="true"/>返回图谱</button>
    <div className="ka-topic-meta">
      <span data-status={topic.status}><i className="ka-dot" aria-hidden="true"/>{statusNames[topic.status]}</span>
      <span>{topic.subject}</span>
      <button type="button" className="ka-delete-node" title="删除节点" aria-label="删除节点" onClick={() => onEdit("remove")}><Trash2 size={16}/></button>
    </div>
    <h2 id="ka-topic-title" aria-live="polite"><InlineMath text={topic.title}/></h2>
    {topic.summary && topic.summary !== topic.title && <p className="ka-summary"><InlineMath text={topic.summary}/></p>}
    <div className="ka-actions">
      <Link className="ka-learning" href={`/learn?${query}`}>学习这个知识点<ArrowRight size={15} aria-hidden="true"/></Link>
      <Link className="ka-review" href={`/map?view=review&${query}`}><MessageCircle size={15} aria-hidden="true"/>问答复习</Link>
      {note && <Link className="ka-note" href={noteHref(note.id)}><BookOpenText size={16}/>阅读笔记</Link>}
    </div>
    {topicDetails.length > 0 && <div className="ka-topic-details-list" key={`details:${topic.id}`}>
      {detailKinds.map(kind => {
        const items = topicDetails.filter(item => item.kind === kind);
        return items.length > 0 && <details key={kind}>
          <summary><span>{topicDetailLabels[kind]}</span><span>{items.length} 条</span></summary>
          <ul>{items.map(item => <li key={item.id}>
            {item.originalTopicId && <strong><InlineMath text={item.label}/></strong>}
            <MarkdownView source={item.body}/>
            <div className="ka-detail-study">
              <Link href={studyLink(topic, item)}>学习这一项<ArrowRight size={13} aria-hidden="true"/></Link>
              <small>{trackStatus(item)}</small>
            </div>
          </li>)}</ul>
        </details>;
      })}
    </div>}
    {sources.length > 0 && <details className="ka-relations ka-material-sources"><summary>学习资料 · {sources.length} 份</summary>
      <ul>{sources.map(name => <li key={name}>{name}</li>)}</ul></details>}
    {memory && <TopicMemoryPanel key={`memory:${topic.id}`} topic={memory}/>}
    {byId.size > 1 && <div className="ka-connection-list">
      <div className="ka-connection-heading">
        <strong>知识关联 {(showRelated || !topic.relatedIds.length) && <small>{topic.parentIds.length + next.length + topic.relatedIds.length}</small>}</strong>
        <button type="button" onClick={() => onEdit("relations")}><PencilLine size={14}/>编辑关联</button>
      </div>
      <LinksRow heading="前置知识" ids={topic.parentIds} byId={byId} onLocate={onLocate}/>
      <LinksRow heading="后续知识" ids={next} byId={byId} onLocate={onLocate}/>
      {showRelated && <LinksRow heading="相关知识" ids={topic.relatedIds} byId={byId} onLocate={onLocate}/>}
    </div>}
  </>;
}
