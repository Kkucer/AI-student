import { ArrowUpRight } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import type { Source } from "./store";

export function NoteBody({source,includeWork}:{source:Source;includeWork:boolean}){
  return <>{source.sections.map(section=><div key={section.id}>
    {source.sections.length>1 && <h4><InlineMath text={section.title}/></h4>}
    <MarkdownView source={section.body}/>
    {section.sourceUrl && /^https?:\/\//i.test(section.sourceUrl) && <a className="bk-link bk-control" href={section.sourceUrl} target="_blank" rel="noreferrer">查看原文<ArrowUpRight size={15}/></a>}
  </div>)}
  {includeWork && !!source.work.length && <aside className="bk-notes">
    {source.work.map(section=><div key={section.id}>
      <h4>{section.title}</h4>
      <MarkdownView source={section.body}/>
    </div>)}
  </aside>}</>;
}
