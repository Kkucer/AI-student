export const attachmentCount = 4;
export const attachmentTextLimit = 6000;
export const studyImageSide = 2400;
export const studyImageUrlLimit = 2_400_000;

const markdown = ["md", "markdown"] as const;
const plain = [...markdown, "txt", "tex", "csv", "tsv", "json", "xml"] as const;
export const convertible = ["pdf", "docx", "pptx", "xlsx", "xls", "html", "htm"] as const;
const images = ["png", "jpg", "jpeg", "webp"] as const;
export const attachmentAccept = [...plain, ...convertible, ...images].map(ext => "." + ext).join(",");

// The original file stays in the form. Only resolveStudyMaterials may turn it into a model image.
export type StudyMaterial = { name: string; text: string; ocrFile?: File; image?: string; photoMode?: "auto" | "direct" };
export type ReadyStudyAttachment = StudyMaterial & { id: string; scope?: string; status: "ready"; notice?: string };

export function studyEvidence(text: string, materials: readonly StudyMaterial[] = []) {
  return [text, ...materials.map(material => material.text)].filter(Boolean).join("\n\n");
}

export function fileExtension(name: string) {
  return /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";
}

export function attachmentTextLimitForName(name: string) {
  return markdown.some(extension => extension === fileExtension(name)) ? 15_000 : attachmentTextLimit;
}

export function attachmentDisplayName(name: string) {
  const cleaned = cleanAttachmentText(name).replace(/\s+/g, " ");
  if (!cleaned) return "未命名文件";
  if (cleaned.length <= 160) return cleaned;
  const extension = fileExtension(cleaned);
  const suffix = extension && extension.length < 159 ? "." + extension : "";
  return cleaned.slice(0, 160 - suffix.length) + suffix;
}

export function importKind(extension: string) {
  if (plain.some(ext => ext === extension)) return "text";
  if (images.some(ext => ext === extension)) return "image";
  if (convertible.some(ext => ext === extension)) return "document";
  return undefined;
}

export function cleanAttachmentText(value: string) {
  return value.replace(/\p{Cc}/gu, character =>
    character === "\t" || character === "\n" || character === "\r" ? character : " ").trim();
}
