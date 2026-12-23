"use client";

import { useEffect, useRef } from "react";
import { ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { InlineMath } from "@/components/inline-math";
import { labelText } from "@/lib/markdown-math";
import { statusNames } from "@/lib/knowledge-atlas/graph";
import type { StatusFilter } from "@/lib/knowledge-atlas/explore";
import type { AtlasNode, AtlasStatus } from "@/lib/knowledge-atlas/topics";
import { TopicCheck } from "./topic-check";

const states = Object.keys(statusNames) as AtlasStatus[];

export type Filters = {query: string; subject: string; status: StatusFilter};
export const noFilters: Filters = { query: "", subject: "", status: "all" };

type Props = {
  nodes: AtlasNode[];
  subjects: readonly string[];
  matches: ReadonlySet<string>;
  selected?: string;
  active: boolean;
  checkedIds?: ReadonlySet<string>;
  onBulk: (include: boolean) => void;
  filters: Filters;
  onFilter: (filters: Filters) => void;
  onSelect: (id: string) => void;
  onLocate: () => void;
};

export function Directory({ nodes, subjects, matches, selected, active, checkedIds, onBulk, filters, onFilter, onSelect, onLocate }: Props) {
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const {query, subject, status} = filters;
  const filtering = Boolean(query.trim() || subject || status !== "all");
  const groups = new Map(subjects.map(name => [name, [] as AtlasNode[]]));
  for (const node of nodes) if (matches.has(node.id)) groups.get(node.subject)?.push(node);
  const count = checkedIds ? [...matches].filter(id => checkedIds.has(id)).length : 0;
  const all = count > 0 && count === matches.size;
  const scope = query.trim() || status !== "all" ? "筛选结果" : subject || "全部知识点";
  useEffect(() => {
    const parent = list.current;
    const row = parent?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    if (!parent || !row) return;
    const group = row.closest("details");
    if (group) group.open = true;
    const view = parent.getBoundingClientRect();
    const entry = row.getBoundingClientRect();
    if (entry.top < view.top + 36 || entry.bottom > view.bottom - 4) {
      parent.scrollTop += entry.top - view.top - view.height / 2;
    }
  }, [selected, matches]);
  return <aside className="ka-directory" aria-label="知识点目录">
    <div className="ka-index-tools">
      <form role="search" className="ka-search" onSubmit={event => { event.preventDefault(); onLocate(); }}>
        <Search size={16} aria-hidden="true"/>
        <input type="search" ref={search} aria-label="搜索知识点" placeholder="搜索知识点" value={query}
          onChange={event => onFilter({...filters, query:event.target.value})}/>
        {query && <button type="button" onClick={() => { onFilter({...filters, query:""}); search.current?.focus(); }}
          aria-label="清除搜索"><X size={15}/></button>}
      </form>
      <div className="ka-index-filters">
        <label><select aria-label="按学科筛选" value={subject} onChange={event => onFilter({...filters, subject:event.target.value})}>
          <option value="">全部学科</option>
          {subjects.map(name => <option value={name} key={name}>{name}</option>)}
        </select><ChevronDown size={13}/></label>
        <label><select aria-label="按学习状态筛选" value={status} onChange={event => onFilter({...filters, status:event.target.value as StatusFilter})}>
          <option value="all">全部状态</option>
          {states.map(state => <option value={state} key={state}>{statusNames[state]}</option>)}
        </select><ChevronDown size={13}/></label>
      </div>
      {filtering && <div className="ka-results"><span role="status">匹配 {matches.size} 个知识点</span>
        <button type="button" onClick={() => onFilter(noFilters)}>重置</button></div>}
      {checkedIds && <button type="button" className="ka-check-all" role="checkbox" disabled={!matches.size}
        aria-checked={all || (count ? "mixed" : false)} aria-label={(all ? "取消全选" : "全选") + scope}
        onClick={() => onBulk(!all)}>
        <TopicCheck checked={all || (count ? "mixed" : false)}/>
        <span>{all ? "取消全选" : filtering ? "全选当前结果" : "全选知识点"}</span>
        <small>{count} / {matches.size}</small>
      </button>}
    </div>
    <div className="ka-index-list" ref={list}>
      {Array.from(groups, ([name, items]) => items.length > 0 && <details key={name} open>
        <summary><ChevronDown size={14}/>{name}<small>{items.length}</small></summary>
        {items.map(node => {
          const title = labelText(node.title);
          return <button key={node.id} type="button" className="ka-index-row" data-topic={node.id} data-status={node.status}
            aria-label={`${title}，${statusNames[node.status]}`} title={`${title} · ${statusNames[node.status]}`}
            aria-current={selected === node.id} role={checkedIds ? "checkbox" : undefined} aria-checked={checkedIds?.has(node.id)}
            aria-pressed={checkedIds ? undefined : selected === node.id && active}
            aria-controls={checkedIds ? "exam-actions" : "ka-topic-details"} onClick={() => onSelect(node.id)}>
            {checkedIds && <TopicCheck checked={checkedIds.has(node.id)}/>}
            <i className="ka-dot" aria-hidden="true"/><span><InlineMath text={node.title}/></span>
            {!checkedIds && selected === node.id && <ChevronRight size={15} aria-hidden="true"/>}
          </button>;
        })}
      </details>)}
    </div>
  </aside>;
}
