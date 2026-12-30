"use client";

import Link from "next/link";
import { NotebookText, WandSparkles } from "lucide-react";
import { useHydrated } from "@/components/why/library";
import { Notes } from "./notes";
import { OrganizeNotes } from "./compose";
import "./shelf.css";
import "./personal.css";

export function Library({note,organize}:{note?:string;organize:boolean}){
  const ready=useHydrated();
  return <section className="wb-wrap bk-shelf">
    {(organize || !note) && <header className="bk-heading bk-control">
      <h1>我的笔记</h1>
      <nav className="wb-view-tabs" aria-label="我的笔记">
        <Link href="/library" aria-current={!organize?"page":undefined}><NotebookText size={16}/>全部笔记</Link>
        <Link href="/library?view=organize" aria-current={organize?"page":undefined}><WandSparkles size={16}/>AI 整理笔记</Link>
      </nav>
    </header>}
    {!ready ? <p role="status">正在读取本机记录…</p> : organize ? <OrganizeNotes/> : <Notes key={note} id={note}/>}
  </section>;
}
