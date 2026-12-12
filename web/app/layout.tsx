import type { Metadata, Viewport } from "next";
import { SiteFrame } from "@/components/why/site-frame";
import { FormulaField } from "@/components/why/formula-field";
import "katex/dist/katex.min.css";
import "./globals.css";
import "@/components/why/home.css";

const description = "在 Whyboard 推导公式、理解概念，通过复述和提问复习学过的知识。";
export const metadata: Metadata = {
  title: { default: "Whyboard · 数理学习工作台", template: "%s · Whyboard" },
  description,
  openGraph: { title: "Whyboard · 数理学习工作台", description, locale: "zh_CN", type: "website" },
  icons: { icon: "/whyboard.svg" },
  other: { "page-type": "software", "site-kind": "software" },
};
export const viewport: Viewport = { themeColor: "#10232c", width: "device-width", initialScale: 1 };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN" data-type="software" data-motion="" data-radius="soft">
    <body><SiteFrame field={<FormulaField/>}>{children}</SiteFrame></body>
  </html>;
}
