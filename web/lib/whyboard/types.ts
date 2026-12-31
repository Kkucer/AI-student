import type { AtlasCandidate, AtlasPlacement } from "../knowledge-atlas/placement";
import type { StudyFocus } from "../knowledge-atlas/study-focus";
import type { StudyMaterial } from "./attachments";
import type { PrerequisiteMistake } from "./prerequisite-mistakes";
import type { Guide } from "./guide";
import type { NodeLesson } from "./nodes";
import type { ProofReading } from "./free-proof";

export type PlanSource = "local" | "model";
export type StudyMode = "auto" | "derivation" | "concept";
export type SupportField = "subject" | "suggestions" | "links" | "prerequisites" | "connections";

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
  /** New lessons use an empty array. Older saved lessons may still include a step-by-step path. */
  steps: Step[];
  answer: string;
  overview?: string;
  suggestions: string[];
  links?: string[];
  atlas?: AtlasPlacement;
  missingSupport?: SupportField[];
  guide?: Guide;
  concept?: ConceptPlan;
  prerequisiteNotes?: { title: string; body: string }[];
};

export type ConceptSection = { id: string; title: string; body: string };
export type ConceptPlan = Pick<Plan, "id" | "question" | "title" | "subject" | "source" | "suggestions" | "atlas" | "guide" | "overview" | "missingSupport"> & {
  prerequisites: string[];
  prerequisiteNotes?: { title: string; body: string }[];
  sections: ConceptSection[];
  links: string[];
};
export type Example = Pick<Plan, "id" | "title" | "subject" | "question"> & { formula: string };
type StudyContext = { source?: PlanSource; memory?: string };
export type StartRequest = StudyContext & { action: "start"; question: string; guided?: boolean; autoFlow?: boolean; hidePreview?:true; mode?: StudyMode; withConcept?: boolean; materials?: StudyMaterial[]; materialReference?: string; atlasTopics?: AtlasCandidate[]; atlasTarget?: string; studyFocus?: StudyFocus };
export type StartReply = ({ kind: "derivation"; plan: Plan } | { kind: "concept"; message: string; plan: ConceptPlan }) & { pages?: import("./flow").PageKind[] };
export type ResumeRequest = StudyContext & { action:"resume"; source:"model"; lesson:Record<string,unknown>; target:string; model:string };
export type ResumeReply = { kind:"resumed"; planId:string };
export type PrepareStage = "all" | "guide" | "atlas" | "nodes" | "concept" | "derivation";
export type PrepareRequest = StudyContext & { action: "prepare"; planId: string; stage?: PrepareStage; atlasTopics?: AtlasCandidate[]; atlasTarget?: string; studyFocus?: StudyFocus; retryFields?:SupportField[] };
export type LessonSupport = Required<Pick<Plan,"prerequisiteNotes"|"suggestions"|"links">>;
export type PrepareReply =
  | { kind: "prepared"; planId:string; stage:"concept"|"derivation"; supplement:ConceptPlan|Plan }
  | { kind: "prepared"; planId: string; stage: "nodes"; lesson: NodeLesson }
  | { kind: "prepared"; planId: string; stage: "guide"; guide: Guide }
  | { kind: "prepared"; planId: string; stage: "atlas"; atlas?: AtlasPlacement; subject: string; support?:LessonSupport; missingSupport?:SupportField[] }
  | { kind: "prepared"; planId: string; stage: "all"; guide: Guide; atlas: AtlasPlacement; subject: string };
