"use client";

import { InlineMath } from "@/components/inline-math";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { MarkdownView } from "@/components/markdown";
import { reviewThreshold } from "@/lib/learning-agent/forgetting";
import { eventStep, kindLabel, type TopicMemory } from "@/lib/learning-agent/state";
import "./topic-memory.css";

const eventDate = new Intl.DateTimeFormat("zh-CN", { month:"short",day:"numeric",hour:"2-digit",minute:"2-digit" });

export function TopicMemoryPanel({ topic }: { topic: TopicMemory }) {
  const [expanded, setExpanded] = useState(false);
  const items = topic.events.filter(event=>(!event.legacy || event.kind==="question") && event.kind!=="opened" && event.kind!=="imported" &&
    event.kind!=="review-pass" && event.kind!=="review-retry" && event.kind!=="review-self-complete").reverse();
  if (topic.retention === null && !items.length) return null;
  return <div className="wb-topic-memory">
    {topic.retention !== null && <div className="wb-retention">
      <span>{topic.movedDetails?.length || topic.events.some(event => event.studyFocus) ? "最低记忆保留率" : "预计记忆保留"}</span><strong>{Math.round(topic.retention * 100)}%</strong>
      <meter aria-label="预计记忆保留" min={0} max={1} low={reviewThreshold}
        optimum={1} value={topic.retention}/>
    </div>}
    {items.length > 0 && <details className="wb-topic-activity" onToggle={event=>setExpanded(event.currentTarget.open)}>
      <summary><span>学习操作 <small>{items.length} 条</small></span><ChevronDown size={16} aria-hidden="true"/></summary>
      {expanded && <ol>{items.map(item=>{
        const step = eventStep(item);
        return <li key={JSON.stringify([item.topicId,item.id])}>
          <div className="wb-activity-label"><strong>{kindLabel[item.kind]}</strong>
            <time dateTime={new Date(item.at).toISOString()}>{eventDate.format(item.at)}</time></div>
          {item.studyFocus && <p><InlineMath text={item.studyFocus.label}/></p>}
          {step && <p><InlineMath text={step}/></p>}
          {item.detail && <MarkdownView source={item.detail}/>}
        </li>;
      })}</ol>}
    </details>}
  </div>;
}
