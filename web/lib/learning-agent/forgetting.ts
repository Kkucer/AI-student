export interface MemoryEstimate {
  at: number;
  initial: number;
  strength: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAYS = 24 * HOUR;
const shape = 1.25;
const coefficient = 1.84;
export const reviewThreshold = .70;

const profiles = {
  read: { initial: .81, scale: 1 },
  learned: { initial: .90, scale: 1.12 },
  "assisted-step": { initial: .80, scale: 1.02 },
  "shown-step": { initial: .76, scale: .98 },
  "independent-step": { initial: .91, scale: 1.15, retrieval: .12 },
  recall: { initial: .96, scale: 1.42, retrieval: .30 },
  mistake: { initial: .64, scale: .84 },
  "failed-review": { initial: .56, scale: .72 },
  "partial-review": { initial: .65, scale: .86 },
  "assisted-review": { initial: .83, scale: 1 },
  "self-completed-review": { initial: .80, scale: 1 },
  "review-pass": { initial: .97, scale: 1.32, retrieval: .55 },
  "strong-review": { initial: .99, scale: 1.52, retrieval: .72 },
};
export type MemoryEvidence = keyof typeof profiles;

// Ebbinghaus' 1885 logarithmic form, shifted to start at t=0 and scaled
// by the topic's estimated initial recall and strength.
// https://doi.org/10.1371/journal.pone.0120644
export function retentionAt(memory: MemoryEstimate, now: number) {
  const elapsed = Math.max(0, now - memory.at) / memory.strength;
  return memory.initial * coefficient / (coefficient + Math.log10(1 + elapsed) ** shape);
}

export function reviewAt(memory: MemoryEstimate) {
  if (memory.initial <= reviewThreshold) return memory.at;
  const logTime = (coefficient * (memory.initial / reviewThreshold - 1)) ** (1 / shape);
  return memory.at + Math.ceil(memory.strength * (10 ** logTime - 1));
}

export function updateMemory(previous: MemoryEstimate | null, evidence: MemoryEvidence, at: number): MemoryEstimate {
  const profile = profiles[evidence];
  const before = previous ? retentionAt(previous, at) : profile.initial;
  // Reopening a text is weaker evidence than producing an answer. Preserve a
  // better estimate already backed by the learner's recent performance.
  if (evidence === "read" && previous) return previous;
  const bonus = "retrieval" in profile ? profile.retrieval * (1 - before) : 0;
  const strength = (previous?.strength ?? 6 * HOUR) * (profile.scale + bonus);
  return { at, initial: profile.initial, strength: Math.max(20 * MINUTE, Math.min(365 * DAYS, strength)) };
}
