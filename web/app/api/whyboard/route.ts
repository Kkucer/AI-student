import { handleBoardPost } from "@/lib/whyboard/http";

export const runtime = "nodejs";

export function POST(request: Request) {
  return handleBoardPost(request);
}
