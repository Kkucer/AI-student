"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { getConcept, withRelationEdit, type Concept, type CrossRelation, type RelationEdit, type RelationKind } from "@/lib/knowledge";
import { retrySave, updateStudy, useStudy } from "@/lib/study";

const kinds: Record<RelationKind, string> = {
  prerequisite: "先修关系",
  related: "仅作关联",
  hidden: "从个人图谱隐藏",
};

export const relationKindLabel = (kind: RelationKind | undefined) => kind ? kinds[kind] : kinds.prerequisite;

export function CrossRelationDetails({ relation, edit, evidenceHref, onSelect, onClose }: {
  relation: CrossRelation;
  edit?: RelationEdit;
  evidenceHref?: string | null;
  onSelect: (node: Concept) => void;
  onClose: () => void;
}) {
  const [notice, setNotice] = useState("");
  const { error } = useStudy();
  const from = getConcept(relation.from)!;
  const to = getConcept(relation.to)!;

  function write(next?: RelationEdit) {
    updateStudy(data => ({ ...data, crossRelationEdits: withRelationEdit(data.crossRelationEdits, relation, next) }));
    setNotice(next ? "已更新个人图谱与考前路线。" : "已恢复课程默认关系。");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const kind = form.get("kind") as RelationKind;
    if (!Object.hasOwn(kinds, kind)) return;
    const note = String(form.get("note") ?? "").trim().slice(0, 350);
    write(kind === "prerequisite" && !note ? undefined : { kind, note });
  }

  return <aside className="atlas-inspector atlas-relation-inspector" id="relation-inspector" aria-labelledby="relation-title">
    <div className="atlas-relation-header">
      <p className="atlas-inspector-kicker">跨学科关系</p>
      <button type="button" className="text-button" onClick={onClose}>返回知识点</button>
    </div>
    <h2 id="relation-title">{from.name} → {to.name}</h2>
    <p className="atlas-status">{relationKindLabel(edit?.kind)}</p>
    <h3>课程依据</h3>
    <p className="atlas-description">{relation.rationale}</p>
    {evidenceHref && <Link className="text-button" href={evidenceHref}>查看用到它的讲解</Link>}
    <div className="atlas-related">
      {[from, to].map(node => <button type="button" key={node.id} onClick={() => onSelect(node)}>{node.name}</button>)}
    </div>
    {edit?.note && <section><h3>我的校对说明</h3><p className="atlas-description">{edit.note}</p></section>}
    <details className="atlas-relation-editor">
      <summary>校对关系</summary>
      <form onSubmit={submit} key={JSON.stringify(edit ?? null)}>
        <label>在我的图谱中
          <select name="kind" defaultValue={edit?.kind ?? "prerequisite"}>
            {Object.entries(kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </label>
        <label>我的说明
          <textarea name="note" rows={3} maxLength={350} defaultValue={edit?.note} />
        </label>
        <div className="atlas-relation-actions">
          <button type="submit" className="primary-button">保存修改</button>
          {edit && <button type="button" className="text-button" onClick={() => write()}>恢复原关系</button>}
        </div>
      </form>
    </details>
    {notice && <p className="atlas-empty" role={error ? "alert" : "status"}>{error || notice}
      {error && <button type="button" className="text-button" onClick={retrySave}>重试保存</button>}</p>}
  </aside>;
}
