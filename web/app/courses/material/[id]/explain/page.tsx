import { notFound } from "next/navigation";
import { MaterialPractice } from "@/components/material-practice";
import { uuidPattern } from "@/lib/account-types";
import { materialAtlasReturn } from "@/lib/material-graph";
import { materialNoteKeyParts } from "@/lib/material-notes";
import { materialMaxBlocks } from "@/lib/material-types";

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    point?: string | string[]; route?: string | string[]; fromMap?: string | string[]; report?: string | string[];
    finding?: string | string[]; edition?: string | string[]; turn?: string | string[];
  }>;
}) {
  const [{ id }, { point, route, fromMap, report, finding, edition, turn }] = await Promise.all([params, searchParams]);
  if (!uuidPattern.test(id) || typeof point !== "string" || point.length > 100) notFound();
  const version = typeof edition === "string" ? edition : undefined;
  const address = version && materialNoteKeyParts(version);
  if (edition !== undefined && (!address || address.materialId !== id || address.pointId !== point)) notFound();
  const plan = Array.isArray(route) ? route.slice(0, materialMaxBlocks) : route ? [route] : [];
  const diagnostic = typeof report === "string" && uuidPattern.test(report) && typeof finding === "string" && uuidPattern.test(finding) ?
    { reportId: report, findingId: finding } : undefined;
  return <MaterialPractice materialId={id} pointId={point} route={plan} returnMap={materialAtlasReturn(fromMap, id, point)}
    diagnostic={diagnostic} edition={version} linkedTurn={typeof turn === "string" && uuidPattern.test(turn) ? turn : undefined}/>;
}
