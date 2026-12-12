import { focusEvent } from "../learning-agent/drills";
import { clean, eventStep, isMistakeEvent, kindLabel, latestMistake, statusLabel, type TopicMemory } from "../learning-agent/state";
import type { AtlasTopic } from "../knowledge-atlas/topics";

export type ExamPlanItem = { topic: TopicMemory; reason: string; minutes: number };
export type ExamTopicProfile = {
  id: string;
  title: string;
  subject: string;
  summary: string;
  status: string;
  retentionPercent: number | null;
  evidence: string;
};

export function reviewTopic(topic:AtlasTopic, saved?:TopicMemory):TopicMemory {
  return saved ?? {
    topicId:topic.id,title:topic.title,source:topic.source,mode:topic.mode,parentIds:topic.parentIds,subject:topic.subject,
    question:topic.question,lastAt:0,dueAt:null,status:"unlearned",memory:null,retention:null,events:[],
  };
}

export function examFocus(topic:TopicMemory) {
  const active = focusEvent(topic);
  if (isMistakeEvent(active)) return active;
  return latestMistake([...topic.events].reverse()) ?? active;
}

export function buildExamPlan(topics:readonly TopicMemory[], budgetMinutes?:number):ExamPlanItem[] {
  if (budgetMinutes!==undefined && (!Number.isSafeInteger(budgetMinutes) || budgetMinutes<1)) return [];
  const entries = topics.map(topic=>{
    const focus = focusEvent(topic);
    if (isMistakeEvent(focus)) {
      const detail = [eventStep(focus),clean(focus.detail,115)].filter(Boolean).join("，");
      return {topic,priority:0,minutes:5,reason:detail ? "抽查曾经的错处："+detail : "抽查还未巩固的错处"};
    }
    if (topic.status==="weak") return {topic,priority:0,minutes:5,reason:"优先核对仍需巩固的知识"};
    if (topic.status==="due") return {topic,priority:1,minutes:3,reason:"已到复习时间，先检查能否独立回忆"};
    if (topic.retention===null) return {topic,priority:2,minutes:3,reason:"目前没有记忆估计，先做基础抽查"};
    const past=examFocus(topic);
    if (isMistakeEvent(past)) {
      return {topic,priority:3,minutes:4,reason:"用一道变式复查以前的错处"};
    }
    const needsHelp = focus?.kind==="hint" || focus?.kind==="solution" || focus?.kind==="question";
    return {topic,priority:3,minutes:needsHelp ? 3 : 2,reason:needsHelp ? "回顾上次依赖提示或提出疑问的地方" : "抽查关键概念或应用"};
  });
  entries.sort((a,b)=>a.priority-b.priority || (a.topic.retention ?? 0)-(b.topic.retention ?? 0));
  const plan:ExamPlanItem[]=[];
  let remaining=budgetMinutes ?? Infinity;
  for (const {topic,reason,minutes} of entries) {
    if (remaining===0) break;
    const planned=Math.min(minutes,remaining);
    plan.push(planned<minutes
      ? {topic,minutes:planned,reason:"用剩余时间简短抽查："+reason}
      : {topic,minutes,reason});
    remaining-=planned;
  }
  return plan;
}

function excerpt(value:unknown,max:number) {
  return clean(value,max).replace(/\p{Cc}/gu,char=>"\t\n\r".includes(char) ? char : " ").trim();
}

export function examProfiles(nodes:readonly AtlasTopic[], memory:ReadonlyMap<string, TopicMemory>):ExamTopicProfile[] {
  return nodes.map(node=>{
    const topic = reviewTopic(node,memory.get(node.id));
    const latest = topic.events.findLast(event=>event.kind!=="opened");
    const relevant = [...new Set([examFocus(topic),latest])].filter(event=>event!==undefined);
    const evidence = relevant.map(event=>[
      kindLabel[event.kind],eventStep(event),excerpt(event.detail,180),excerpt(event.evidence,190),
    ].filter(Boolean).join("｜")).join("\n");
    return {
      id:node.id,title:node.title,subject:node.subject,summary:excerpt(node.summary || node.question,400),
      status:statusLabel[topic.status],retentionPercent:topic.retention===null ? null : Math.round(topic.retention*100),
      evidence,
    };
  });
}
