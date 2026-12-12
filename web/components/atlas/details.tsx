"use client";

import Link from "next/link";
import { ArrowRight, ChevronRight, CornerLeftUp, MessageCircle } from "lucide-react";
import { statusNames } from "@/lib/knowledge-atlas/graph";
import { conceptFocus, derivationFocus, type StudyFocus } from "@/lib/knowledge-atlas/study-focus";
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
  onLocate: (id: string) => void;
  onReturn: () => void;
}

function LinksRow({ heading, ids, byId, onLocate }: {
  heading: string; ids: string[]; byId: Map<string, AtlasNode>; onLocate: (id: string) => void;
}) {
  if (!ids.length) return null;
  return <div className="ka-relations">
    <h3>{heading}</h3>
    <ul>{ids.map(id => <li key={id}><button type="button" onClick={() => onLocate(id)}>
      {byId.get(id)?.title ?? id}<ChevronRight size={12} aria-hidden="true"/>
    </button></li>)}</ul>
  </div>;
}

export function Details({ topic, memory, byId, next, onLocate, onReturn }: DetailsProps) {
  const sources = [...new Set(memory?.events.flatMap(event => event.kind === "imported" && event.materialName ? [event.materialName] : []))];
  const topicDetails = studyDetails(memory);
  function trackStatus(entry: StudyFocus) {
    const track = memory?.tracks?.find(item => item.id === entry.id);
    const status = statusNames[track?.status ?? "unlearned"];
    return track?.retention == null ? status : `${status} · 保留 ${Math.round(track.retention * 100)}%`;
  }
  const detailKinds = Object.keys(topicDetailLabels) as TopicDetailKind[];
  const query = new URLSearchParams({ topic: topic.id }).toString();
  return <>
    <button type="button" className="ka-return" onClick={onReturn}><CornerLeftUp size={14} aria-hidden="true"/>返回图谱</button>
    <h2 id="ka-topic-title">{topic.title}</h2>
    <div className="ka-topic-meta"><span data-status={topic.status}><i className="ka-dot" aria-hidden="true"/>{statusNames[topic.status]}</span><span>{topic.subject}</span></div>
    {topic.summary && <p className="ka-summary">{topic.summary}</p>}
    <div className="ka-actions ka-study-options" role="group" aria-label="选择学习方式">
      {[conceptFocus, derivationFocus].map(entry => <div key={entry.id}>
        <Link className={topic.mode === entry.mode ? "ka-learning" : "ka-review"} href={studyLink(topic, entry)}>
          {entry.label}<ArrowRight size={15} aria-hidden="true"/>
        </Link>
        <small>{trackStatus(entry)}</small>
      </div>)}
    </div>
    {topicDetails.length > 0 && <div className="ka-topic-details-list" key={`details:${topic.id}`}>
      {detailKinds.map(kind => {
        const items = topicDetails.filter(item => item.kind === kind);
        return items.length > 0 && <details key={kind}>
          <summary><span>{topicDetailLabels[kind]}</span><span>{items.length} 条</span></summary>
          <ul>{items.map(item => <li key={item.id}>
            {item.originalTopicId && <strong>{item.label}</strong>}
            <MarkdownView source={item.body}/>
            <div className="ka-detail-study">
              <Link href={studyLink(topic, item)}>{item.mode === "derivation" ? "推导这一项" : "学习这一项"}<ArrowRight size={13} aria-hidden="true"/></Link>
              {item.mode !== "derivation" && item.body.includes("$") && <Link href={studyLink(topic, {...item, mode:"derivation"})}>推导公式</Link>}
              <small>{trackStatus(item)}</small>
            </div>
          </li>)}</ul>
        </details>;
      })}
    </div>}
    {sources.length > 0 && <details className="ka-relations ka-material-sources"><summary>学习资料 · {sources.length} 份</summary>
      <ul>{sources.map(name => <li key={name}>{name}</li>)}</ul></details>}
    {memory && <TopicMemoryPanel key={`memory:${topic.id}`} topic={memory}/>}
    <div className="ka-actions">
      <Link className="ka-review" href={`/review?${query}`}><MessageCircle size={15} aria-hidden="true"/>问答复习</Link>
    </div>
    <div className="ka-connection-list">
      <LinksRow heading="前置知识" ids={topic.parentIds} byId={byId} onLocate={onLocate}/>
      <LinksRow heading="后续知识" ids={next} byId={byId} onLocate={onLocate}/>
      <LinksRow heading="跨知识联系" ids={topic.relatedIds} byId={byId} onLocate={onLocate}/>
    </div>
  </>;
}
