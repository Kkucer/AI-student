import type { Metadata } from "next";
import { Review } from "@/components/why/review";

export const metadata: Metadata = { title: "复习" };
export default async function ReviewPage({searchParams}:{searchParams:Promise<{topic?:string|string[];mode?:string|string[]}>}) {
  const {topic,mode}=await searchParams;
  return <Review key={mode==="exam" ? "exam" : "daily"} initialExam={mode==="exam"} topicId={typeof topic==="string" ? topic : undefined}/>;
}
