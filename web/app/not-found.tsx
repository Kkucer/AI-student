import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function NotFound() {
  return <section className="wb-empty wb-wrap"><h1>找不到这个页面</h1><p>从首页开始一道题，或到复习页打开学过的推导。</p>
    <Link href="/" className="wb-button"><ArrowLeft size={16} aria-hidden="true"/>返回首页</Link></section>;
}
