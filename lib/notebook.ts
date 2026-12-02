import { lessonPath, type Lesson, type LessonId } from "./lessons";
import type { Message, Session, Step } from "./study";

const related: Record<LessonId, string[]> = {
  work: ["合力分量", "动能定理"],
  "kinetic-energy": ["功", "动能定理"],
  "kinetic-energy-theorem": ["功", "动能", "链式法则", "定积分"],
  "mechanical-energy": ["动能定理", "势能"],
};

export const describeStep = (step: Step) => step.outcome === "explained" ? "已讲清" : step.outcome === "needs-explanation" ? "待补充" : "待验证";
export const sourceLink = (lesson: Lesson, step: Step) => lessonPath(lesson.id) + "#step-" + encodeURIComponent(step.id);
export const stepHasContent = (step: Step) => Boolean(step.text.trim() || step.formula.trim());
export const messagesForStep = (session: Session, step: Step) => session.messages.filter(message => message.step.id === step.id && message.step.revision === step.revision);
export const courseLinks = (id: LessonId) => related[id];

export function stepQuestion(session: Session, step: Step) {
  const replies = messagesForStep(session, step).filter(message => message.role === "student");
  return replies.findLast(message => message.assessment?.outcome === "needs-explanation") ?? replies.findLast(message => !message.assessment);
}

export function listeningUserMessage(session: Session, message: Message, index: number) {
  const matches = (item: Message) => item.role === "user" && item.step.id === message.step.id && item.step.revision === message.step.revision;
  if (message.replyTo) return session.messages.find(item => item.id === message.replyTo && matches(item));
  return session.messages.slice(0, index).findLast(matches);
}

export function markdownNotes(lesson: Lesson, session: Session, extra: string) {
  const content = ["# " + lesson.title, "大学物理 · 功与能 · " + lesson.number, "## 讲义", lesson.prompt, lesson.summary, "$$\n" + lesson.formula + "\n$$"];
  session.steps.forEach((step, index) => {
    if (!stepHasContent(step)) return;
    content.push("## 第 " + (index + 1) + " 步 · " + describeStep(step));
    if (step.text.trim()) content.push(step.text);
    if (step.formula.trim()) content.push("$$\n" + step.formula.replace(/^\s*\$\$([\s\S]*)\$\$\s*$/, "$1").trim() + "\n$$");
    content.push("[返回原步骤](" + new URL(sourceLink(lesson, step), window.location.origin).href + ")");
    for (const message of messagesForStep(session, step)) {
      if (message.role === "user" && message.text === step.text) continue;
      content.push("**" + (message.role === "student" ? "AI 学生" : "我的讲解") + "** " + message.text);
    }
  });
  if (extra.trim()) content.push("## 我的补充", extra.trim());
  content.push("## 关联概念", related[lesson.id].map(title => "[[" + title + "]]").join(" · "));
  return content.join("\n\n") + "\n";
}

export function listeningNotes(lesson: Lesson, session: Session) {
  return session.messages.flatMap((message, index) => {
    if (message.role !== "student") return [];
    const assessment = message.assessment;
    const quote = assessment?.quote ?? listeningUserMessage(session, message, index)?.text;
    const status = assessment ? assessment.outcome === "explained" ? "已讲清" : assessment.outcome === "needs-explanation" ? "待补充" : "待验证" : "课堂回放";
    const source = lessonPath(lesson.id) + "?turn=" + encodeURIComponent(message.id) + "#step-" + encodeURIComponent(message.step.id);
    return [{ id: message.id, number: message.index + 1, revision: message.step.revision, status, source, quote, message }];
  });
}

export function listeningMarkdown(lesson: Lesson, session: Session) {
  const lines = ["# AI 学生听课笔记 · " + lesson.title];
  for (const entry of listeningNotes(lesson, session)) {
    lines.push("## 第 " + entry.number + " 步 · 版本 " + entry.revision + " · " + entry.status);
    lines.push("[查看原对话与推导](" + new URL(entry.source, window.location.origin).href + ")");
    if (entry.quote) lines.push("**原讲解**\n\n> " + entry.quote.replaceAll("\n", "\n> "));
    lines.push(entry.message.text);
    if (entry.message.assessment?.misconception && session.finishedAt) lines.push("**纠错练习澄清**　" + entry.message.assessment.misconception);
  }
  return lines.join("\n\n") + "\n";
}
