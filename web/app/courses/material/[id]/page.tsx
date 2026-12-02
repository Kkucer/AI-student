import { notFound } from "next/navigation";
import { MaterialSourceView } from "@/components/material-source-view";
import { uuidPattern } from "@/lib/account-types";
import { materialAtlasReturn } from "@/lib/material-graph";

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ point?: string | string[]; fromMap?: string | string[] }>;
}) {
  const [{ id }, { point, fromMap }] = await Promise.all([params, searchParams]);
  if (!uuidPattern.test(id)) notFound();
  const pointId = typeof point === "string" ? point : undefined;
  return <MaterialSourceView id={id} pointId={pointId} returnMap={materialAtlasReturn(fromMap, id, pointId)} />;
}
