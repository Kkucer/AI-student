"use client";

import { useEffect, useState } from "react";
import { useAccount } from "@/lib/account-sync";
import { updateStudy, useStudy } from "@/lib/study";
import { isModelProvider, modelProviders, type ModelProvider } from "@/lib/tutor-provider";
import { TutorProviderSettings } from "./tutor-provider-settings";

export function TutorSettings() {
  const { account, status } = useAccount();
  const scope = status === "loading" ? "pending" : status === "expired" ? "expired" : account?.id ?? "guest";
  return <TutorSettingsContent key={scope} loading={scope === "pending"} />;
}

function TutorSettingsContent({ loading }: { loading: boolean }) {
  const { data } = useStudy();
  const [revision, setRevision] = useState(0);
  const [availability, setAvailability] = useState<{ revision: number; enabled: boolean; provider?: ModelProvider } | null>(null);

  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    fetch("/api/tutor", { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(config => {
        if (!controller.signal.aborted) setAvailability({
          revision, enabled: config?.modelEnabled === true,
          provider: isModelProvider(config?.provider) ? config.provider : undefined,
        });
      })
      .catch(() => { if (!controller.signal.aborted) setAvailability({ revision, enabled: false }); });
    return () => controller.abort();
  }, [loading, revision]);

  const mode = data.tutorMode ?? "local";
  const ready = availability?.revision === revision;
  const enabled = ready && availability.enabled;
  const destination = enabled && availability.provider ? modelProviders[availability.provider].label : "当前模型提供商";
  return <>
    <section className="settings-card account-card" aria-labelledby="tutor-heading">
      <h2 id="tutor-heading">AI 评估模式</h2>
      <p>本地演示使用固定规则。选择联网评估后，你主动提交的步骤、讲解和随附的白板选区会发送给 {destination}。联网失败时可用本地规则重试。</p>
      <div className="settings-options" role="group" aria-label="AI 评估模式">
        <button type="button" className="secondary-button" aria-pressed={mode === "local"} onClick={() => updateStudy(value => ({ ...value, tutorMode: "local", tutorProvider: undefined }))}>本地演示</button>
        <button type="button" className="secondary-button" aria-pressed={mode === "model"} disabled={!enabled}
          onClick={() => updateStudy(value => ({ ...value, tutorMode: "model", tutorProvider: availability?.provider }))}>联网评估</button>
      </div>
      {ready && !enabled && <p role="status">联网评估暂不可用。配置模型后可启用。</p>}
    </section>
    {!loading && <TutorProviderSettings onChange={provider => {
      updateStudy(value => value.tutorMode === "model" && (value.tutorProvider ?? "openai") !== provider
        ? { ...value, tutorMode: "local", tutorProvider: undefined } : value);
      setRevision(value => value + 1);
    }} />}
  </>;
}
