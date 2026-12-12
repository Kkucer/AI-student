import type { Metadata } from "next";
import { ExamWorkspace } from "@/components/exam/workspace";

export const metadata: Metadata = { title:"考试" };

export default function ExamPage() {
  return <ExamWorkspace/>;
}
