import type { Metadata } from "next";
import { Shell } from "@/components/shell";
import "katex/dist/katex.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI 费曼学习工作台",
  description: "把推导讲给 AI 学生听，从追问中补上遗漏的理由。",
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body><Shell>{children}</Shell></body></html>;
}
