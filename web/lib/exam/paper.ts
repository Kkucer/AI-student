import type { ExamTopicProfile } from "./plan";

export type PaperTopic = Pick<ExamTopicProfile,"id"|"title"|"subject"|"summary">;
export type PaperQuestion = {id:string; label:string; text:string};
export type PaperIssue = {topicId:string; quote:string; feedback:string; reference:string};
export type PaperGrade = {questionId:string; verdict:"correct"|"incorrect"|"unanswered"; feedback:string; issues:PaperIssue[]};
export type PaperSubmission = {id:string; answer:string; grades:PaperGrade[]};
export type RepairAttempt = {id:string; answer:string; method:"original"|"variant"; grade:PaperGrade; variant?:string};
export type PaperRepair = {variant?:string; attempts:RepairAttempt[]};
export type ExamPaper = {
  id:string; title:string; createdAt:number; markdown:string; topics:PaperTopic[]; questions:PaperQuestion[];
  submission?:PaperSubmission; repairs:Record<string,PaperRepair>;
};

export const examAnswerLimit = 40_000;

export function paperQuestions(markdown:string):PaperQuestion[] {
  // These headings are emitted by the generator. The two fallbacks cover older and loosely formatted output.
  const headings=[...markdown.matchAll(/^(#{2,6})[ \t]+(第[ \t]*[0-9一二三四五六七八九十]+[ \t]*题(?:[^\r\n]*)?)\r?$/gm)];
  const numbered=[...markdown.matchAll(/^([0-9]+)[.)、．][ \t]+([^\r\n]+)\r?$/gm)];
  const sections=[...markdown.matchAll(/^##[ \t]+([^\r\n]+)\r?$/gm)];
  const markers=headings.length ? headings : numbered.length ? numbered : sections;
  const result=markers.flatMap((match,index)=>{
    const begin=match.index+(headings.length || !numbered.length ? match[0].length : 0);
    const body=markdown.slice(begin,markers[index+1]?.index ?? markdown.length)
      .replace(/\n#{1,2}[ \t]+[\s\S]*$/,"").trim();
    const label=headings.length ? match[2].match(/^第[ \t]*[0-9一二三四五六七八九十]+[ \t]*题/)?.[0] : undefined;
    return body ? [{id:"q"+(index+1),label:label || "第 "+(index+1)+" 题",text:body}] : [];
  });
  if (result.length) return result;
  const single=markdown.replace(/^#[ \t]+[^\n]+/,"").trim();
  return single ? [{id:"q1",label:"第 1 题",text:single}] : [];
}

export function wrongQuestions(paper:ExamPaper) {
  const grades=new Map(paper.submission?.grades.map(grade=>[grade.questionId,grade]));
  return paper.questions.filter(question=>{
    const original=grades.get(question.id);
    return original && original.verdict!=="correct";
  });
}

export function questionResolved(paper:ExamPaper,id:string) {
  return !!paper.repairs[id]?.attempts.some(attempt=>attempt.grade.verdict==="correct");
}

export function paperStatus(paper:ExamPaper) {
  if (!paper.submission) return "未提交";
  return wrongQuestions(paper).some(question=>!questionResolved(paper,question.id)) ? "有错题" : "完成";
}
