export const examQuestionTypes = ["选择题","填空题","判断题","简答题","解答题","证明题"] as const;
export type ExamQuestionType = (typeof examQuestionTypes)[number];

export const defaultExamQuestionTypes:readonly ExamQuestionType[] = ["选择题","填空题","解答题"];

export function isExamQuestionType(value:unknown):value is ExamQuestionType {
  return examQuestionTypes.some(type=>type===value);
}
