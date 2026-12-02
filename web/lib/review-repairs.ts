import { diagnosticFindings, openMaterialDiagnosticFindings, type DiagnosticReport } from "./diagnostics";
import { conceptLessonHref, getConcept } from "./knowledge";
import { materialDiagnosticPracticeHref } from "./material-diagnosis";
import { materialPointKey, type MaterialPracticeRecords } from "./material-practice";
import type { PublishedMaterial } from "./material-types";
import type { LessonId } from "./lessons";
import type { Session } from "./study";

export type RepairSource = { reportId: string; findingId: string };

export type RepairGroup = {
  id: string; name: string; subject: string;
  items: {
    name: string; line: number; question: string; reportHref: string; practiceHref?: string;
    prepare?: RepairSource;
  }[];
};

export function reviewRepairs(materials: PublishedMaterial[], reports: DiagnosticReport[], sessions: Partial<Record<LessonId, Session>>,
  practice?: MaterialPracticeRecords) {
  const groups = new Map<string, RepairGroup>();
  const published = new Map(materials.flatMap(material => material.points.map(point =>
    [materialPointKey(material, point), { name: point.title, subject: material.title }] as const)));

  function add(id: string, name: string, subject: string, item: RepairGroup["items"][number]) {
    const group = groups.get(id) ?? { id, name, subject, items: [] };
    group.items.push(item);
    groups.set(id, group);
  }

  for (const item of diagnosticFindings(reports, sessions)) {
    if (!item.open) continue;
    const concept = getConcept(item.conceptId);
    if (!concept) continue;
    const step = concept.lessonId && sessions[concept.lessonId]?.steps.find(step => step.id === item.stepId);
    add(concept.id, concept.name, concept.subject, {
      name: item.reportName, question: item.question, line: item.line, reportHref: item.href,
      practiceHref: step ? conceptLessonHref(concept, step) ?? undefined : undefined,
      prepare: !step && concept.lessonId ? { reportId: item.reportId, findingId: item.id } : undefined,
    });
  }
  for (const item of openMaterialDiagnosticFindings(reports, practice)) {
    const source = published.get(item.target.edition);
    if (!source) continue;
    add(item.target.edition, source.name, source.subject, {
      name: item.reportName, question: item.finding.question, line: item.finding.line, reportHref: item.href,
      practiceHref: materialDiagnosticPracticeHref(item.target, item.reportId, item.finding.id),
    });
  }
  return [...groups.values()];
}
