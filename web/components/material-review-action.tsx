"use client";

import Link from "next/link";
import { useState } from "react";
import { addReviewIds, reviewHref } from "@/lib/review-store";

export function MaterialReviewAction({ id, hasCard, className = "secondary-button" }: {
  id: string; hasCard: boolean; className?: string;
}) {
  const [problem, setProblem] = useState("");
  if (hasCard) return <Link className={className} href={reviewHref(id)}>打开复习卡</Link>;
  return <>
    <button type="button" className={className} onClick={() => {
      try { addReviewIds([id]); setProblem(""); }
      catch { setProblem("复习卡保存失败，可以重试。"); }
    }}>加入复习</button>
    {problem && <p className="material-extraction-caption" role="alert">{problem}</p>}
  </>;
}
