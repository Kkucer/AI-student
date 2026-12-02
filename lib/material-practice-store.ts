"use client";

import { chatDraftKey, emptySession, newStep, updateStudy, type Session } from "./study";
import type { StudentRole, TutorMode, TutorReply } from "./tutor";
import type { ModelProvider } from "./tutor-provider";
import type { MaterialDiagnosticCheck } from "./material-diagnosis";
import type { MaterialNoteSnapshot } from "./material-notes";
import { stepHasContent } from "./notebook";

export function updateMaterialSession(key: string, update: (session: Session) => Session) {
  updateStudy(data => {
    const record = data.materialPractice?.[key];
    const previous = record?.session ?? emptySession;
    const next = update(previous);
    return next === previous ? data : {
      ...data, materialPractice: { ...data.materialPractice, [key]: { ...record, session: next } },
    };
  });
}

export function rememberMaterialNoteSnapshots(sources: { key: string; note: MaterialNoteSnapshot }[]) {
  updateStudy(data => {
    const practice = data.materialPractice;
    if (!practice) return data;
    const updates = sources.flatMap(({ key, note }) => {
      const entry = practice[key];
      return !entry || entry.note || !entry.session.steps.some(stepHasContent) ? [] : [[key, { ...entry, note }]];
    });
    return updates.length ? { ...data, materialPractice: { ...practice, ...Object.fromEntries(updates) } } : data;
  });
}

export function editMaterialStep(key: string, field: "text" | "formula", text: string) {
  updateMaterialSession(key, session => {
    const current = session.steps[0] ?? newStep();
    if (current[field] === text) return session;
    const step = { id: current.id, revision: session.steps.length ? current.revision + 1 : 1, text: current.text, formula: current.formula, [field]: text };
    return { ...session, steps: [step], activeStep: step.id, finishedAt: undefined };
  });
}

export function queueMaterialTurn(key: string, explanation: string, role: StudentRole, mode: TutorMode, provider?: ModelProvider,
  materialCheck?: MaterialDiagnosticCheck) {
  if (!explanation.trim()) return;
  updateMaterialSession(key, session => {
    if (session.pending) return session;
    const step = session.steps[0] ?? { ...newStep(), text: explanation };
    const id = crypto.randomUUID();
    const check = materialCheck ? { materialCheck } : {};
    const next = { step, index: 0, text: explanation, readyAt: Date.now(), requestId: id, tutor: { role, mode, provider }, ...check };
    return {
      ...session, steps: [step], activeStep: step.id, pending: next,
      drafts: { ...session.drafts, [chatDraftKey(session.steps[0] ?? null)]: "" },
      messages: [...session.messages, { id, role: "user", text: explanation, step, index: 0, ...check }],
    };
  });
}

export function concludeMaterialTurn(key: string, requestId: string, reply: TutorReply) {
  updateMaterialSession(key, session => {
    const request = session.pending;
    if (!request || request.requestId !== requestId) return session;
    const current = session.steps[0];
    const matches = current?.id === request.step.id && current.revision === request.step.revision;
    const applied = matches ? (reply.outcome === "unverified" ? current.outcome ?? "unverified" : reply.outcome) : undefined;
    return {
      ...session, pending: null, steps: matches ? [{ ...current, outcome: applied }] : session.steps,
      finishedAt: matches ? applied === "explained" ? session.finishedAt ?? Date.now() : undefined : session.finishedAt,
      messages: [...session.messages, { id: crypto.randomUUID(), role: "student", text: reply.text, step: request.step, index: 0, assessment: reply, replyTo: requestId }],
    };
  });
}

export function failMaterialTurn(key: string, requestId: string, problem: string) {
  updateMaterialSession(key, session => session.pending?.requestId !== requestId ? session : {
    ...session, pending: { ...session.pending, error: problem },
  });
}

export function retryMaterialTurn(key: string, local = false) {
  updateMaterialSession(key, session => {
    const turn = session.pending;
    if (!turn?.error) return session;
    return { ...session, pending: { ...turn, error: undefined, tutor: turn.tutor && local ? { ...turn.tutor, mode: "local" } : turn.tutor } };
  });
}
