import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function NotFound() {
  if (process.env.NEXT_PUBLIC_WHYBOARD_DESKTOP === "1") {
    return <section className="wb-empty wb-wrap"><h1>找不到这个页面</h1>
      <Link href="/learn" className="wb-button">开始学习</Link></section>;
  }
  return <section className="wb-empty wb-wrap"><h1>找不到这个页面</h1><p>从首页开始一道题，或到复习页打开学过的推导。</p>
    <Link href="/" className="wb-button"><ArrowLeft size={16} aria-hidden="true"/>返回首页</Link></section>;
}
