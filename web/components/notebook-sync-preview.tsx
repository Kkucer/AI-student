"use client";

import { useState } from "react";
import type { MarkdownChange } from "@/lib/notebook-sync";

export type NotebookDecision = { choice: "local" | "external" } | { choice: "merge"; text: string };
export type NotebookDecisions = Record<string, NotebookDecision | undefined>;

function versionLabel(version: string | null) {
  return version ?? "此处没有文件。";
}

function CompareNotes({ change, writable, canMerge, choice, choose }: {
  change: MarkdownChange; writable: boolean; canMerge: boolean; choice?: NotebookDecision;
  choose: (decision: NotebookDecision | undefined) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return <details onToggle={event => setExpanded(event.currentTarget.open)} className="notebook-comparison">
    <summary>{change.local === null || change.external === null ? "查看缺失文件和旧版本" : "比较两个版本"}</summary>
    {expanded && <>
      <div className="notebook-compare-columns">
        <div><strong>工作台</strong><pre>{versionLabel(change.local)}</pre></div>
        <div><strong>外部文件</strong><pre>{versionLabel(change.external)}</pre></div>
      </div>
      {change.base !== null && <details className="notebook-compare-base"><summary>上次同步版本</summary><pre>{change.base}</pre></details>}
      <div className="journal-actions">
        {change.local !== null && writable && <button className="secondary-button" type="button" aria-pressed={choice?.choice === "local"}
          onClick={() => choose({ choice: "local" })}>{change.external === null ? "恢复到外部目录" : "用工作台版本"}</button>}
        {change.external !== null && <button className="secondary-button" type="button" aria-pressed={choice?.choice === "external"}
          onClick={() => choose({ choice: "external" })}>用外部版本</button>}
        {canMerge && <button className="secondary-button" type="button" aria-pressed={choice?.choice === "merge"}
          onClick={() => choose({ choice: "merge", text: change.local ?? change.external ?? "" })}>手动合并</button>}
        {choice && <button className="text-button" type="button" onClick={() => choose(undefined)}>取消选择</button>}
      </div>
      {choice?.choice === "merge" && <label className="notebook-merge-label">合并后的 Markdown
        <textarea className="journal-editor notebook-markdown" value={choice.text} spellCheck={false}
          onChange={event => choose({ choice: "merge", text: event.currentTarget.value })}/></label>}
    </>}
  </details>;
}

export function NotebookSyncPreview({ changes, target, writable, filesOnly, choices, onChoice, apply, busy, unsaved }: {
  changes: MarkdownChange[]; target: string; writable: boolean; filesOnly: boolean;
  choices: NotebookDecisions; onChoice: (path: string, decision: NotebookDecision | undefined) => void;
  apply: () => void; busy: boolean; unsaved: boolean;
}) {
  if (!changes.length) return <p role="status" className="journal-meta">文件内容一致，无需同步。</p>;
  const selected = changes.filter(change => choices[change.path]);
  return <div className="notebook-plan">
    <div className="journal-bar"><h3>同步预览</h3><span className="journal-meta">{target}</span></div>
    <ul className="notebook-change-list">{changes.map(change => {
      const allowed = change.action === "pull" || (change.action === "push" && writable);
      const choice = choices[change.path];
      return <li key={change.path} className="notebook-change">
        <div className="journal-bar">
          {allowed ? <label className="notebook-change-label">
            <input type="checkbox" checked={Boolean(choice)} onChange={event => onChoice(change.path,
              event.currentTarget.checked ? { choice: change.action === "pull" ? "external" : "local" } : undefined)}/>
            <strong>{change.path}</strong>
          </label> : <strong className="notebook-path">{change.path}</strong>}
          <span className="journal-meta">{change.action === "conflict" ?
            change.local === null || change.external === null ? "文件缺失 · 需确认" : "两边均已修改"
            : change.action === "pull" ? "导入工作台" : writable ? "写入外部文件" : "等待外部写入权限"}</span>
        </div>
        {change.action === "conflict" && <CompareNotes change={change} writable={writable} canMerge={writable || filesOnly}
          choice={choice} choose={decision => onChoice(change.path, decision)}/>}
      </li>;
    })}</ul>
    <div className="journal-bar notebook-plan-footer">
      <span className="journal-meta">{selected.length ? "已选 " + selected.length + " 份" : "选择要应用的文件"}{unsaved ? " · 请先保存笔记编辑" : ""}</span>
      <button type="button" className="primary-button" disabled={!selected.length || busy || unsaved} onClick={apply}>应用所选更改</button>
    </div>
  </div>;
}

