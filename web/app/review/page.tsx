import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "复习" };
export default async function ReviewPage({searchParams}:{searchParams:Promise<{topic?:string|string[];mode?:string|string[]}>}) {
  const {topic,mode}=await searchParams;
  redirect("/map?"+new URLSearchParams({view:"review",...(mode==="exam" && {mode}),...(typeof topic==="string" && {topic})}));
}
