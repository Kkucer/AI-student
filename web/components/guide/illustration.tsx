"use client";

import dynamic from "next/dynamic";
import { ChartSpline, X } from "lucide-react";
import { useMemo, useState } from "react";
import { illustrations } from "@/lib/whyboard/illustrations";
import type { ConceptPlan, Plan } from "@/lib/whyboard/types";
import "./illustration.css";

const InteractivePlot=dynamic(()=>import("./plots").then(mod=>mod.InteractivePlot),{
  loading:()=> <p className="wv-loading" role="status">正在打开示例…</p>,
});

export function Illustration({plan}:{plan:Plan|ConceptPlan}){
  const available=useMemo(()=>illustrations(plan.title+" "+plan.question,
    "steps" in plan ? plan.answer : plan.sections.map(section=>section.title+" "+section.body).join("\n")),[plan]);
  const [open,setOpen]=useState(false);
  const [index,setIndex]=useState(0);
  const choice=available[index]??available[0];
  if(!choice)return null;
  return <div className="wv-example" data-open={open}>
    <div className="wv-head">
      <button type="button" className="wv-trigger" aria-expanded={open} onClick={()=>setOpen(!open)} title={choice.title}>
        <ChartSpline size={15} aria-hidden/>{open?"收起示例":"交互示例"}{open && <X size={14} aria-hidden/>}
      </button>
      {open && (available.length>1 ? <select aria-label="选择交互示例" value={index} onChange={e=>setIndex(Number(e.target.value))}>
        {available.map((item,i)=><option key={item.key} value={i}>{item.title}</option>)}
      </select> : <span>{choice.title}</span>)}
    </div>
    {open && <InteractivePlot key={choice.key} kind={choice.key}/>}
  </div>;
}
