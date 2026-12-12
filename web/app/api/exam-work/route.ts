import { handleExamWork } from "@/lib/exam/work-server";

export const runtime="nodejs";
export const POST=(request:Request)=>handleExamWork(request);
