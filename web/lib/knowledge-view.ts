"use client";

import { diagnosticFindings, useDiagnosticReports } from "./diagnostics";
import { mapStatus, type Concept } from "./knowledge";
import { reviewCards, useReviewClock, useReviewRecords } from "./review-store";
import { useStudy } from "./study";

export function useKnowledgeView() {
  const { data, ready } = useStudy();
  const reports = useDiagnosticReports();
  const records = useReviewRecords();
  const now = useReviewClock();
  const findings = diagnosticFindings(reports, data.sessions).filter(item => item.open);
  const cards = reviewCards(data.sessions, records);
  const signals = {
    gaps: new Set(findings.map(item => item.conceptId)),
    due: new Set(cards.filter(card => Date.parse(card.dueAt) <= now).map(card => card.node.id)),
  };
  return { data, ready, findings, cards, records, now, signals, status: (node: Concept) => mapStatus(node, data.sessions, signals) };
}
