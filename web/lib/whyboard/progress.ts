import type { LearningInput, TopicMemory } from "../learning-agent/state";
import { readAtlasPlacement } from "../knowledge-atlas/placement";
import { correctChoice, letters, questionFor, type Guide } from "./guide";
import type { ConceptPlan, Plan, RespondReply } from "./types";
import { isRecord, readable } from "./validation";

type Phase = "intro" | "read" | "test" | "fix" | "done" | "paused" | "practice" | "result";
type Support = "direct" | "read" | "hint" | "retry";
export type Attempt = {
  key: string;
  answer: string;
  passed: boolean;
  support: Support;
  feedback?: string;
};
export type Progress = {
  phase: Phase;
  read: boolean;
  hints: string[];
  attempts: Attempt[];
};
export const supportLabel: Record<Support,string> = {
  direct:"独立答对", read:"看过讲解后答对", hint:"借助提示答对", retry:"补讲后答对",
};
export function beginGuide(guide: Guide): Progress {
  return {phase: guide.entry === "try" ? "test" : guide.entry, read:false, hints:[], attempts:[]};
}
export function passedChecks(progress: Progress) {
  return progress.attempts.filter(item => item.passed && item.key !== "practice");
}

/** Opening a topic, reading it, or completing part of a lesson is not an independent check. */
export function hasIndependentPass(topic: TopicMemory | undefined, focusId?: string) {
  if (!topic || topic.status === "weak") return false;
  return topic.events.some(event => !event.assisted && event.studyFocus?.id === focusId &&
    (event.kind === "review-pass" || (event.kind === "learned" && event.id === "guide:" + event.sessionId + ":completed")));
}

export function currentKey(progress: Progress) {
  if (progress.phase === "practice" || progress.phase === "result") return "practice";
  const index = passedChecks(progress).length;
  const last = progress.attempts.at(-1);
  if (progress.phase === "fix" && last) return last.key;
  return (last?.key === "main-" + index ? "retry-" : "main-") + index;
}
export function nextAttempt(guide: Guide, progress: Progress, answer: number | {text:string; reply:RespondReply}): Attempt {
  const key = currentKey(progress);
  const exercise = questionFor(guide,key);
  if (!exercise || (progress.phase !== "test" && progress.phase !== "practice")) throw new Error("请重新打开本题。");
  const support = progress.hints.includes(key) ? "hint"
    : key === "practice" ? "direct"
    : progress.attempts.at(-1)?.passed === false ? "retry"
    : progress.read ? "read" : "direct";
  if (typeof answer === "number") {
    if (!letters[answer]) throw new Error("这个选项不存在。");
    return {key, answer:exercise.choices[answer], passed:letters[answer] === exercise.correct, support};
  }
  return {key,answer:answer.text,passed:answer.reply.passed,feedback:answer.reply.feedback,support};
}

export type GuideAction = "read" | "try" | "pause" | "hint" | "practice" | "summary" | Attempt;
export function moveGuide(guide: Guide, state: Progress, action: GuideAction): Progress {
  const checked = passedChecks(state).length;
  const done = checked === guide.checks.length;
  if (typeof action === "object") {
    if ((state.phase !== "test" && state.phase !== "practice") || action.key !== currentKey(state)) return state;
    const phase = state.phase === "practice" ? "result" : !action.passed ? "fix" : checked + 1 === guide.checks.length ? "done" : "test";
    return {...state,phase,attempts:[...state.attempts,action]};
  }
  switch (action) {
    case "read": return {...state,phase:"read"};
    case "pause": return done ? state : {...state,phase:"paused",read:state.read || state.phase === "read"};
    case "try": return {...state,phase:done ? "done" : "test",read:state.read || state.phase === "read"};
    case "hint": {
      const key = currentKey(state);
      if ((state.phase !== "test" && state.phase !== "practice") || state.hints.includes(key)) return state;
      return {...state,hints:[...state.hints,key]};
    }
    case "practice": return done ? {...state,phase:state.attempts.at(-1)?.key === "practice" ? "result" : "practice"} : state;
    case "summary": return done ? {...state,phase:"done"} : state;
  }
}

