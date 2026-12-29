import type { ReactNode } from "react";
import { InlineMath } from "@/components/inline-math";
import { MarkdownView } from "@/components/markdown";
import "./study-sheet.css";

type Props = {
  title: string;
  question?: string;
  actions: ReactNode;
  className?: string;
  children: ReactNode;
};

/** A common heading for tasks. The task owns its editor, progress and discussion. */
export function StudySheet({title, question, actions, className = "", children}: Props) {
  return <article className={`wb-study-sheet ${className}`}>
    <header className="wb-study-heading">
      <h1><InlineMath text={title}/></h1>
      <div className="wb-study-actions">{actions}</div>
      {question && <MarkdownView className="wb-study-problem" source={question}/>}
    </header>
    {children}
  </article>;
}
