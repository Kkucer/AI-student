import { lessons, lessonPath, type Lesson } from "./lessons";
import { materialPointKey, practiceMarkdown } from "./material-practice";
import { materialNoteHref } from "./material-notes";
import type { PublishedMaterial } from "./material-types";
import { markdownNotes } from "./notebook";
import type { Session } from "./study";

export const notebookFileLimit = 256 * 1024;
export const notebookFileCount = 200;

export type MarkdownFiles = Record<string, string>;
export type MarkdownVersion = string | null;
export type MaterialNotebookNote = {
  material: PublishedMaterial;
  point: PublishedMaterial["points"][number];
  session: Session;
};
export type MarkdownChange = {
  path: string;
  base: MarkdownVersion;
  local: MarkdownVersion;
  external: MarkdownVersion;
  action: "unchanged" | "push" | "pull" | "conflict";
};

export function reservedDirectory(name: string) {
  return /^(?:\.{1,2}|\.git|\.obsidian)$/i.test(name);
}

export function isMarkdownPath(value: string) {
  if (value.length > 480 || !value.isWellFormed() || !/\.(?:md|markdown)$/i.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return false;
  const parts = value.split("/");
  return parts.length <= 16 && parts.every(part => part.length > 0 && !reservedDirectory(part));
}

export function versionAt(files: MarkdownFiles, path: string): MarkdownVersion {
  return Object.hasOwn(files, path) ? files[path] : null;
}

export function planMarkdownSync(base: MarkdownFiles, local: MarkdownFiles, external: MarkdownFiles, paths?: readonly string[]) {
  const present = paths ?? [...new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(external)])];
  return present.filter(isMarkdownPath).sort((a, b) => a.localeCompare(b, "zh-CN")).map((path): MarkdownChange => {
    const original = versionAt(base, path);
    const current = versionAt(local, path);
    const incoming = versionAt(external, path);
    let action: MarkdownChange["action"];
    if (current === incoming) action = "unchanged";
    else if (original !== null && (current === null || incoming === null)) action = "conflict";
    else if (current === original) action = "pull";
    else if (incoming === original) action = "push";
    else action = "conflict";
    return { path, base: original, local: current, external: incoming, action };
  });
}

export function generatedNote(lesson: Lesson, session: Session, extra: string) {
  return {
    path: lesson.id + ".md",
    text: "---\nfeynman-note-id: " + JSON.stringify("lesson:" + lesson.id) +
      "\nfeynman-lesson-id: " + JSON.stringify(lesson.id) +
      "\nfeynman-source: " + JSON.stringify(lessonPath(lesson.id)) + "\n---\n\n" + markdownNotes(lesson, session, extra),
  };
}

export function materialNotebookPath({ material, point }: MaterialNotebookNote) {
  return "导入讲义/" + encodeURIComponent(material.id) + "/" + encodeURIComponent(point.id.toWellFormed()) + ".md";
}

export function generatedMaterialNote(note: MaterialNotebookNote, origin: string) {
  const { material, point, session } = note;
  const source = materialNoteHref({ key: materialPointKey(material, point), materialId: material.id, pointId: point.id });
  const text = "---\nfeynman-note-id: " + JSON.stringify("material:" + material.id + ":" + point.id) +
    "\nfeynman-source: " + JSON.stringify(source) + "\n---\n\n" + practiceMarkdown(material, point, session, origin);
  return { path: materialNotebookPath(note), text };
}

export function linkedLesson(text: string) {
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]{0,4096}?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
  const match = /^feynman-lesson-id:[ \t]*(?:"([a-z-]+)"|'([a-z-]+)'|([a-z-]+))[ \t]*\r?$/m.exec(frontmatter ?? "");
  return lessons.find(lesson => lesson.id === (match?.[1] ?? match?.[2] ?? match?.[3]));
}

export function markdownBytes(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

export async function sourceFileText(file: File) {
  if (file.size > notebookFileLimit) throw new Error(file.name + " 超过 256 KB。请拆分后重新选择。");
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error("无法读取 " + file.name + "，请使用 UTF-8 Markdown。");
  }
}

