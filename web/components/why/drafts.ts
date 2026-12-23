// Keep unfinished input in this tab only. It never counts as a submitted answer.
const questionKey = "whyboard:question-draft:v1";
const answerPrefix = "whyboard:answer-draft:v1:";
export const liveLessonPrefix="whyboard:live-lesson:v1:";

export function answerDraftKey(sessionId: string, item: string) {
  return answerPrefix + sessionId + ":" + item;
}

export function readDraft(key = questionKey) {
  try { return sessionStorage.getItem(key) ?? ""; }
  catch { return ""; }
}
export function saveDraft(text: string, key = questionKey) {
  try {
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch { /* The active input remains usable if storage is unavailable. */ }
}
export function clearDrafts() {
  sessionStorage.removeItem(questionKey);
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith(answerPrefix) || key.startsWith(liveLessonPrefix)) sessionStorage.removeItem(key);
  }
}
