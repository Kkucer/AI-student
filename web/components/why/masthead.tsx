"use client";

import Link from "next/link";
import { Pause, Play } from "lucide-react";
import { useEffect } from "react";
import { keepProgress } from "./library";
import { sections, sectionTravel } from "./sections";

type HeaderProps = { current: number; playing: boolean; onToggleMotion: () => void };

export function Masthead({ current, playing, onToggleMotion }: HeaderProps) {
  useEffect(() => {
    window.addEventListener("whyboard-progress", keepProgress);
    return () => window.removeEventListener("whyboard-progress", keepProgress);
  }, []);

  const motionLabel = playing ? "暂停公式动效" : "播放公式动效";
  return <header className="wb-header">
    <div className="wb-wrap wb-nav-row">
      <a className="wb-skip" href="#main-content">跳至正文</a>
      <Link href="/" prefetch transitionTypes={current>0 ? [sectionTravel(current,0)] : undefined} className="wb-brand" aria-label="Whyboard 首页" aria-current={current === 0 ? "page" : undefined}>
        <svg aria-hidden="true" viewBox="0 0 38 32" width="35" height="30" fill="none"><path d="m2.5 4.5 6.6 22.3h3.3l6.2-15.3 5.1 15.3h3.4L35.4 4.5" stroke="currentColor" strokeWidth="4.7" strokeLinejoin="bevel"/></svg>
        <span>Whyboard</span>
      </Link>
      <div className="wb-nav-tools">
        <nav className="wb-section-nav" aria-label="主导航">
          {sections.slice(1).map(({ href, label }, index) => <Link key={href} href={href} prefetch transitionTypes={current!==index+1 ? [sectionTravel(current,index+1)] : undefined} aria-current={current === index + 1 ? "page" : undefined}>
            <span>{label}</span>
          </Link>)}
        </nav>
        <button type="button" className="wb-atmosphere-control" aria-label={motionLabel} title={motionLabel} onClick={onToggleMotion}>
          {playing ? <Pause size={15} aria-hidden="true"/> : <Play size={15} aria-hidden="true"/>}
        </button>
      </div>
    </div>
  </header>;
}
