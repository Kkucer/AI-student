import { BoardError } from "./validation";
import type { CheckReply, Plan, Step } from "./types";

export function position(plan: Plan, stepId: string): number {
  const index = plan.steps.findIndex(step => step.id === stepId);
  if (index < 0) throw new BoardError(409, "这一步不在当前推导路径上，请重新打开题目。");
  return index;
}
export function retry(stepId: string, message: string): CheckReply {
  return { kind: "check", verdict: "retry", message, completedStepIds: [], nextStepId: stepId };
}
export function advance(plan: Plan, current: number, target: number, joins: string[], feedback?: string): CheckReply {
  const completedStepIds = plan.steps.slice(current, target + 1).map(step => step.id);
  const rejoinStepId = completedStepIds.find(id => joins.includes(id));
  const verdict = rejoinStepId ? "rejoin" : current === target ? "next" : "skip";
  const message = feedback ?? {
    rejoin: "两条路线在这里得到了相同的结论，已经汇回主线。",
    next: "这一步成立。", skip: "你已经推到了后面的结论，路径已移到对应的位置。",
  }[verdict];
  return { kind: "check", verdict, message, completedStepIds, nextStepId: plan.steps[target + 1]?.id ?? null,
    ...(rejoinStepId && { rejoinStepId }) };
}
export function branchReply(plan: Plan, current: number, rejoinStepId: string, message: string): CheckReply {
  return { kind: "check", verdict: "branch", message, plan, rejoinStepId, completedStepIds: [plan.steps[current].id], nextStepId: plan.steps[current + 1].id };
}
export function writtenAnswer(steps: Step[], introduction = "") {
  return [introduction, ...steps.map(step => step.result)].filter(Boolean).join("\n\n");
}
