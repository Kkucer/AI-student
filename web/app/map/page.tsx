import type { Metadata } from "next";
import { KnowledgeAtlas } from "@/components/atlas/knowledge-atlas";

export const metadata: Metadata = { title: "知识图谱" };

export default async function MapPage({ searchParams }: { searchParams: Promise<{ topic?: string | string[] }> }) {
  const { topic } = await searchParams;
  return <KnowledgeAtlas key={typeof topic === "string" ? topic : ""} initialTopic={typeof topic === "string" ? topic : undefined} />;
}
