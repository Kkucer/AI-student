import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Learn } from "@/components/why/learn";
import "@/components/why/learn.css";
import "@/components/guide/workspace.css";
import "@/components/flow/modes.css";
import "@/components/flow/workspace.css";

export const metadata: Metadata = { title: "学习" };

type Query = Partial<Record<"session" | "concept" | "topic" | "focus" | "work" | "prepare" | "books" | "notes" | "note" | "history", string | string[]>>;
function text(value: string | string[] | undefined) { return typeof value === "string" ? value : undefined; }

export default async function LearnPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  if(query.books==="1")redirect("/library?view=organize");
  const note=text(query.note);
  if(note)redirect("/library?note="+encodeURIComponent(note));
  if(query.notes==="1")redirect("/library");
  // Keep the visible preview during navigation until the reader is ready.
  return <Suspense fallback={<p className="wb-wait" role="status">正在打开学习记录…</p>}>
    <Learn historyOpen={query.history==="1"} sessionId={text(query.session)} conceptId={text(query.concept)} topicId={text(query.topic)} work={query.work==="1"} focusId={text(query.focus)} prepare={query.prepare==="1"}/>
  </Suspense>;
}
