import Link from "next/link";
import type { openMaterialDiagnosticFindings } from "@/lib/diagnostics";
import { materialDiagnosticPracticeHref } from "@/lib/material-diagnosis";

export type MaterialDiagnosticLinks = ReturnType<typeof openMaterialDiagnosticFindings>;

export function MaterialDiagnosisLinks({ items, route = [] }: {
  items: MaterialDiagnosticLinks; route?: readonly string[];
}) {
  if (!items.length) return null;
  return <section className="material-diagnostic-links">
    <h3>待补讲的作业卡点</h3>
    <ul>{items.map(item => <li key={item.href}>
      <Link className="text-button" href={item.href}>{item.reportName} · 第 {item.finding.line} 行</Link>
      <Link className="text-button" href={materialDiagnosticPracticeHref(item.target, item.reportId, item.finding.id, route)}>补讲此处</Link>
    </li>)}</ul>
  </section>;
}
