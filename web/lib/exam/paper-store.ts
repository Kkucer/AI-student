"use client";

import { useSyncExternalStore } from "react";
import { record } from "../learning-agent/state";
import { paperQuestions, type ExamPaper, type PaperTopic } from "./paper";

const keyPrefix="whyboard:exam-paper:v1:";
const eventName="whyboard-exam-papers";
const empty:readonly ExamPaper[]=[];
let serialized="";
let cached=empty;

function readPaper(raw:string|null):ExamPaper|undefined {
  try {
    const value:unknown=JSON.parse(raw ?? "null");
    if (record(value) && typeof value.id==="string" && typeof value.title==="string" && typeof value.markdown==="string" &&
        typeof value.createdAt==="number" && Number.isFinite(value.createdAt) && Array.isArray(value.topics) &&
        Array.isArray(value.questions) && record(value.repairs)) return value as unknown as ExamPaper;
  } catch { /* Skip damaged local records. */ }
}

function snapshot():readonly ExamPaper[] {
  try {
    const storage=window.localStorage;
    const rows:string[]=[];
    for (let i=0;i<storage.length;i++) {
      const key=storage.key(i);
      if (key?.startsWith(keyPrefix)) rows.push(storage.getItem(key) ?? "");
    }
    const current=JSON.stringify(rows);
    if (current!==serialized) {
      cached=rows.map(readPaper).filter(paper=>paper!==undefined).sort((a,b)=>b.createdAt-a.createdAt);
      serialized=current;
    }
    return cached;
  } catch { return empty; }
}

function subscribe(listener:()=>void) {
  const storage=(event:StorageEvent)=>{if (!event.key || event.key.startsWith(keyPrefix)) listener();};
  window.addEventListener(eventName,listener);
  window.addEventListener("storage",storage);
  return ()=>{
    window.removeEventListener(eventName,listener);
    window.removeEventListener("storage",storage);
  };
}

export function useExamPapers() {
  return useSyncExternalStore(subscribe,snapshot,()=>empty);
}

function savePaper(paper:ExamPaper) {
  window.localStorage.setItem(keyPrefix+paper.id,JSON.stringify(paper));
  window.dispatchEvent(new Event(eventName));
  return paper;
}

export function createExamPaper(markdown:string,topics:PaperTopic[]) {
  const questions=paperQuestions(markdown);
  if (!questions.length) throw new Error("没有从试卷中找到题目，请重新生成。");
  const title=markdown.match(/^#[ \t]+([^\r\n]+)/m)?.[1].trim().slice(0,160) || "考前模拟卷";
  const paper={id:crypto.randomUUID(),title,createdAt:Date.now(),markdown,topics,questions,repairs:{}};
  try { return savePaper(paper); }
  catch { throw new Error("浏览器无法保存考卷，请检查本机存储后再试。"); }
}

export function updateExamPaper(id:string,change:(paper:ExamPaper)=>ExamPaper) {
  const paper=readPaper(window.localStorage.getItem(keyPrefix+id));
  if (!paper) throw new Error("找不到这张考卷，请从往期考卷重新打开。");
  const updated=change(paper);
  try { return savePaper(updated); }
  catch { throw new Error("浏览器无法保存本次作答，请检查本机存储后重试。"); }
}
