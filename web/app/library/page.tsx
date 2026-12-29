import type { Metadata } from "next";
import { Library } from "@/components/books/library";

export const metadata: Metadata = { title: "笔记与教材" };

type Query = { view?: string | string[]; note?: string | string[] };
export default async function LibraryPage({searchParams}:{searchParams: Promise<Query>}) {
  const {view,note}=await searchParams;
  return <Library books={view==="books"} note={typeof note==="string" ? note : undefined}/>;
}
