import type { Metadata, Viewport } from "next";
import { SiteFrame } from "@/components/why/site-frame";
import { FormulaField } from "@/components/why/formula-field";
import { appearanceScript } from "@/components/why/themes";
import "katex/dist/katex.min.css";
import "./globals.css";
import "@/components/why/home.css";
import "@/components/why/themes.css";
import "@/components/why/new-year.css";
import "@/components/why/rain.css";
import "@/components/discussion.css";

const description = "在 Whyboard 提出问题，看懂讲解，试试关键一步，再按需练习和复习。";
export const metadata: Metadata = {
  title: { default: "Whyboard · 数理学习工作台", template: "%s · Whyboard" },
  description,
  openGraph: { title: "Whyboard · 数理学习工作台", description, locale: "zh_CN", type: "website" },
  icons: { icon: "/whyboard.svg" },
  other: { "page-type": "software", "site-kind": "software" },
};
export const viewport: Viewport = { themeColor: "#fff8f6", width: "device-width", initialScale: 1 };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN" data-type="software" data-desktop={process.env.NEXT_PUBLIC_WHYBOARD_DESKTOP} data-motion="" data-radius="soft" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{__html:appearanceScript}}/></head>
    <body><SiteFrame field={<FormulaField/>}>{children}</SiteFrame></body>
  </html>;
}
