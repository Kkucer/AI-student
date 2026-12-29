import type { Metadata } from "next";
import { KnowledgeAtlas } from "@/components/atlas/knowledge-atlas";
import { Review } from "@/components/why/review";
import { ExamWorkspace } from "@/components/exam/workspace";

export const metadata: Metadata = { title: "知识图谱" };

type Query=Partial<Record<"topic"|"view"|"mode",string|string[]>>;
export default async function MapPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { topic,view,mode } = await searchParams;
  const initialTopic=typeof topic==="string" ? topic : undefined;
  if(view==="review")return <Review key={`${initialTopic}:${mode}`} topicId={initialTopic} initialExam={mode==="exam"}/>;
  if(view==="exam")return <ExamWorkspace key={initialTopic} initialTopic={initialTopic}/>;
  return <KnowledgeAtlas key={initialTopic} initialTopic={initialTopic}/>;
}
