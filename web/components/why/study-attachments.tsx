import { FileText, LoaderCircle, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { attachmentCount, attachmentDisplayName, type ReadyStudyAttachment } from "@/lib/whyboard/attachments";

type Attachment = ReadyStudyAttachment | ({ id: string; name: string; scope?: string } & (
  { status: "reading"; label: string } |
  { status: "failed"; message: string }
));

export function useStudyAttachments(initial: ReadyStudyAttachment[] = [], deferPhoto = false) {
  const [items, setItems] = useState<Attachment[]>(initial);
  const [problem, setProblem] = useState<{ message: string; scope?: string } | null>(null);
  const readyItems = useMemo(() => items.filter(item => item.status === "ready"), [items]);
  const materials = useMemo(() => readyItems.map(({ name, text, ocrFile, photoMode }) => ({ name, text, ...(ocrFile && { ocrFile, photoMode }) })), [readyItems]);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function update(id: string, next: Attachment) {
    setItems(previous => previous.map(item => item.id === id ? next : item));
  }

  async function add(files: File[], scope?: string) {
    if (!files.length || request.current) return;
    if (files.length + items.filter(item => item.scope === scope && item.status !== "failed").length > attachmentCount) {
      setProblem({ scope, message: `${scope ? "每一步" : "一次学习"}最多可添加 ${attachmentCount} 个文件，请减少后重试。` });
      return;
    }
    const controller = new AbortController();
    let imported = false;
    request.current = controller;
    setProblem(null);
    const queue = files.map(file => ({
      file, attachment: { id: crypto.randomUUID(), name: attachmentDisplayName(file.name), scope },
    }));
    setItems(previous => [...previous, ...queue.map(({ attachment }) => ({ ...attachment, status: "reading" as const, label: "等待导入…" }))]);
    try {
      for (const { file, attachment } of queue) {
        const { id } = attachment;
        if (controller.signal.aborted) break;
        update(id, { ...attachment, status: "reading", label: "正在导入…" });
        try {
          const { importStudyMaterial } = await import("@/lib/whyboard/import-material");
          const result = await importStudyMaterial(file, controller.signal,
            label => update(id, { ...attachment, status: "reading", label }), {deferPhoto});
          if (!controller.signal.aborted) {
            update(id, { ...attachment, status: "ready", ...result });
            imported = true;
          }
        } catch (cause) {
          if (!controller.signal.aborted) update(id, { ...attachment, status: "failed",
            message: cause instanceof Error && cause.name !== "TypeError" ? cause.message : "文件导入未完成，请重试。" });
        }
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
    return imported && !controller.signal.aborted;
  }

  function direct(id:string, selected:boolean) {
    setItems(previous=>previous.map(item=>item.id===id && item.status==="ready" && item.photoMode ?
      {...item,photoMode:selected ? "direct" : "auto"} : item));
  }

  function remove(id: string) {
    setItems(previous => previous.filter(item => item.id !== id));
    setProblem(null);
  }

  function move(from: string, to: string) {
    setItems(previous => previous.map(item => item.scope === from ? { ...item, scope: to } : item));
  }

  return {
    items, readyItems, error: problem?.message ?? "", errorScope: problem?.scope, add, remove, move, direct,
    importing: items.some(item => item.status === "reading"),
    materials, hasImages: materials.some(item => !!item.ocrFile),
  };
}

function Thumbnail({file}:{file:File}) {
  const element=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    const url=URL.createObjectURL(file);
    if (element.current) element.current.style.backgroundImage=`url("${url}")`;
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  return <span ref={element} className="wb-attachment-preview" aria-hidden="true"/>;
}

export function StudyAttachmentList({ items, error, disabled, onRemove, onDirect }: {
  items: Attachment[]; error: string; disabled: boolean; onRemove: (id: string) => void;
  onDirect?: (id:string,selected:boolean)=>void;
}) {
  if (!items.length && !error) return null;
  return <div className="wb-attachment-list">
    {error && <p className="wb-attachment-error" role="alert">{error}</p>}
    {items.length > 0 && <ul aria-label="已选文件">
      {items.map(item => <li className="wb-attachment" key={item.id} data-status={item.status}>
        {item.status === "reading" ? <LoaderCircle size={17} className="wb-spin" aria-hidden="true" /> :
          item.status === "ready" && item.ocrFile ? <Thumbnail file={item.ocrFile}/> : <FileText size={17} aria-hidden="true" />}
        <div className="wb-attachment-file">
          <span className="wb-attachment-name" title={item.name}>{item.name}</span>
          {item.status === "reading" && <span className="wb-attachment-detail" role="status">{item.label}</span>}
          {item.status === "ready" && (item.photoMode && onDirect ?
            <label className="wb-direct-image" title="适合图表、连线和手写公式。提交时跳过文字识别，直接把这张图片发给模型。">
              <input type="checkbox" checked={item.photoMode==="direct"} disabled={disabled}
                aria-label={`直接发图给模型：${item.name}`} onChange={e=>onDirect(item.id,e.target.checked)}/>直接发图给模型
            </label> : <span className="wb-attachment-detail" role="status">{item.notice ?? "已导入"}</span>)}
          {item.status === "failed" && <span className="wb-attachment-error" role="alert">{item.message}</span>}
        </div>
        {item.status !== "reading" && <button type="button" className="wb-attachment-remove" disabled={disabled}
          aria-label={"移除 " + item.name} onClick={() => onRemove(item.id)}><X size={16} aria-hidden="true" /></button>}
      </li>)}
    </ul>}
  </div>;
}
