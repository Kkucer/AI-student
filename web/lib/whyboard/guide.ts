import { normalizeMarkdownMath } from "../markdown-math";
import { hasOnly, isRecord, readable } from "./validation";

export type Entry = "intro" | "read" | "try";
export type Exercise = {
  prompt: string;
  choices: string[];
  correct: "A" | "B" | "C";
  hint: string;
  explanation: string;
};
export type Guide = {
  entry: Entry;
  lead: string;
  checks: { focus: string; main: Exercise; retry: Exercise }[];
  practice: Exercise;
};
export const letters = ["A", "B", "C"] as const;

/** Normalize only unambiguous option labels. Never guess an answer from its index or wording. */
export function choiceLetter(value:unknown) {
  if (typeof value!=="string" || value.length>12) return;
  const letter=value.trim().toUpperCase();
  return letters.find(item=>item===letter);
}

function validText(value: unknown, max: number): value is string {
  return readable(value, max) && !/!\[|<\s*\/?\s*(?:img|iframe|script|object|svg|video|audio)\b/i.test(value);
}
const markdown = (text: string) => normalizeMarkdownMath(text.trim(), true);

function exercise(input: unknown): Exercise | undefined {
  if (!isRecord(input) || !hasOnly(input, ["prompt", "choices", "correct", "hint", "explanation"]) ||
      !validText(input.prompt, 700) || !validText(input.hint, 380) || !validText(input.explanation, 900) ||
      !Array.isArray(input.choices) || input.choices.length !== letters.length ||
      !input.choices.every(item => validText(item, 300) && !/\]\s*(?:\(|\[)|https?:\/\/|www\.|<[^>]+@[^>]+>/i.test(item))) return;
  const correct=choiceLetter(input.correct);
  if (!correct) return;
  const choices = input.choices.map(markdown);
  if (new Set(choices.map(value => value.replace(/\s/g, ""))).size !== choices.length) return;
  return { prompt: markdown(input.prompt), choices, correct, hint: markdown(input.hint), explanation: markdown(input.explanation) };
}

/** Run on model output as well as a restored lesson. Answers are tied to the original question. */
export function readGuide(input: unknown): Guide | undefined {
  if (!isRecord(input) || !hasOnly(input, ["entry", "lead", "checks", "practice"]) ||
      (input.entry !== "intro" && input.entry !== "read" && input.entry !== "try") ||
      !validText(input.lead, 650) || !Array.isArray(input.checks) || !input.checks.length || input.checks.length > 3) return;
  const practice = exercise(input.practice);
  if (!practice) return;
  const prompts = new Set([practice.prompt]);
  const checks: Guide["checks"] = [];
  for (const check of input.checks) {
    if (!isRecord(check) || !hasOnly(check, ["focus", "main", "retry"]) || !validText(check.focus, 80)) return;
    const main = exercise(check.main), retry = exercise(check.retry);
    if (!main || !retry || main.prompt === retry.prompt || prompts.has(main.prompt) || prompts.has(retry.prompt)) return;
    const focus = check.focus.trim();
    if (checks.some(item => item.focus === focus)) return;
    checks.push({focus, main, retry});
    prompts.add(main.prompt);
    prompts.add(retry.prompt);
  }
  return {entry: input.entry, lead: markdown(input.lead), checks, practice};
}

export function questionFor(guide: Guide, key: string) {
  if (key === "practice") return guide.practice;
  const match = /^(main|retry)-([0-2])$/.exec(key);
  return match ? guide.checks[Number(match[2])]?.[match[1] === "retry" ? "retry" : "main"] : undefined;
}
export function correctChoice(item: Exercise) {
  return item.choices[letters.indexOf(item.correct)];
}

/** Only explicit requests override the model. A previously studied topic can still need a full explanation. */
export function learningEntry(question: string, proposed: Entry, previouslyPassed = false): Entry {
  const q = question.replace(/\s+/g, "");
  if (/(?:别|不想|不要|不用)(?:先|再)?(?:给我)?(?:考(?!虑)|测|出题|做题|答题|自测|复习)/.test(q)) return "read";
  if (/(?:别|不想|不要|不用)(?:先|再)?(?:给我)?(?:讲|解释|看讲解|看答案|从头|完整推导)/.test(q)) return "try";
  if (/先(?:让我|我)?(?:自己)?(?:试(?:试|一下|一试|$)|做(?:题|一道)|答题|练(?:练|习|一练)|考(?:我|考)|测(?:测|一下|一测))|先(?:给我)?出(?:一道|几道|个)?题|让我先来|我想自己试/.test(q)) return "try";
  if (/先(?:给我|让我|我想)?(?:看|听)?(?:完整|详细)?(?:讲|解释|推导|过程|答案)|从头|从零|零基础|没(?:有)?基础|初学者|我是(?:新手|小白)|第一次(?:学|接触|了解|听|看)|从没学|没学过|(?:我|完全|一点也)不(?:会|懂|明白)|看不懂|完整(?:推导|讲解)/.test(q)) return "read";
  if (/复习|考考我|自测|测一测|测试一下|出(?:一道|几道|个)?题|练一练/.test(q)) return "try";
  if (proposed !== "intro") return proposed;
  if (previouslyPassed && q.length<=36 && !/[？?]|为什么|怎么|怎样|是什么|如何|解释|讲讲|推导|证明|原理|不理解/.test(q)) return "try";
  return "intro";
}
