"use client";

import {
  applyEditRelation, conceptCatalog, describeAction, localAgent, normalizeActions, planFromActions, relationCatalog,
  type AgentAction, type AgentContext, type AgentResult,
} from "./agent";
import { conceptLinkId, crossRelations, relationEdit } from "./knowledge";
import type { LessonId } from "./lessons";
import { addReviewIds } from "./review-store";
import { readStudy, setNotesText, setRelationEdits, setReviewPlan, type TutorContext } from "./study";
import { workspaceOwner } from "./workspace-storage";

export type AgentRun = { reply: string; applied: string[]; undo: () => void; mode: "local" | "model" };

async function askModel(lessonId: LessonId, instruction: string, tutor: TutorContext, statusOf: (id: string) => string): Promise<AgentResult> {
  const study = readStudy();
  const response = await fetch("/api/tutor/agent", {
    method: "POST", headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      requestId: crypto.randomUUID(), lessonId, instruction, expectedOwner: workspaceOwner(),
      notes: study.sessions[lessonId]?.notes?.text ?? "", role: tutor.role, provider: tutor.provider,
      status: Object.fromEntries(conceptCatalog(statusOf).map(item => [item.id, item.status])),
      relations: Object.fromEntries(crossRelations.map(link => [conceptLinkId(link), relationEdit(study.crossRelationEdits, link)?.kind ?? "prerequisite"])),
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "Agent 未完成。");
  return { reply: String(result.reply?.reply ?? ""), actions: normalizeActions(result.reply?.actions) };
}

/** 执行 Agent 的动作，并返回撤销函数。加入复习不会被撤销，因为复习记录可能已被其他操作使用。 */
export async function runAgent(lessonId: LessonId, instruction: string, tutor: TutorContext, statusOf: (id: string) => string, forceLocal = false): Promise<AgentRun> {
  const before = readStudy();
  const notes = before.sessions[lessonId]?.notes?.text ?? "";
  const context: AgentContext = {
    lessonId, notes, role: tutor.role, now: Date.now(), concepts: conceptCatalog(statusOf), relations: relationCatalog(before.crossRelationEdits),
  };
  const useModel = tutor.mode === "model" && !forceLocal;
  const result = useModel ? await askModel(lessonId, instruction, tutor, statusOf) : localAgent(instruction, context);
  const owner = workspaceOwner();
  if (owner !== workspaceOwner()) throw new Error("当前工作区已切换。");

  const applied: string[] = [];
  const snapshot = { notes, plan: before.reviewPlan, edits: before.crossRelationEdits };
  let notesChanged = false;
  let planChanged = false;
  let editsChanged = false;
  let edits = before.crossRelationEdits;
  const reviews: string[] = [];
  let text = notes;

  for (const action of result.actions as AgentAction[]) {
    if (action.tool === "organize_notes") { text = action.text; notesChanged = true; }
    else if (action.tool === "append_note") { text = text + (text && !text.endsWith("\n") ? "\n\n" : "") + action.text; notesChanged = true; }
    else if (action.tool === "add_review") reviews.push(action.conceptId);
    else if (action.tool === "edit_relation") { edits = applyEditRelation(edits, action); editsChanged = true; }
    else if (action.tool === "plan_item") planChanged = true;
    applied.push(describeAction(action));
  }
  if (notesChanged) setNotesText(lessonId, text);
  if (reviews.length) addReviewIds(reviews);
  if (planChanged) setReviewPlan(planFromActions(result.actions, Date.now(), result.reply));
  if (editsChanged) setRelationEdits(edits);

  return {
    reply: result.reply || (applied.length ? "已完成。" : "这次没有可执行的动作。"), applied, mode: useModel ? "model" : "local",
    undo() {
      if (workspaceOwner() !== owner) return;
      if (notesChanged) setNotesText(lessonId, snapshot.notes);
      if (planChanged) setReviewPlan(snapshot.plan);
      if (editsChanged) setRelationEdits(snapshot.edits);
    },
  };
}
