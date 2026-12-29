import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title:"考试" };

export default function ExamPage() {
  redirect("/map?view=exam");
}
