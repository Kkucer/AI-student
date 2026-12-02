"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { locationLabel, type MaterialBlock, type MaterialJob, type MaterialRecognition } from "@/lib/material-types";
import { readRecognitionRecords, saveRecognitionRecord } from "@/lib/material-recognition-store";
import {
  batchRecognitionTargets, loadImageRecognitionModel, materialRecognitionInput, modelImageRecognitionId, recognizeMaterialImageWithModel,
  recognizeMaterialPages, type ImageRecognitionModel, type RecognitionRecord, type RecognitionRecords,
} from "@/lib/material-recognition";
import { useStudy } from "@/lib/study";
import { modelProviders, supportsModelImages } from "@/lib/tutor-provider";
import { workspaceOwner } from "@/lib/workspace-storage";
import { MathPreview } from "./math";

export function useMaterialRecognition(job: MaterialJob) {
  const owner = workspaceOwner() ?? "guest";
  const scope = job.id;
  const [records, setRecords] = useState<RecognitionRecords>({});
  const [loaded, setLoaded] = useState(false);
  const [active, setActive] = useState<{ page?: string }>();
  const [openResult, setOpenResult] = useState("");
  const [problem, setProblem] = useState("");
  const [unsavedCount, setUnsavedCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const retrying = useRef(false);
  const unsaved = useRef(new Map<string, RecognitionRecord>());

  useEffect(() => {
    const request = new AbortController();
    if (job.format === "markdown") return;
    void readRecognitionRecords(owner, scope).then(items => {
      if (!request.signal.aborted) setRecords(items);
    }, () => {
      if (!request.signal.aborted) setProblem("暂时无法读取已有识别结果。");
    }).finally(() => {
      if (!request.signal.aborted) setLoaded(true);
    });
    return () => {
      request.abort();
      pending.current?.abort();
      pending.current = null;
    };
  }, [owner, scope, job.format]);

  async function storeResult(id: string, record: RecognitionRecord) {
    unsaved.current.set(id, record);
    try {
      await saveRecognitionRecord(owner, scope, id, record);
      if (unsaved.current.get(id) === record) unsaved.current.delete(id);
    } catch { /* Retain this result for a local save retry. */ }
    setUnsavedCount(unsaved.current.size);
  }

  const batch = batchRecognitionTargets(job, records);
  async function start(source?: MaterialBlock, model?: ImageRecognitionModel) {
    const startingOwner = workspaceOwner();
    if (!loaded || pending.current || retrying.current || (startingOwner ?? "guest") !== owner) return;
    const input = source && materialRecognitionInput(job, source);
    const targets = source ? input ? [{ source, input }] : [] : batch;
    if (!targets.length || (model && input?.kind !== "image")) return;
    const controller = new AbortController();
    pending.current = controller;
    setProblem("");
    setActive({});
    function assertWorkspace() {
      if (workspaceOwner() !== startingOwner) controller.abort();
      controller.signal.throwIfAborted();
    }
    async function run() {
      // A second tab may have finished some pages before this tab obtained the lock.
      const latest: RecognitionRecords = await readRecognitionRecords(owner, scope).catch(() => ({}));
      assertWorkspace();
      setRecords(previous => ({ ...previous, ...latest, ...Object.fromEntries(unsaved.current) }));
      async function saveResult(id: string, record: RecognitionRecord) {
        assertWorkspace();
        const previous = unsaved.current.get(id) ?? latest[id] ?? records[id];
        if ("problem" in record && previous && "result" in previous) {
          setProblem(record.problem);
          return;
        }
        setRecords(previous => ({ ...previous, [id]: record }));
        if (source && "result" in record) setOpenResult(id);
        await storeResult(id, record);
      }
      if (model && source && input?.kind === "image") {
        setActive({ page: source.id });
        const result = await recognizeMaterialImageWithModel(input.file, model, startingOwner, controller.signal);
        await saveResult(modelImageRecognitionId(source.id), { result });
        return;
      }
      const remaining = source ? targets : targets.filter(({ source }) => {
        const entry = latest[source.id];
        return !entry || !("result" in entry);
      });
      await recognizeMaterialPages(remaining, {
        rasterPdf: !source, signal: controller.signal,
        onPage: block => {
          assertWorkspace();
          setActive({ page: block.id });
        },
        onResult: saveResult,
      });
    }
    try {
      if (navigator.locks) await navigator.locks.request("feynman-material-recognition", { ifAvailable: true }, lock => {
        if (!lock) throw new Error("另一个标签页正在识别，请稍后继续。");
        return run();
      });
      else await run();
    } catch (error) {
      if (!controller.signal.aborted) setProblem(error instanceof Error && error.name !== "TypeError" ? error.message : "无法连接识别服务，请稍后继续。");
    } finally {
      if (pending.current === controller) {
        setActive(undefined);
        pending.current = null;
      }
    }
  }

  return {
    records, batch, loaded, active, problem, openResult, unsavedCount, saving, start,
    stop: () => pending.current?.abort(),
    retrySave: async () => {
      if (pending.current || retrying.current || (workspaceOwner() ?? "guest") !== owner) return;
      retrying.current = true;
      setSaving(true);
      try {
        for (const [id, record] of [...unsaved.current]) await storeResult(id, record);
      } finally {
        retrying.current = false;
        setSaving(false);
      }
    },
  };
}

function RecognitionSuggestion({ suggestion, title, open, adoptText, onAdopt }: {
  suggestion: MaterialRecognition; title: string; open: boolean; adoptText: boolean; onAdopt: (result: MaterialRecognition) => void;
}) {
  const [adopted, setAdopted] = useState<MaterialRecognition>();
  const canAdoptText = adoptText && !!suggestion.text;
  const canAdopt = canAdoptText || suggestion.formulas.length > 0;
  return <details open={open || undefined} className="material-recognition-result">
    <summary>{title}</summary>
    {suggestion.text && <pre>{suggestion.text}</pre>}
    {suggestion.formulas.map((formula, index) => <MathPreview key={index} source={formula} />)}
    {(canAdopt || adopted === suggestion) && <button type="button" className="text-button" disabled={adopted === suggestion}
      onClick={() => { onAdopt(suggestion); setAdopted(suggestion); }}>
      {adopted === suggestion ? "已加入当前草稿" : canAdoptText ? "采用摘录与可用公式" : "加入识别出的公式"}
    </button>}
  </details>;
}

type PhotoModelCheck = { model: ImageRecognitionModel | null } | { error: string };

function ModelPhotoControl({ disabled, hasRecognitionProblem, onStart }: {
  disabled: boolean; hasRecognitionProblem: boolean; onStart: (model: ImageRecognitionModel) => void;
}) {
  const { data } = useStudy();
  const provider = data.tutorProvider ?? "openai";
  const mode = data.tutorMode;
  const owner = workspaceOwner();
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ scope: string; value: PhotoModelCheck }>();
  const scope = JSON.stringify([owner, provider, mode, revision]);
  const check = result?.scope === scope ? result.value : undefined;

  useEffect(() => {
    if (!open || mode !== "model") return;
    const controller = new AbortController();
    const finish = (value: PhotoModelCheck) => {
      if (!controller.signal.aborted) setResult({ scope, value });
    };
    void loadImageRecognitionModel(controller.signal).then(model => finish({ model }), () => finish({
      error: "暂时无法检查图片识别模型。",
    }));
    return () => controller.abort();
  }, [mode, open, scope]);

  function recheck() {
    setRevision(value => value + 1);
  }
  const settingsLink = <Link className="text-button" href="/settings">在设置中启用支持图片的模型</Link>;
  let content;
  if (mode !== "model") {
    content = <p>{settingsLink}</p>;
  } else if (!check) {
    content = <p className="material-muted" role="status">正在检查识别模型…</p>;
  } else if ("error" in check) {
    content = <p className="material-muted" role="status">{check.error} <button type="button" className="text-button" onClick={recheck}>重试检查</button></p>;
  } else {
    const model = check.model;
    if (!model) {
      content = <p className="material-muted">当前模型连接不可用。{settingsLink}</p>;
    } else if (model.provider !== provider) {
      content = <p className="material-muted">模型服务商已更换。{settingsLink}</p>;
    } else if (!supportsModelImages(model.provider, model.model)) {
      content = <p className="material-muted">当前模型 {model.model} 无法用于图片识别。{settingsLink}</p>;
    } else {
      content = <>
        <p className="material-muted">发送当前图片的识别图给 {modelProviders[model.provider].label} · {model.model}。返回的文字和公式先供你核对。</p>
        <div className="material-photo-actions">
          <button type="button" className="secondary-button" disabled={disabled} onClick={() => onStart(model)}>发送图片识别</button>
          {hasRecognitionProblem && <button type="button" className="text-button" disabled={disabled} onClick={recheck}>重新检查模型</button>}
        </div>
      </>;
    }
  }
  return <details className="material-recognition-result material-photo-model" onToggle={event => {
    const expanded = event.currentTarget.open;
    if (!expanded) setResult(undefined);
    setOpen(expanded);
  }}>
    <summary>用 AI 识别手写公式</summary>
    {content}
  </details>;
}

