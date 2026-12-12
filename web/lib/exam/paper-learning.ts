"use client";

import { getTopic } from "../knowledge-atlas/topics";
import { recordLearning } from "../learning-agent/memory";
import type { ExamPaper, PaperGrade, PaperQuestion } from "./paper";

export function syncPaperLearning(paper:ExamPaper) {
  if (!paper.submission) return;
  const original=new Map(paper.submission.grades.map(grade=>[grade.questionId,grade]));

  function writeIssues(question:PaperQuestion,grade:PaperGrade,id:string,answer:string,prompt:string) {
    const records:{topicId:string;eventId:string}[]=[];
    if (grade.verdict!=="incorrect") return records;
    for (const issue of grade.issues) {
      const topic=paper.topics.find(item=>item.id===issue.topicId);
      if (!topic || !issue.quote || !answer.includes(issue.quote)) continue;
      const eventId="exam-mistake:"+paper.id+":"+question.id+":"+id;
      recordLearning({
        topicId:topic.id,title:topic.title,subject:topic.subject,source:getTopic(topic.id)?.source ?? "model",
        kind:"exam-mistake",id:eventId,sessionId:paper.id,stepId:question.id,stepTitle:question.label,
        attemptId:id+":"+question.id,detail:issue.feedback,evidence:issue.quote,reviewPrompt:prompt,reviewAnswer:issue.reference,
      });
      records.push({topicId:topic.id,eventId});
    }
    return records;
  }

  for (const question of paper.questions) {
    const grade=original.get(question.id);
    if (!grade) continue;
    const records=writeIssues(question,grade,paper.submission.id,paper.submission.answer,question.text);
    for (const attempt of paper.repairs[question.id]?.attempts ?? []) {
      if (attempt.grade.verdict!=="correct") {
        records.push(...writeIssues(question,attempt.grade,attempt.id,attempt.answer,attempt.variant || question.text));
        continue;
      }
      for (const {topicId,eventId} of records) {
        const topic=paper.topics.find(item=>item.id===topicId)!;
        recordLearning({
          topicId,title:topic.title,subject:topic.subject,source:getTopic(topicId)?.source ?? "model",
          kind:"exam-corrected",id:"exam-corrected:"+eventId,reviewOf:eventId,sessionId:paper.id,
          stepId:question.id,stepTitle:question.label,attemptId:attempt.id,detail:attempt.method==="variant" ? "完成错题变式" : "完成原题重做",
        });
      }
      break;
    }
  }
}
