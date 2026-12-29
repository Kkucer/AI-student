"use client";

import Link from "next/link";
import { ArrowLeft, Moon, Pause, Play, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { keepProgress, useHydrated } from "./library";
import { sections, sectionTravel } from "./sections";

type HeaderProps = { current: number; playing: boolean; onToggleMotion: () => void };

function readLightTheme() { return document.documentElement.dataset.theme === "light"; }
function watchTheme(notify: () => void) {
  const sync = (event: StorageEvent) => {
    if (event.key !== "whyboard:theme" && event.key !== null) return;
    document.documentElement.dataset.theme = event.newValue === "light" ? "light" : "dark";
    notify();
  };
  window.addEventListener("whyboard-theme-changed", notify);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener("whyboard-theme-changed", notify);
    window.removeEventListener("storage", sync);
  };
}
function canGoBack() {
  const navigation = (window as Window & { navigation?: { canGoBack: boolean } }).navigation;
  return navigation?.canGoBack ?? window.history.length > 1;
}

function Brand() {
  return <>
    <svg aria-hidden="true" viewBox="0 0 38 32" width="35" height="30" fill="none"><path d="m2.5 4.5 6.6 22.3h3.3l6.2-15.3 5.1 15.3h3.4L35.4 4.5" stroke="currentColor" strokeWidth="4.7" strokeLinejoin="bevel"/></svg>
    <span>Whyboard</span>
  </>;
}

function WebsiteNavigation({ current }: { current: number }) {
  const router = useRouter();
  const hydrated = useHydrated();
  function goBack() {
    if (canGoBack()) router.back();
    else if (current !== 0) router.replace("/");
  }
  return <>
    <Link href="/" prefetch transitionTypes={current>0 ? [sectionTravel(current,0)] : undefined} className="wb-brand" aria-label="Whyboard 首页" aria-current={current === 0 ? "page" : undefined}>
      <Brand/>
    </Link>
    <button type="button" className="wb-header-back" aria-label="返回上一页" title="返回上一页" disabled={current === 0 && (!hydrated || !canGoBack())} onClick={goBack}><ArrowLeft size={16} aria-hidden="true"/><span>返回</span></button>
  </>;
}

export function Masthead({ current, playing, onToggleMotion }: HeaderProps) {
  const light = useSyncExternalStore(watchTheme, readLightTheme, () => false);
  useEffect(() => {
    window.addEventListener("whyboard-progress", keepProgress);
    return () => window.removeEventListener("whyboard-progress", keepProgress);
  }, []);
  useEffect(() => {
    const paper = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? paper : "#10232c");
  }, [light]);

  const motionLabel = playing ? "暂停公式动效" : "播放公式动效";
  function toggleTheme() {
    const root = document.documentElement;
    const theme = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = theme;
    try { localStorage.setItem("whyboard:theme", theme); } catch { /* The current page can still switch themes. */ }
    window.dispatchEvent(new Event("whyboard-theme-changed"));
  }
  return <header className="wb-header">
    <div className="wb-wrap wb-nav-row">
      <a className="wb-skip" href="#main-content">跳至正文</a>
      <div className="wb-header-start">
        {process.env.NEXT_PUBLIC_WHYBOARD_DESKTOP === "1"
          ? <span className="wb-brand"><Brand/></span>
          : <WebsiteNavigation current={current}/>}
      </div>
      <div className="wb-nav-tools">
        <nav className="wb-section-nav" aria-label="主导航">
          {sections.slice(1).map(({ href, label }, index) => <Link key={href} href={href} prefetch transitionTypes={current!==index+1 ? [sectionTravel(current,index+1)] : undefined} aria-current={current === index + 1 ? "page" : undefined}>
            <span>{label}</span>
          </Link>)}
        </nav>
        <div className="wb-header-actions">
          <button type="button" className="wb-atmosphere-control wb-theme-control" aria-label="切换明暗主题" aria-pressed={light} title={light ? "切换至深色主题" : "切换至亮色主题"} onClick={toggleTheme}>
            <Sun className="wb-theme-sun" size={18} aria-hidden="true"/><Moon className="wb-theme-moon" size={18} aria-hidden="true"/>
          </button>
          <button type="button" className="wb-atmosphere-control" aria-label={motionLabel} title={motionLabel} onClick={onToggleMotion}>
            {playing ? <Pause size={15} aria-hidden="true"/> : <Play size={15} aria-hidden="true"/>}
          </button>
        </div>
      </div>
    </div>
  </header>;
}
