import { handleReview } from "@/lib/learning-agent/review-server";

export const runtime = "nodejs";
export const POST = (request: Request) => handleReview(request);
