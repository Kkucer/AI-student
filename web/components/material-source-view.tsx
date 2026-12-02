"use client";

import Link from "next/link";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { MaterialSourcePreview } from "./material-source-preview";
import { materialMapHref } from "@/lib/material-graph";
import { materialPracticeHref } from "@/lib/material-practice";
import { useMaterialJobs, usePublishedMaterials } from "@/lib/material-store";
import { locationLabel } from "@/lib/material-types";

function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function locationHash() {
  try { return decodeURIComponent(window.location.hash.slice(1)); }
  catch { return ""; }
}

export function MaterialSourceView({ id, pointId, returnMap }: { id: string; pointId?: string; returnMap?: string }) {
  const materials = usePublishedMaterials();
  const jobs = useMaterialJobs();
  const hash = useSyncExternalStore(subscribeHash, locationHash, () => "");
  const publication = materials.find(item => item.id === id);
  const job = jobs.find(item => item.id === id);
  const publishedBlocks = new Map(publication?.blocks.map(block => [block.id, block]));
  const blocks = job?.blocks.map(block => {
    const snapshot = publishedBlocks.get(block.id);
    return publication ? { ...block, transcript: snapshot?.transcript, transcriptOrigin: snapshot?.transcriptOrigin } : block;
  }) ?? publication?.blocks ?? [];
  const block = blocks.find(item => item.id === hash) ?? blocks[0];
  const title = job?.title ?? publication?.title;
  const sourcePdf = job?.format === "pdf" ? job.file : job?.previewPdf;
  const article = useRef<HTMLElement>(null);
  const points = block && publication ? publication.points.filter(point => point.blockIds.includes(block.id)) : [];
  const returnPoint = points.find(point => point.id === pointId) ?? points[0];
  const blockId = block?.id;

  function downloadOriginal() {
    if (!job) return;
    const url = URL.createObjectURL(job.file);
    const link = document.createElement("a");
    link.href = url;
    link.download = job.name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  useEffect(() => {
    if (!hash || !blockId || hash !== blockId) return;
    article.current?.focus({ preventScroll: true });
    article.current?.scrollIntoView({ block: "nearest" });
  }, [blockId, hash]);

  return <main id="main-content" className="material-source-page">
    <div className="material-page-top">
      <Link className="text-button" href="/courses#imported-materials">我的课程</Link>
      {(publication || returnMap) && <Link className="text-button" href={returnMap ?? materialMapHref(id, returnPoint?.id)}>
        {returnMap ? "返回总知识地图" : "返回讲义图谱"}
      </Link>}
      {returnPoint && <Link className="text-button" href={materialPracticeHref(id, returnPoint.id, [], pointId === returnPoint.id ? returnMap : undefined)}>
        讲解这个知识点
      </Link>}
      {job && <button className="text-button" type="button" onClick={downloadOriginal}>下载原文件</button>}
    </div>
    <h1>{title ?? "讲义原文"}</h1>
    {block ? <div className="material-source-layout">
      <nav className="material-source-index" aria-label="讲义位置">
        {blocks.map(item => <a key={item.id} href={"#" + item.id} aria-current={item.id === block.id ? "location" : undefined}>
          <strong>{locationLabel(item.location)}</strong>
          {item.title !== locationLabel(item.location) && <span>{item.title}</span>}
        </a>)}
      </nav>
      <article className="material-source-card" id={block.id} ref={article} tabIndex={-1}>
        <h2>{locationLabel(block.location)}</h2>
        {block.title !== locationLabel(block.location) && <p>{block.title}</p>}
        {!job && <p className="material-extraction-caption">当前设备保存的是同步来的摘录。原始文件和完整图形在导入它的设备上。</p>}
        <MaterialSourcePreview block={block} sourcePdf={sourcePdf} sourcePptx={job?.format === "pptx" ? job.file : undefined}
          sourceImage={job?.format === "image" ? job.file : undefined} />
        {points.length > 0 && <nav className="material-source-points" aria-label="原文关联知识点">
          {points.map(point => <Link key={point.id} className="secondary-button" href={materialMapHref(id, point.id)}>{point.title}</Link>)}
        </nav>}
      </article>
    </div> : <p role="status">当前工作区没有这份讲义。若刚打开页面，原文正在读取。</p>}
  </main>;
}
