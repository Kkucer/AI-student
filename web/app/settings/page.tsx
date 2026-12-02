import { AccountSettings } from "@/components/account-settings";
import { ThemeSettings } from "@/components/theme-settings";
import { TutorSettings } from "@/components/tutor-settings";
import { GitHubSettings } from "@/components/github-settings";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ confirmation?: string }> }) {
  const { confirmation } = await searchParams;
  return <main id="main-content" className="course-content settings-page">
    <h1 className="settings-title">设置</h1>
    <div className="settings-layout">
      <div className="settings-stack">
        <ThemeSettings />
        <AccountSettings confirmation={confirmation === "failed" || confirmation === "unavailable" ? confirmation : undefined} />
        <GitHubSettings />
      </div>
      <div className="settings-stack">
        <TutorSettings />
      </div>
    </div>
  </main>;
}
