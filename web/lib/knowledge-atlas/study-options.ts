import type { TopicMemory } from "../learning-agent/state";
import type { AtlasTopic } from "./topics";
import { conceptFocus, derivationFocus, studyDetailId, type StudyDetail, type StudyFocus } from "./study-focus";
import { topicDetailLabels, type TopicDetailKind } from "./topic-details";

export function studyDetails(topic?: TopicMemory): StudyDetail[] {
  const rows = new Map<string, StudyDetail>();
  for (const event of topic?.events ?? []) for (const detail of event.topicDetails ?? []) {
    const id = studyDetailId(detail.kind, detail.body);
    const clue = detail.body.split(/[$。！？；\n]/u)[0].trim().slice(0, 40);
    const label = clue ? topicDetailLabels[detail.kind] + " · " + clue : topicDetailLabels[detail.kind];
    rows.set(id, { ...detail, id, label, mode: detail.kind === "derivation" ? "derivation" : "concept" });
  }
  for (const detail of topic?.movedDetails ?? []) rows.set(detail.id, detail);
  return [...rows.values()];
}

export function studySelection(id: string | undefined, topic?: TopicMemory): StudyFocus | StudyDetail | undefined {
  if (id === conceptFocus.id) return conceptFocus;
  if (id === derivationFocus.id) return derivationFocus;
  return studyDetails(topic).find(detail => detail.id === id);
}

export function studyLink(topic: AtlasTopic, entry: StudyFocus) {
  return "/learn?" + new URLSearchParams({ topic: topic.id, mode: entry.mode, focus: entry.id });
}

export function studyQuestion(topic: AtlasTopic, entry: StudyFocus & { body?: string }) {
  if (entry.body) {
    return (entry.mode === "derivation"
      ? `逐步推导「${topic.title}」里的这个结论，说明成立条件：`
      : `学习「${topic.title}」里的这项内容，解释适用条件，最后做一道针对性练习：`) + entry.body;
  }
  if (entry.mode === "derivation") return topic.mode === "derivation" ? topic.question : `逐步推导「${topic.title}」中最核心的公式，并说明成立条件。`;
  return `讲解「${topic.title}」的定义、适用条件和一个例子。`;
}

export function movedDetail(id: string, title: string, body: string, kind: TopicDetailKind): StudyDetail {
  return { id: "moved:" + studyDetailId(kind, id), label: title, originalTopicId: id, kind, body,
    mode: kind === "derivation" ? "derivation" : "concept" };
}
