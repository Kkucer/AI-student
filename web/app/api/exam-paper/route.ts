import { handleExamPaper } from "@/lib/exam/paper-server";

export const runtime = "nodejs";
export const POST = (request:Request) => handleExamPaper(request);
