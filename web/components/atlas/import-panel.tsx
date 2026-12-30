"use client";

import Link from "next/link";
import { ChevronDown, FileUp, FolderOpen, LoaderCircle, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useConnection } from "@/components/why/connection";
import { atlasFileName, importAtlasFile, ImportRequestError, isAtlasMaterial, type ImportedPoint } from "@/lib/knowledge-atlas/import-client";
import { atlasImportPointLimit } from "@/lib/knowledge-atlas/import-protocol";
import { attachmentAccept } from "@/lib/whyboard/attachments";
import { memoryIsTemporary } from "@/lib/learning-agent/memory";

type Entry = {file:File; path:string; folder:string; status:"等待"|"处理中"|"已完成"|"无知识点"|"失败"; notice?:string};
type Report = { files: number; processed: number; points: number; extracted: string[]; saved: ImportedPoint[]; sampled: number; skipped: number; unsupported: string[];
  root:string; entries:Entry[]; file: string; stage: string; issues: { name: string; message: string }[] };

function FolderList({entries}:{entries:Entry[]}){
  const groups=new Map<string,Entry[]>();
  for(const entry of entries){
    if(!groups.has(entry.folder))groups.set(entry.folder,[]);
    groups.get(entry.folder)!.push(entry);
  }
  return <details className="ka-folders" open><summary>目录进度 · {groups.size} 个目录</summary>
    <div>{Array.from(groups,([folder,items])=>{
      const done=items.filter(item=>item.status!=="等待" && item.status!=="处理中").length;
      return <details key={folder}><summary>{folder} · {done} / {items.length}</summary>
        <ul>{items.map(({file,status},i)=><li key={i}>{file.name} · {status}</li>)}</ul>
      </details>;
    })}</div>
  </details>;
}

