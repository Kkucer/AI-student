import { DiagnosticDesk } from "@/components/diagnostic-desk";

export default async function DiagnosticsPage({ searchParams }: {
  searchParams: Promise<{ report?: string | string[]; draft?: string | string[] }>;
}) {
  const { report, draft } = await searchParams;
  const id = typeof report === "string" && report.length <= 200 ? report : undefined;
  return <DiagnosticDesk key={id + ":" + (draft === "1")} initialId={id} initialDraft={draft === "1"} />;
}
