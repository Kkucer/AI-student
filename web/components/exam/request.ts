import { record } from "@/lib/learning-agent/state";
import type { PaperGrade, PaperQuestion } from "@/lib/exam/paper";

export async function requestExamWork(body:object, signal:AbortSignal) {
  const response=await fetch("/api/exam-work",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal,
  });
  const result:unknown=await response.json().catch(()=>null);
  if (!response.ok || !record(result)) throw new Error(record(result) && typeof result.message==="string"
    ? result.message : "暂时无法使用考试服务，请稍后重试。");
  return result;
}

export function readGrades(value:unknown,questions:PaperQuestion[]):PaperGrade[] {
  if (!Array.isArray(value) || value.length!==questions.length ||
      !value.every((item,index)=>record(item) && item.questionId===questions[index].id &&
        ["correct","incorrect","unanswered"].includes(String(item.verdict)) &&
        typeof item.feedback==="string" && Array.isArray(item.issues))) {
    throw new Error("没有收到完整的批改，请保留答案后重试。");
  }
  return value as PaperGrade[];
}

export function readMarkdown(value:unknown) {
  if (typeof value!=="string" || !value.trim()) throw new Error("没有收到完整的内容，请重试。");
  return value;
}

export function examError(error:unknown) {
  if (error instanceof DOMException && error.name==="TimeoutError") return "模型响应超时，请稍后重试。";
  return error instanceof Error && !(error instanceof TypeError) ? error.message : "暂时无法连接考试服务，请稍后重试。";
}
