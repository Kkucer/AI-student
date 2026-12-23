import type { Metadata } from "next";
import { Learn } from "@/components/why/learn";
import "@/components/why/learn.css";
import "@/components/guide/workspace.css";
import "@/components/flow/modes.css";
import "@/components/flow/workspace.css";

export const metadata: Metadata = { title: "学习" };

type Query = Partial<Record<"session" | "concept" | "topic" | "focus" | "work" | "prepare" | "books" | "history", string | string[]>>;
function text(value: string | string[] | undefined) { return typeof value === "string" ? value : undefined; }

export default async function LearnPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  return <Learn books={query.books==="1"} historyOpen={query.history==="1"} sessionId={text(query.session)} conceptId={text(query.concept)} topicId={text(query.topic)} work={query.work==="1"} focusId={text(query.focus)} prepare={query.prepare==="1"}/>;
}
