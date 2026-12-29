"use client";

import { Plus, Send } from "lucide-react";
import { useId, useRef, useState } from "react";
import { StudyAttachmentList, useStudyAttachments } from "@/components/why/study-attachments";
import { MarkdownEditor } from "@/components/writing/markdown-editor";
import { examAnswerLimit } from "@/lib/exam/paper";
import { attachmentAccept, type StudyMaterial } from "@/lib/whyboard/attachments";
import { resolveStudyMaterials } from "@/lib/whyboard/resolve-materials";
import "../why/learn.css";

export type ExamSubmission=(signal:AbortSignal)=>Promise<{answer:string;materials?:StudyMaterial[]}>;

function formatAnswer(draft:string,items:StudyMaterial[]) {
  const images=items.filter(item=>item.image);
  const answer=[draft.trim(),...items.map(item=>item.image ? `附图 ${images.indexOf(item)+1}：${item.name}` : "### 附件："+item.name+"\n\n"+item.text)].filter(Boolean).join("\n\n");
  return {answer,materials:images.length ? images : undefined};
}

export function ExamAnswer({ label, submitLabel="提交作答", busy, onSubmit }: {
  label:string; submitLabel?:string; busy:boolean; onSubmit:(resolve:ExamSubmission)=>void;
}) {
  const id=useId();
  const [draft,setDraft]=useState("");
  const fileInput=useRef<HTMLInputElement>(null);
  const attachments=useStudyAttachments();
  const failed=attachments.items.some(item=>item.status==="failed");
  const {answer}=formatAnswer(draft,attachments.materials);
  const tooLong=answer.length>examAnswerLimit;
  const canSubmit=!!answer && !busy && !attachments.importing && !failed && !tooLong;
  const submit=()=>{if (canSubmit) onSubmit(async signal=>formatAnswer(draft,await resolveStudyMaterials(attachments.materials,signal)));};

  return <form className="ex-answer" aria-label={label} onSubmit={event=>{event.preventDefault(); submit();}}
    onDragOver={event=>{if (!busy && event.dataTransfer.types.includes("Files")) event.preventDefault();}}
    onDrop={event=>{
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      if (!busy) void attachments.add(Array.from(event.dataTransfer.files));
    }}>
    <MarkdownEditor id={id} label={label} value={draft} onChange={setDraft} maxLength={12_000}
      disabled={busy} onSubmit={submit} placeholder="在这里用 Markdown 作答，也可以添加文件。"/>
    <StudyAttachmentList items={attachments.items} error={attachments.error} disabled={busy} onRemove={attachments.remove}/>
    {tooLong && <p className="ex-model-note" role="alert">作答和附件提取的文字共计可提交 4 万字。请缩短答案或移除部分附件。</p>}
    <div className="ex-answer-actions">
      <input ref={fileInput} type="file" hidden multiple accept={attachmentAccept} aria-label="选择作答文件"
        onChange={event=>{void attachments.add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value="";}}/>
      <button className="ex-secondary ex-add-file" type="button" aria-label="添加作答文件" title="添加作答文件"
        disabled={busy || attachments.importing} onClick={()=>fileInput.current?.click()}><Plus size={20} aria-hidden="true"/></button>
      <button className="rv-primary" type="submit" disabled={!canSubmit}><Send size={16} aria-hidden="true"/>{submitLabel}</button>
    </div>
  </form>;
}
