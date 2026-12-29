"use client";

import Link from "next/link";
import { BookOpen, NotebookText } from "lucide-react";
import { useHydrated } from "@/components/why/library";
import { Notes } from "./notes";
import { Books } from "./shelf";
import "./shelf.css";

export function Library({books,note}:{books:boolean;note?:string}){
  const ready=useHydrated();
  return <section className="wb-wrap bk-shelf">
    {(books || !note) && <header className="bk-heading bk-control">
      <h1>笔记与教材</h1>
      <nav aria-label="笔记与教材">
        <Link href="/library" aria-current={!books ? "page" : undefined}><NotebookText size={16}/>主题笔记</Link>
        <Link href="/library?view=books" aria-current={books ? "page" : undefined}><BookOpen size={16}/>个人教材</Link>
      </nav>
    </header>}
    {!ready ? <p role="status">正在读取本机记录…</p> : books ? <Books/> : <Notes key={note} id={note}/>}
  </section>;
}
