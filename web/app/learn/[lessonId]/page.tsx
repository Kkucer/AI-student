import { notFound } from "next/navigation";
import { Workbench } from "@/components/workbench";
import { lessons } from "@/lib/lessons";

type Props = { params: Promise<{ lessonId: string }>; searchParams: Promise<{ node?: string | string[]; fromMap?: string | string[]; history?: string | string[]; turn?: string | string[] }> };

export function generateStaticParams() {
  return lessons.map(({ id }) => ({ lessonId: id }));
}

export default async function LearnPage({ params, searchParams }: Props) {
  const { lessonId } = await params;
  const lesson = lessons.find((item) => item.id === lessonId);
  if (!lesson) notFound();
  const { node, fromMap, history, turn } = await searchParams;
  const historyTopic = typeof history === "string" ? history : undefined;
  return <Workbench key={lesson.id + ":" + (historyTopic ?? "")} lesson={lesson} nodeId={typeof node === "string" ? node : undefined}
    returnMap={typeof fromMap === "string" ? fromMap : undefined} historyTopic={historyTopic} linkedTurn={typeof turn === "string" ? turn : undefined} />;
}
