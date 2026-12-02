import Link from "next/link";
import { statusLabel } from "@/lib/knowledge";
import type { PrerequisiteSuggestion } from "@/lib/prerequisite-guide";
import "./prerequisite-guide.css";

export function PrerequisiteGuide({ items }: { items: PrerequisiteSuggestion[] }) {
  if (!items.length) return null;
  return <section className="prerequisite-guide" aria-label="建议先补">
    <h3>建议先补</h3>
    <ul>{items.map(item => <li key={item.id}>
      <div className="prerequisite-guide-title">
        <Link className="text-button" href={item.href}>{item.title}</Link>
        <span className={"atlas-status status-" + item.status}>{statusLabel[item.status]}</span>
      </div>
      <p>{item.course}{item.crossSubject && " · 跨学科先修"}</p>
      <p aria-label="先修路径">{item.path.join(" → ")}</p>
      {item.reasons.length > 0 && <details>
        <summary>查看先修依据</summary>
        {item.reasons.map(reason => <div className="prerequisite-reason" key={reason.from + " → " + reason.to}>
          <p>{reason.from} → {reason.to}</p>
          {reason.source ? <blockquote>{reason.text}</blockquote> : <p>{reason.text}</p>}
          {reason.note && <p>我的备注 · {reason.note}</p>}
          {reason.source && <Link className="text-button" href={reason.source.href}>{reason.source.name}</Link>}
        </div>)}
      </details>}
    </li>)}</ul>
  </section>;
}
