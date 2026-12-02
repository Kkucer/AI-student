import { lessons } from "./lessons";
import { analyzeNotesLocal, maxNotesLength, validateModelMarks, type NoteMark } from "./derivation-notes";
import { isStudentRole, type StudentRole } from "./tutor";
import { personaPrompt } from "./tutor-personas";
import { rubrics, tutorModelConfiguration } from "./tutor-server";
import type { ModelCredential, ModelProvider } from "./tutor-provider";
import { requestStructuredModel } from "./tutor-provider-server";

export type NotesTurn = {
  requestId: string;
  lessonId: string;
  text: string;
  role: StudentRole;
  provider?: ModelProvider;
  historyTopic?: string;
};

export type NotesAnalysis = { marks: NoteMark[]; mode: "model"; model: string };

const hints = ["substitution", "units-alone", "dimension", "limit", "assumptions", "integration", "example", "justification"] as const;

const schema = {
  type: "object", additionalProperties: false, required: ["marks"],
  properties: {
    marks: {
      type: "array", maxItems: 8,
      items: {
        type: "object", additionalProperties: false, required: ["quote", "question", "hint"],
        properties: {
          quote: { type: "string" }, question: { type: "string" }, hint: { type: "string", enum: hints },
        },
      },
    },
  },
};

export function validNotesTurn(input: unknown): input is NotesTurn {
  const turn = input as NotesTurn;
  return !!turn && typeof turn.requestId === "string" && typeof turn.lessonId === "string" &&
    lessons.some(lesson => lesson.id === turn.lessonId) && typeof turn.text === "string" && !!turn.text.trim() &&
    turn.text.length <= maxNotesLength && isStudentRole(turn.role);
}

export async function getNotesAnalysis(turn: NotesTurn, credential?: ModelCredential, fetcher: typeof fetch = fetch): Promise<NotesAnalysis> {
  const config = tutorModelConfiguration(credential);
  if (!config) throw new Error("model disabled");
  const lesson = lessons.find(item => item.id === turn.lessonId);
  if (!lesson) throw new Error("unknown lesson");
  const raw = await requestStructuredModel(config.judge, {
    name: "notes_analysis", schema,
    instructions: personaPrompt(turn.role, { analysis: true, lesson: lesson.title, rubric: rubrics[lesson.id] }),
    input: { lesson: lesson.title, prompt: lesson.prompt, notes: turn.text },
    maxOutputTokens: 1600, timeoutMs: 15000,
  }, fetcher) as { marks?: unknown };
  const marks = validateModelMarks(turn.text, raw?.marks);
  // 本地规则发现的量纲、极限问题始终保留，避免模型漏掉。
  const local = analyzeNotesLocal(lesson.id, turn.text, turn.role, turn.historyTopic)
    .filter(mark => mark.hint === "dimension" || mark.hint === "limit");
  for (const mark of local) if (!marks.some(item => item.quote === mark.quote)) marks.push(mark);
  return { marks: marks.slice(0, 8), mode: "model", model: config.judge.model };
}
