import { diagnosticsKey, materialsKey, notesPrefix, reviewsKey, workbenchKey, type Parts } from "./account-types";
import { sameDiagnosticInput, type MaterialDiagnosticTarget } from "./material-diagnosis";
import type { ReviewRecord } from "./review-store";
import type { Board } from "./study";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function equal(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, index) => equal(item, right[index]));
  return isRecord(left) && isRecord(right) && Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

export function mergeWorkspace(base: Parts, local: Parts, remote: Parts, preference: "local" | "remote" = "local") {
  const parts: Parts = {};
  const conflicts: string[] = [];
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);

  function merge(prior: unknown, current: unknown, incoming: unknown, path: string, reviewRecord = false): unknown {
    if (equal(current, incoming) || equal(prior, incoming)) return current;
    if (equal(prior, current)) return incoming;
    // A review's history and scheduler state describe the same sequence of attempts.
    if (!reviewRecord && isRecord(current) && isRecord(incoming) && (prior === undefined || isRecord(prior))) {
      const before = prior ?? {};
      return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(current), ...Object.keys(incoming)])].flatMap(key => {
        const value = merge(before[key], current[key], incoming[key], path + "/" + key, path === reviewsKey);
        return value === undefined ? [] : [[key, value]];
      }));
    }
    conflicts.push(path);
    return preference === "local" ? current : incoming;
  }

  for (const key of keys) {
    const inputs = [base[key], local[key], remote[key]];
    const isNote = key.startsWith(notesPrefix);
    const values = isNote ? inputs : inputs.map(raw => raw === undefined ? undefined : JSON.parse(raw));
    const chosen = merge(values[0], values[1], values[2], key);
    if (chosen !== undefined) parts[key] = isNote ? String(chosen) : JSON.stringify(chosen);
  }
  return { parts, conflicts };
}

function mergeById<T extends { id: string }>(saved: T[], guest: T[]) {
  const known = new Set(saved.map(item => item.id));
  return [...saved, ...guest.filter(item => !known.has(item.id))];
}

export function mergeGuestWorkspace(saved: Parts, guest: Parts) {
  const parts = { ...guest, ...saved };
  if (saved[workbenchKey] && guest[workbenchKey]) {
    const existing = JSON.parse(saved[workbenchKey]);
    const incoming = JSON.parse(guest[workbenchKey]);
    const sessions = { ...incoming.sessions, ...existing.sessions };
    for (const [key, lesson] of Object.entries(incoming.sessions)) {
      const old = existing.sessions[key];
      if (!old || !isRecord(lesson)) continue;
      sessions[key] = {
        ...old,
        steps: mergeById(old.steps, Array.isArray(lesson.steps) ? lesson.steps : []),
        messages: mergeById(old.messages, Array.isArray(lesson.messages) ? lesson.messages : []),
        drafts: { ...(isRecord(lesson.drafts) ? lesson.drafts : {}), ...old.drafts },
        board: mergeBoards(old.board, lesson.board),
      };
    }
    const materialPractice = incoming.materialPractice || existing.materialPractice
      ? { ...incoming.materialPractice, ...existing.materialPractice } : undefined;
    parts[workbenchKey] = JSON.stringify({ ...existing, lastLesson: existing.lastLesson ?? incoming.lastLesson, sessions, materialPractice });
  }
  if (saved[diagnosticsKey] && guest[diagnosticsKey]) {
    type Report = { id: string; kind: string; text: string; comparison?: MaterialDiagnosticTarget };
    const existing: Report[] = JSON.parse(saved[diagnosticsKey]);
    const incoming: Report[] = JSON.parse(guest[diagnosticsKey]);
    parts[diagnosticsKey] = JSON.stringify(mergeById(existing, incoming.filter(item =>
      !existing.some(other => sameDiagnosticInput(item, other)))));
  }
  if (saved[reviewsKey] && guest[reviewsKey]) {
    parts[reviewsKey] = JSON.stringify(mergeReviews(JSON.parse(saved[reviewsKey]), JSON.parse(guest[reviewsKey])));
  }
  if (saved[materialsKey] && guest[materialsKey]) {
    parts[materialsKey] = JSON.stringify({ ...JSON.parse(guest[materialsKey]), ...JSON.parse(saved[materialsKey]) });
  }
  for (const key of Object.keys(guest).filter(key => key.startsWith(notesPrefix))) {
    if (saved[key] && guest[key] && !saved[key].includes(guest[key])) parts[key] = saved[key] + "\n\n" + guest[key];
  }
  return parts;
}

function mergeReviews(saved: Record<string, ReviewRecord>, guest: Record<string, ReviewRecord>) {
  const merged = { ...guest, ...saved };
  for (const [id, account] of Object.entries(saved)) {
    const incoming = Object.hasOwn(guest, id) ? guest[id] : undefined;
    if (!Array.isArray(account?.history) || !Array.isArray(incoming?.history)) continue;
    const history = mergeById(account.history, incoming.history);
    const addedAt = Date.parse(incoming.addedAt) < Date.parse(account.addedAt) ? incoming.addedAt : account.addedAt;
    if (history.length === account.history.length && addedAt === account.addedAt) continue;

    const accountLast = account.history.at(-1);
    const guestLast = incoming.history.at(-1);
    const accountDate = Date.parse(accountLast?.reviewedAt ?? "");
    const guestDate = Date.parse(guestLast?.reviewedAt ?? "");
    const schedule = guestLast && (!accountLast || guestDate > accountDate) &&
      !account.history.some(attempt => attempt.id === guestLast.id) ? incoming : account;
    const last = schedule.history.at(-1);
    // Keep the last attempt paired with its saved scheduler state.
    const earlier = history.filter(attempt => attempt.id !== last?.id).sort((a, b) => a.reviewedAt.localeCompare(b.reviewedAt));
    merged[id] = { ...schedule, addedAt, history: last ? [...earlier, last] : earlier };
  }
  return merged;
}

function mergedExtent(saved: number, guest: unknown) {
  return typeof guest === "number" && Number.isSafeInteger(guest) && guest > 0 ? Math.max(saved, guest) : saved;
}

function mergeBoards(saved: Board, guest: unknown): Board {
  if (!isRecord(guest) || !Array.isArray(guest.strokes)) return saved;
  // Keep both sets of coordinates and the historical selection bounds in the same frame.
  return {
    ...saved,
    width: mergedExtent(saved.width, guest.width),
    height: mergedExtent(saved.height, guest.height),
    strokes: mergeById(saved.strokes, guest.strokes),
  };
}
