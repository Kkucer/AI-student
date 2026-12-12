import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";

export function Landing() {
  return <section className="home-stage" aria-labelledby="home-title">
    <div className="wb-wrap home-overlay">
      <div className="home-intro">
        <h1 id="home-title">从一个问题开始。</h1>
        <p>推导一道公式，或把一个概念讲清楚。</p>
        <div className="home-actions">
          <Link href="/learn" className="home-primary">学点什么 <ArrowUpRight size={20} aria-hidden="true"/></Link>
          <Link href="/review" className="home-secondary">复习一下 <ArrowRight size={17} aria-hidden="true"/></Link>
        </div>
      </div>
    </div>
  </section>;
}
