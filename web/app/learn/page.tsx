import type { Metadata } from "next";
import { Learn } from "@/components/why/learn";
import "@/components/why/learn.css";

export const metadata: Metadata = { title: "学习" };

type Query = Partial<Record<"session" | "concept" | "topic" | "mode" | "focus", string | string[]>>;
function text(value: string | string[] | undefined) { return typeof value === "string" ? value : undefined; }

export default async function LearnPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  return <Learn sessionId={text(query.session)} conceptId={text(query.concept)} topicId={text(query.topic)} preferredMode={text(query.mode)} focusId={text(query.focus)}/>;
}
