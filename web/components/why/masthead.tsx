"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { keepProgress, useHydrated } from "./library";
import { sections, sectionTravel } from "./sections";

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

export function Masthead({ current }: {current:number}) {
  useEffect(() => {
    window.addEventListener("whyboard-progress", keepProgress);
    return () => window.removeEventListener("whyboard-progress", keepProgress);
  }, []);
  return <header className="wb-header">
    <div className="wb-wrap wb-nav-row">
      <a className="wb-skip" href="#main-content">跳至正文</a>
      <div className="wb-header-start">
        {process.env.NEXT_PUBLIC_WHYBOARD_DESKTOP === "1"
          ? <span className="wb-brand"><Brand/></span>
          : <WebsiteNavigation current={current}/>}
      </div>
      <div id="wb-page-status"/>
      <div className="wb-nav-tools">
        <nav className="wb-section-nav" aria-label="主导航">
          {sections.slice(1).map(({ href, label }, index) => <Link key={href} href={href} prefetch transitionTypes={current!==index+1 ? [sectionTravel(current,index+1)] : undefined} aria-current={current === index + 1 ? "page" : undefined}>
            <span>{label}</span>
          </Link>)}
        </nav>
      </div>
    </div>
  </header>;
}