export function MaterialRecognitionControls({ job, source, state, onAdopt }: {
  job: MaterialJob; source: MaterialBlock; state: ReturnType<typeof useMaterialRecognition>;
  onAdopt: (source: MaterialBlock, result: MaterialRecognition) => void;
}) {
  const input = materialRecognitionInput(job, source);
  const entry = state.records[source.id];
  const suggestion = entry && "result" in entry ? entry.result : undefined;
  const modelId = modelImageRecognitionId(source.id);
  const modelEntry = input?.kind === "image" ? state.records[modelId] : undefined;
  const localRecords = job.blocks.map(block => state.records[block.id]);
  const completed = localRecords.filter(record => record && "result" in record).length;
  const failed = localRecords.filter(record => record && "problem" in record).length;
  if (!input && !state.batch.length && !state.active && !completed && !failed) return null;
  const adoptText = !source.text.trim() && !source.transcript?.trim();
  const current = job.blocks.find(block => block.id === state.active?.page);
  const batchLabel = job.format === "pptx" ? "识别待转录幻灯片" : "识别待转录页面";
  const offerBatch = state.batch.length > 1 || state.batch.some(target => completed > 0 || target.source.id !== source.id);

  return <div className="material-recognition">
    {input && <button type="button" className="secondary-button" disabled={!state.loaded || !!state.active || state.saving}
      onClick={() => void state.start(source)}>
      {entry && "problem" in entry ? "重试当前位置" : input.kind === "image" ? "自动识别图片" : input.kind === "slide" ? "自动识别本张" : "自动识别本页"}
    </button>}
    {offerBatch && <button type="button" className="secondary-button"
      disabled={!state.loaded || !!state.active || state.saving} onClick={() => void state.start()}>
      {batchLabel}（{state.batch.length}）
    </button>}
    {state.active && <button type="button" className="text-button" onClick={state.stop}>暂停识别</button>}
    {(state.active || completed > 0 || failed > 0) && <p className="material-muted material-recognition-progress" role="status">
      {state.active && (current ? "正在识别" + locationLabel(current.location) + " · " : "正在准备识别 · ")}
      {completed} 个已识别{failed > 0 && " · " + failed + " 个可重试"}
    </p>}
    {state.problem && <p role="alert" className="validation">{state.problem}</p>}
    {state.unsavedCount > 0 && <p role="status" className="material-recognition-progress">
      {state.unsavedCount} 个结果待保存 <button type="button" className="text-button" disabled={!!state.active || state.saving}
        onClick={() => void state.retrySave()}>重试保存结果</button>
    </p>}
    {entry && "problem" in entry && <p role="status" className="validation">{entry.problem}</p>}
    {suggestion && <RecognitionSuggestion suggestion={suggestion} adoptText={adoptText} open={state.openResult === source.id}
      title={suggestion.engine === "docling" ? "核对 Docling 识别结果" : "核对本机识别结果"} onAdopt={result => onAdopt(source, result)} />}
    {input?.kind === "image" && <ModelPhotoControl disabled={!state.loaded || !!state.active || state.saving} hasRecognitionProblem={!!state.problem}
      onStart={model => void state.start(source, model)} />}
    {modelEntry && "result" in modelEntry && <RecognitionSuggestion suggestion={modelEntry.result} adoptText={adoptText}
      open={state.openResult === modelId} title="核对 AI 图片识别结果" onAdopt={result => onAdopt(source, result)} />}
  </div>;
}