export function AtlasImportPanel({ onFinish, open, onToggle }: { onFinish: (id: string) => void; open: boolean; onToggle: () => void }) {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const pointsRef = useRef(new Map<string,ImportedPoint>());
  const { connection, error, reload } = useConnection();

  useEffect(() => () => {
    const current = request.current;
    request.current = null;
    current?.abort();
  }, []);

  function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!selected.length || request.current) return;

    const root=selected[0].webkitRelativePath?.split("/")[0]??"";
    const path=(file:File)=>file.webkitRelativePath || file.name;
    if(root){
      const collator=new Intl.Collator("zh-CN",{numeric:true});
      selected.sort((a,b)=>collator.compare(path(a),path(b)));
    }
    const entries:Entry[]=[],unsupported:string[]=[];
    for(const file of selected){
      if(!isAtlasMaterial(file)){unsupported.push(path(file));continue;}
      const folder=path(file).split("/").slice(1,-1).join("/") || "根目录";
      entries.push({file,folder,path:path(file),status:"等待"});
    }
    pointsRef.current.clear();
    void run({entries,root,files:entries.length,unsupported,skipped:0,processed:0,
      points:0,extracted:[],saved:[],sampled:0,file:"",stage:"",issues:[]});
  }

  async function run(previous:Report,retry=false){
    if(request.current)return;
    const entries=previous.entries.map(item=>({...item}));
    const state={...previous,entries};
    if(retry)for(const item of entries)if(item.status==="失败"){
      item.status="等待";item.notice=undefined;state.processed--;
    }
    const controller = new AbortController();
    request.current = controller;
    setRunning(true);
    const points = pointsRef.current;
    const refresh = () => {
      if(request.current!==controller)return;
      state.issues=entries.flatMap(item=>item.notice?[{name:item.path,message:item.notice}]:[]);
      setReport({...state,entries:entries.map(item=>({...item}))});
    };
    refresh();
    try {
      for (const item of entries) {
        if(item.status!=="等待")continue;
        controller.signal.throwIfAborted();
        const {file}=item;
        item.status="处理中";
        state.file = state.root?item.path.slice(state.root.length+1):atlasFileName(file);
        state.extracted = [];
        state.stage="正在读取资料…";refresh();
        try {
          const result = await importAtlasFile(file, controller.signal, message => { state.stage = message; refresh(); },
            titles => { state.extracted = titles; refresh(); });
          if (!result.points.length) state.skipped++;
          item.status=result.points.length?"已完成":"无知识点";
          for (const point of result.points) if (!points.has(point.id)) points.set(point.id, point);
          state.points = points.size;
          state.saved = [...points.values()].slice(0, atlasImportPointLimit);
          state.extracted = [];
          if (result.sampled) state.sampled++;
          item.notice=result.notice;
        } catch (cause) {
          item.status="等待";
          controller.signal.throwIfAborted();
          const message=cause instanceof Error && cause.name !== "TypeError" ? cause.message : "暂时无法读取或分析，请重试。";
          if (cause instanceof ImportRequestError && cause.blocksImport) {
            if (cause.status === 409) reload();
            throw cause;
          }
          item.status="失败";item.notice=message;
        }
        state.processed++;
        refresh();
      }
      if (!entries.length) state.stage = "所选内容没有可导入的文件。";
      else if (points.size) state.stage = state.issues.length ? "已整理到知识图谱。部分文件未完整分析。" : "已整理到知识图谱。";
      else if (state.extracted.length) state.stage = "已提取知识点，比对未完成，尚未写入图谱。";
      else state.stage = state.issues.length ? "部分资料未能完整分析，请查看下方提示。" : "已处理完毕，图谱未改动。";
    } catch (cause) {
      state.stage = cause instanceof ImportRequestError && cause.blocksImport ? `${state.file} · ${cause.message}` : "已停止。已整理的知识点已保留。";
    } finally {
      if (request.current === controller) {
        state.file = "";
        refresh();
        const first = points.keys().next().value;
        if (first) onFinish(first);
        setRunning(false);
        request.current = null;
      }
    }
  }

  return <div className="ka-import">
    <button type="button" className="wb-button ka-import-toggle" onClick={onToggle} aria-expanded={open} aria-controls="ka-import-panel">
      <Upload size={16} aria-hidden="true"/>导入学习资料<ChevronDown size={14} aria-hidden="true"/>
    </button>
    <section id="ka-import-panel" className="ka-import-panel" hidden={!open} aria-label="导入学习资料">
      <p>选定后立即逐份分析，包含子文件夹。请先移出隐私资料。长文会分段节选。</p>
      <div className="ka-import-choices">
        <input ref={filesInput} type="file" multiple accept={attachmentAccept} hidden onChange={importFiles}/>
        <input ref={folderInput} type="file" webkitdirectory="" multiple hidden onChange={importFiles}/>
        <button type="button" disabled={running || !connection?.configured} onClick={() => filesInput.current?.click()}><FileUp size={16} aria-hidden="true"/>选择文件</button>
        <button type="button" disabled={running || !connection?.configured} onClick={() => folderInput.current?.click()}><FolderOpen size={16} aria-hidden="true"/>选择文件夹</button>
      </div>
      {!connection?.configured && <p>{error ? <>{error} <button className="ka-import-link" type="button" onClick={reload}>重试</button></> : connection
        ? <>请先在设置中<Link href="/settings">连接模型</Link>，再导入资料。</> : "正在读取模型设置…"}</p>}
      {report && <div className="ka-import-report">
        {report.root && <><strong>{report.root}</strong><p>共 {report.files+report.unsupported.length} 个文件 · 可处理 {report.files} 份</p></>}
        {report.files>0 && <progress value={report.processed} max={report.files} aria-label="导入进度"/>}
        {report.files > 0 && <p>{report.processed} / {report.files} 份文件已处理 · 已整理 {report.points} 个知识点</p>}
        <div role="status" className="ka-import-status">
          {running && <LoaderCircle className="wb-spin" size={15} aria-hidden="true"/>}
          <div>{report.file && <strong>当前第 {report.processed+1} 份：{report.file}</strong>}<span>{report.stage}</span></div>
        </div>
        {running?<button type="button" className="ka-import-link" onClick={() => request.current?.abort()}>停止导入</button>:
          report.processed<report.files?<button type="button" className="ka-import-link" onClick={()=>run(report)}>继续导入剩余 {report.files-report.processed} 份</button>:
          report.entries.some(item=>item.status==="失败") && <button type="button" className="ka-import-link" onClick={()=>run(report,true)}>仅重试失败文件</button>}
        {report.root && !!report.files && <FolderList key={report.root} entries={report.entries}/>}
        {!!report.unsupported.length && <details><summary>格式不支持，跳过 {report.unsupported.length} 个文件</summary><ul>{report.unsupported.map((path,i)=><li key={i}>{path}</li>)}</ul></details>}
        {report.extracted.length > 0 && <p>已提炼：{report.extracted.join("、")}</p>}
        {report.saved.length > 0 && <ul>{report.saved.map(point => <li key={point.id}>{point.existing ? "匹配已有" : "新增"}：{point.title}</li>)}</ul>}
        {report.points > report.saved.length && <p>其余 {report.points - report.saved.length} 个可在图谱中查看。</p>}
        {report.sampled > 0 && <p>{report.sampled} 份长文使用了原文节选。</p>}
        {report.skipped > 0 && <p>已跳过 {report.skipped} 份未提炼出知识点的文件。</p>}
        {report.points > 0 && memoryIsTemporary() && <p role="alert">浏览器存储空间不足，部分知识点暂时只在本次打开期间可用。</p>}
        {report.issues.length > 0 && <details open={!running && report.points === 0 ? true : undefined}><summary>{report.issues.length} 份文件有提示</summary><ul>{report.issues.map((issue, index) =>
          <li key={index}>{issue.name} · {issue.message}</li>)}</ul></details>}
      </div>}
    </section>
  </div>;
}
