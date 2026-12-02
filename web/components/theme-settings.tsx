"use client";

import { Moon, Sun } from "lucide-react";
import { updateStudy, useStudy } from "@/lib/study";

export function ThemeSettings() {
  const { data } = useStudy();
  return <section className="settings-card" aria-labelledby="appearance-heading">
    <h2 id="appearance-heading">外观</h2>
    <p>为课程、讲解和图谱选择主题。</p>
    <div className="settings-options" role="group" aria-label="主题">
      <button type="button" className="secondary-button" aria-pressed={data.theme === "light"} onClick={() => updateStudy((study) => ({ ...study, theme: "light" }))}><Sun size={17} aria-hidden="true" />浅色</button>
      <button type="button" className="secondary-button" aria-pressed={data.theme === "dark"} onClick={() => updateStudy((study) => ({ ...study, theme: "dark" }))}><Moon size={17} aria-hidden="true" />深色</button>
    </div>
  </section>;
}
