"use client";

import { useEffect, useRef, useState } from "react";
import { MathPreview } from "./math";
import { renderPdfPage, restoreSlidePreview } from "@/lib/material-extract";
import { renderMaterialImage } from "@/lib/material-image";
import { locationLabel, materialTranscriptLabel, slidePreviewSize, type MaterialBlock, type SlideShape } from "@/lib/material-types";
import "./material-source.css";

function Picture({ value, x, y, width, height }: {
  value: Extract<SlideShape, { kind: "picture" }>; x: number; y: number; width: number; height: number;
}) {
  const image = useRef<SVGImageElement>(null);
  useEffect(() => {
    const target = image.current;
    if (!target) return;
    const url = URL.createObjectURL(value.image);
    target.setAttribute("href", url);
    return () => { target.removeAttribute("href"); URL.revokeObjectURL(url); };
  }, [value.image]);
  const transform = `translate(${x + width / 2} ${y + height / 2}) rotate(${value.rotation}) ` +
    `scale(${value.flipX ? -1 : 1} ${value.flipY ? -1 : 1}) translate(${-width / 2} ${-height / 2})`;
  return <g transform={transform}>
    <svg width={width} height={height} viewBox={value.crop.join(" ")} preserveAspectRatio="none" overflow="hidden">
      <image ref={image} width={1} height={1} preserveAspectRatio="none" />
    </svg>
  </g>;
}

function Shape({ value, slideWidth, slideHeight }: { value: SlideShape; slideWidth: number; slideHeight: number }) {
  const x = value.x * slideWidth, y = value.y * slideHeight;
  const width = value.width * slideWidth, height = value.height * slideHeight;
  if (value.kind === "picture") return <Picture value={value} x={x} y={y} width={width} height={height} />;
  if (value.kind === "line") return <line x1={x + (value.flipX ? width : 0)} y1={y + (value.flipY ? height : 0)}
    x2={x + (value.flipX ? 0 : width)} y2={y + (value.flipY ? 0 : height)} />;
  if (value.kind === "ellipse") return <ellipse cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} />;
  if (value.kind === "triangle") {
    const peak = value.flipY ? y + height : y;
    const base = value.flipY ? y : y + height;
    return <polygon points={`${x},${base} ${x + width / 2},${peak} ${x + width},${base}`} />;
  }
  if (value.kind === "label") return <text x={x} y={Math.min(y + 15, slideHeight - 5)}>{value.text?.slice(0, 68)}</text>;
  return <rect x={x} y={y} width={width} height={height} rx="2" />;
}

function PagePreview({ file, number, label, image = false }: { file: Blob; number: number; label: string; image?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false;
    const target = canvas.current;
    if (target) void (image ? renderMaterialImage(file, target) : renderPdfPage(file, number, target)).catch(() => {
      if (!stopped) setError("原页预览暂时不可用，可先核对下方提取的文字与公式。");
    });
    return () => { stopped = true; };
  }, [file, number, image]);
  return error ? <p role="status">{error}</p> : <canvas ref={canvas} className="material-pdf" role="img" aria-label={label + "原页预览"} />;
}

export function MaterialSourcePreview({ block, sourcePdf, sourcePptx, sourceImage, showTranscript = true }: {
  block: MaterialBlock; sourcePdf?: Blob; sourcePptx?: File; sourceImage?: File; showTranscript?: boolean;
}) {
  const olderFile = block.slideAspectRatio === undefined && block.location.kind === "slide" ? sourcePptx : undefined;
  const [previousPreview, setPreviousPreview] = useState<{ file: File; block: MaterialBlock }>();
  const blockId = block.id;
  useEffect(() => {
    if (!olderFile) return;
    let stopped = false;
    void restoreSlidePreview(olderFile, blockId).then(restored => {
      if (!stopped && restored) setPreviousPreview({ file: olderFile, block: restored });
    }).catch(() => { /* Retain the geometry already saved with this draft. */ });
    return () => { stopped = true; };
  }, [blockId, olderFile]);
  const updated = previousPreview && previousPreview.file === olderFile && previousPreview.block.id === block.id ? previousPreview.block : undefined;
  const shapes = updated?.shapes ?? block.shapes;
  const label = locationLabel(block.location);
  const { width: slideWidth, height: slideHeight } = slidePreviewSize(updated?.slideAspectRatio ?? block.slideAspectRatio);
  const descriptions = shapes?.flatMap(shape => shape.kind === "picture" && shape.description ? [shape.description] : []).slice(0, 4);
  return <div className="material-source-content">
    {sourcePdf && block.location.kind !== "lines" &&
      <PagePreview key={block.id} file={sourcePdf} number={block.location.number} label={label} />}
    {sourceImage && <PagePreview key={block.id} file={sourceImage} number={1} label="笔记图片" image />}
    {!!shapes?.length && !sourcePdf && <>
      <svg viewBox={`0 0 ${slideWidth} ${slideHeight}`} className="material-slide" role="img"
        aria-label={label + "图形预览" + (descriptions?.length ? "。" + descriptions.join("。") : "")}>
        {shapes.map((shape, index) => <Shape key={index} value={shape} slideWidth={slideWidth} slideHeight={slideHeight} />)}
      </svg>
      <p className="material-extraction-caption">从课件提取的图片和基础图形。完整排版和复杂图表可在原文件中查看。</p>
    </>}
    {block.text.trim() && <pre>{block.text}</pre>}
    {showTranscript && block.transcript && <>
      <p className="material-extraction-caption">导入者{materialTranscriptLabel(block)}</p><pre>{block.transcript}</pre>
    </>}
    {block.formulas.map((formula, index) => <MathPreview key={index} source={formula} />)}
    {!block.text.trim() && !block.transcript && !block.formulas.length && <p>此位置未提取到可读文字或公式。</p>}
  </div>;
}
