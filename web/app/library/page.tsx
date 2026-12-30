import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Library } from "@/components/books/library";

export const metadata: Metadata = { title: "笔记" };

type Query = { view?: string | string[]; note?: string | string[] };
export default async function LibraryPage({searchParams}:{searchParams: Promise<Query>}) {
  const {view,note}=await searchParams;
  if(view==="books")redirect("/library?view=organize");
  return <Library organize={view==="organize"} note={typeof note==="string" ? note : undefined}/>;
}
