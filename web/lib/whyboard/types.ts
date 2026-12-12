import type { AtlasCandidate, AtlasPlacement } from "../knowledge-atlas/placement";
import type { StudyFocus } from "../knowledge-atlas/study-focus";
import type { StudyMaterial } from "./attachments";
import type { PrerequisiteMistake } from "./prerequisite-mistakes";

export type PlanSource = "local" | "model";
export type StudyMode = "auto" | "derivation" | "concept";

export type Step = {
  id: string;
  title: string;
  hint: string;
  /** A compact mathematical conclusion for the path. Optional on saved v1 sessions. */
  conclusion?: string;
  /** Explained result, used in the full solution. */
  result: string;
};

export type Plan = {
  id: string;
  question: string;
  title: string;
  subject: string;
  source: PlanSource;
  steps: Step[];
  answer: string;
  suggestions: string[];
  links?: string[];
  atlas?: AtlasPlacement;
};

export type ConceptSection = { id: string; title: string; body: string };
export type ConceptPlan = Pick<Plan, "id" | "question" | "title" | "subject" | "source" | "suggestions" | "atlas"> & {
  prerequisites: string[];
  prerequisiteNotes?: { title: string; body: string }[];
  sections: ConceptSection[];
  links: string[];
};
export type Example = Pick<Plan, "id" | "title" | "subject" | "question"> & { formula: string };
type StudyContext = { source?: PlanSource; memory?: string };
export type StartRequest = StudyContext & { action: "start"; question: string; mode?: StudyMode; materials?: StudyMaterial[]; materialReference?: string; atlasTopics?: AtlasCandidate[]; atlasTarget?: string; studyFocus?: StudyFocus };
export type StartReply = { kind: "derivation"; plan: Plan } | { kind: "concept"; message: string; plan: ConceptPlan };
type AssessmentContext = StudyContext & { prerequisites?: AtlasCandidate[] };
export type CheckRequest = AssessmentContext & { action: "check"; planId: string; stepId: string; text: string; materials?: StudyMaterial[] };
export type Verdict = "retry" | "next" | "skip" | "branch" | "rejoin";
export type CheckReply = {
  kind: "check";
  verdict: Verdict;
  message: string;
  completedStepIds: string[];
  nextStepId: string | null;
  plan?: Plan;
  rejoinStepId?: string;
  prerequisiteMistakes?: PrerequisiteMistake[];
};
export type ChatTurn = { role: "user" | "assistant"; content: string };
type Question = StudyContext & { planId: string; question: string; history?: ChatTurn[] };
export type AskRequest = Question & { action: "ask"; stepId?: string; draft?: string };
export type ConceptAskRequest = Question & { action: "conceptAsk"; sectionId?: string; quote?: string };
export type AskReply = { kind: "answer"; message: string };
export type GradeRequest = AssessmentContext & { action: "grade"; planId: string; text: string };
/** UTF-16 offsets into the unmodified submitted Markdown, [start,end). */
export type ConceptAnnotation = { start: number; end: number; quote: string; comment: string };
export type GradeReply = { kind: "grade"; passed: boolean; summary: string; annotations: ConceptAnnotation[]; missing: string[]; prerequisiteMistakes?: PrerequisiteMistake[] };
export type BoardRequest = StartRequest | CheckRequest | AskRequest | ConceptAskRequest | GradeRequest;