/** Ignore a damaged progress snapshot rather than discarding the underlying lesson. */
export function restoreProgress(guide: Guide, raw: unknown): Progress {
  const empty = beginGuide(guide);
  if (!isRecord(raw) || typeof raw.read !== "boolean" || !Array.isArray(raw.hints) ||
      !raw.hints.every(key=>typeof key==="string" && questionFor(guide,key)) ||
      !Array.isArray(raw.attempts) || typeof raw.phase !== "string" ||
      !["intro","read","test","fix","done","paused","practice","result"].includes(raw.phase)) return empty;
  let index = 0;
  let retry = false;
  let practice = false;
  for (const item of raw.attempts) {
    if (practice || !isRecord(item) || typeof item.key !== "string" || !questionFor(guide,item.key) ||
        !readable(item.answer,1200) || typeof item.passed !== "boolean" ||
        (item.feedback !== undefined && !readable(item.feedback,1200)) ||
        typeof item.support !== "string" || !Object.hasOwn(supportLabel,item.support)) return empty;
    practice = item.key === "practice";
    if (practice ? index !== guide.checks.length : item.key !== (retry ? "retry-" : "main-") + index) return empty;
    retry = !item.passed && !retry;
    if (!practice && item.passed) index++;
  }
  const phase=raw.phase as Phase;
  if (phase==="intro" && (raw.attempts.length || raw.hints.length || raw.read)) return empty;
  if (phase === "fix" && raw.attempts.at(-1)?.passed !== false) return empty;
  if (phase !== "read" && ["practice","result","done"].includes(phase) !== (index === guide.checks.length)) return empty;
  if ((phase === "result" && !practice) || (phase === "practice" && practice)) return empty;
  return {phase,read:raw.read,hints:raw.hints,attempts:raw.attempts};
}

export function progressLabel(guide: Guide, state: Progress) {
  const count = passedChecks(state).length;
  if (state.phase === "practice") return "加练中";
  if (count === guide.checks.length) return state.attempts.at(-1)?.key === "practice" ? "已完成加练" : "初步学习完成";
  if (state.phase === "read") return "阅读中";
  if (state.phase === "fix") return "待巩固";
  if (count) return "关键问题 " + count + " / " + guide.checks.length;
  return state.read ? "已读讲解" : state.phase === "test" ? "尝试中" : "待继续";
}

export function lessonBase(plan: Plan | ConceptPlan, sessionId: string) {
  const atlas = readAtlasPlacement(plan.atlas);
  return {
    sessionId, source:plan.source, subject:plan.subject, question:plan.question,
    mode: "steps" in plan ? "derivation" as const : "concept" as const,
    title: atlas?.title ?? plan.title, topicId: atlas?.topicId ?? plan.id.replace(/^concept:/,""),
    parentIds:atlas?.parentIds, studyFocus:atlas?.studyFocus,
  };
}

export function guideEvents(
  plan: Plan | ConceptPlan, sessionId: string, guide: Guide, state: Progress, action: GuideAction,
): LearningInput[] {
  const base = lessonBase(plan, sessionId);
  const prefix = "guide:" + sessionId + ":";
  const events: LearningInput[] = [];
  if (!state.read && state.phase === "read" && (action === "try" || action === "pause")) {
    events.push({...base,kind:"learned",id:prefix+"read",assessment:"read",detail:"读完了完整讲解。"});
  }
  if (action !== "hint" && typeof action !== "object") return events;
  const key = currentKey(state);
  const question = questionFor(guide,key);
  if (!question) return events;
  const practice = key === "practice";
  const index = passedChecks(state).length;
  const stepTitle = practice ? "变式练习" : guide.checks[index].focus;
  const context = {...base,stepId:practice ? "guide-practice" : "guide-" + index,stepTitle,
    reviewPrompt:question.prompt,reviewAnswer:correctChoice(question) + "\n\n" + question.explanation};
  if (action === "hint") {
    events.push({...context,id:prefix+"hint:"+key,kind:"hint",hintAction:"method",detail:question.hint});
    return events;
  }
  const id = prefix + "answer:" + state.attempts.length;
  const detail = action.passed ? supportLabel[action.support] + "。" : "这一步需再核对。";
  events.push({...context,id,kind:action.passed ? "step-pass" : "mistake",attemptId:id,
    detail:detail+(action.feedback ?? question.explanation),evidence:action.answer,assisted:action.support!=="direct"});
  if (!practice && action.passed && index + 1 === guide.checks.length) {
    const assisted = action.support !== "direct" || passedChecks(state).some(item => item.support !== "direct");
    events.push({...base,id:prefix+"completed",kind:"learned",assisted,detail:"初步学习完成。已答对本次的关键问题。"});
  }
  return events;
}
