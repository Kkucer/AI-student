import type { Metadata } from "next";
import { ModelSettings } from "@/components/why/settings";

export const metadata: Metadata = { title: "模型设置" };
export default function SettingsPage() { return <ModelSettings/>; }
