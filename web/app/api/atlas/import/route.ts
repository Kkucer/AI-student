import { handleAtlasImport } from "@/lib/knowledge-atlas/import-server";

export const runtime = "nodejs";
export const maxDuration = 60;

export function POST(request: Request) {
  return handleAtlasImport(request);
}
