import type { Metadata } from "next";
import { HomeDashboard } from "@/components/why/home-dashboard";
import "@/components/why/home-dashboard.css";

export const metadata: Metadata = { title: "首页" };

export default function HomePage() {
  return <HomeDashboard/>;
}