type AssessmentContext = StudyContext & { prerequisites?: AtlasCandidate[] };
export type ReviewStyle="first"|"hint"|"strict"|"compare";
export type RecognizeRequest = AssessmentContext & { action:"recognize"; source:"model"; planId:string; text:string; materials?:StudyMaterial[]; review?:boolean; style?:ReviewStyle };
export type RecognizeReply = ProofReading & {kind:"findings"; feedback?:string; hasMistake?:boolean; prerequisiteMistakes?:PrerequisiteMistake[]};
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
export type StudyActivity = {page:"derivation"|"concept"|"recall"|"quiz"|"nodes"|"guide"; focus?:string};
type Question = StudyContext & { planId: string; question: string; history?: ChatTurn[]; activity?:StudyActivity; draft?:string; materials?:StudyMaterial[] };
export type AskRequest = Question & { action: "ask"; stepId?: string; quote?: string };
export type ConceptAskRequest = Question & { action: "conceptAsk"; sectionId?: string; quote?: string };
export type AskReply = { kind: "answer"; message: string };
export type GradeRequest = AssessmentContext & { action: "grade"; planId: string; text: string };
/** UTF-16 offsets into the unmodified submitted Markdown, [start,end). */
export type ConceptAnnotation = { start: number; end: number; quote: string; comment: string };
export type GradeReply = { kind: "grade"; passed: boolean; summary: string; annotations: ConceptAnnotation[]; missing: string[]; prerequisiteMistakes?: PrerequisiteMistake[] };
export type RespondRequest = AssessmentContext & { action: "respond"; planId: string; key: string; text: string };
export type RespondReply = { kind: "response"; passed: boolean; feedback: string; prerequisiteMistakes?: PrerequisiteMistake[] };
export type IntegrateRequest=StudyContext & {
  action:"integrate";source:"model";planId:string;view:"derivation"|"concept";
  question:string;answer:string;quote?:string;
};
export type Addition={sectionId:string;paragraph:number;excerpt:string;body:string};
export type IntegrateReply={kind:"integrated";addition:Addition|null};
export type LessonRequest = IntegrateRequest | PrepareRequest | RecognizeRequest | CheckRequest | AskRequest | ConceptAskRequest | GradeRequest | RespondRequest;
export type ChallengeType="gap"|"condition"|"bridge"|"method";
export type Challenge={reason:ChallengeType;quote:string;question:string;hint:string};
export type ListenRequest=StudyContext & {
  source:"model";action:"listen";topic:string;text:string;
  previous?:string[];
  recent?:string;
  focus?:Pick<Challenge,"quote"|"question">;
};
export type ListenReply={kind:"quiet"} | ({kind:"challenge"} & Challenge) | {kind:"resolved";quote:string;summary:string};
export type ChapterSource={id:string;title:string;text:string};
export type ChapterRequest=StudyContext & {source:"model";action:"chapter";book:string;title:string;lessons:ChapterSource[]};
export type ChapterOutline={title:string;introduction:string;order:{id:string;lead:string}[];summary:string};
export type ChapterReply={kind:"chapter";outline:ChapterOutline};
export type BookRequest=StudyContext & {source:"model";action:"composeBook";divide:boolean;focus:string;lessons:ChapterSource[];target?:"markdown";materials?:StudyMaterial[]};
export type NoteTopic={name:string;prerequisites:string[]};
export type BookReply={kind:"book";title:string;subject?:string;topic?:NoteTopic;parts:{title:string;body:string;ids:string[]}[]};
export type ReadingRequest = StudyContext & {source:"model";action:"reading"} & (
  | {mode:"organize"; selections:string[]}
  | {mode:"annotate"; question:string; lines:string[]; history?:ChatTurn[]; cropPng?:string; screen?:true; topics?:string[]}
  | {mode:"note";question:string;answer:string;topic:string;recent:{title:string;subject:string;excerpt:string}[]}
  | {mode:"ask"|"hint"|"explain"|"feedback";question:string;quote:string;draft?:string;history?:ChatTurn[]}
);
export type ReadingOutline = {kind:"readingOutline";title:string;subject:string;concepts:string[]};
export type ReadingNote = {kind:"readingNote";match:number;title:string;subject:string;heading:string;body:string};
export type ReadingAnnotation = {
  knowledge?:{match:number;title:string;subject:string};
  kind:"annotation";lines:number[];style:"none"|"underline"|"circle"|"highlight";message:string;
  ink?:"blue"|"mint"|"violet"|"gold"|"red";
  regions?:{left:number;top:number;right:number;bottom:number}[];
  latex?:string;
  steps?:string[];
  diagram?:{points:{x:number;y:number;label:string}[];edges:{from:number;to:number;arrow:boolean}[]};
};
export type OcrCheckRequest = StudyContext & {action:"inspectOcr";source:"model";pages:string[]};
export type OcrCheckReply = {kind:"ocrCheck";pages:number[]};
export type BoardRequest = StartRequest | ResumeRequest | LessonRequest | ListenRequest | ChapterRequest | BookRequest | ReadingRequest | OcrCheckRequest;
