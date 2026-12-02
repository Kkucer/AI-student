"use client";

import { BookOpen, CalendarClock, ClipboardCheck, GraduationCap, Menu, Network, NotebookPen, PenLine, Route, Settings, UsersRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { useAccountSync } from "@/lib/account-sync";
import { applyAppearance, normalizeAppearance, useBackground } from "@/lib/appearance";
import { featuredLesson, lessonPath } from "@/lib/lessons";
import { retrySave, useStudy } from "@/lib/study";
import { studyInboxPath } from "@/lib/study-groups";
import { moduleArea, type ModuleLocations } from "@/lib/module-location";
import { ObserveModuleLocation, useModuleLocations } from "./module-location";
import { useStudyInboxUnread } from "./study-inbox";

export function Shell({ children }: { children: ReactNode }) {
  const { data, error } = useStudy();
  const account = useAccountSync();
  const unread = useStudyInboxUnread(account.status !== "expired" ? account.account?.id : undefined);
  const { locations, rememberLocation } = useModuleLocations(account.account?.id ?? null, account.status !== "loading");
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const entries = [
    { name: "我的课程", href: "/courses", prefix: "/courses", Icon: BookOpen },
    { name: "费曼讲解", href: lessonPath(data.lastLesson ?? featuredLesson.id), prefix: "/learn", Icon: PenLine },
    { name: "知识地图", href: "/map", prefix: "/map", Icon: Network },
    { name: "作业诊断", href: "/diagnostics", prefix: "/diagnostics", Icon: ClipboardCheck },
    { name: "今日复习", href: "/review", prefix: "/review", Icon: CalendarClock },
    { name: "考前计划", href: "/exam", prefix: "/exam", Icon: Route },
    { name: "学习笔记", href: "/notes", prefix: "/notes", Icon: NotebookPen },
    { name: "学习小组", href: unread ? studyInboxPath : "/community", prefix: "/community", Icon: UsersRound },
    { name: "设置", href: "/settings", prefix: "/settings", Icon: Settings },
  ] satisfies { name: string; href: string; prefix: keyof ModuleLocations; Icon: typeof BookOpen }[];
  const active = moduleArea(pathname);
  const background = useBackground();
  useEffect(() => {
    document.documentElement.dataset.theme = data.theme;
    applyAppearance(data.theme, normalizeAppearance(data.appearance), !!background);
  }, [data.theme, data.appearance, background]);
  useEffect(() => {
    const desktop = matchMedia("(min-width: 851px)");
    const resize = () => { if (desktop.matches) drawer.current?.close(); };
    desktop.addEventListener("change", resize);
    return () => desktop.removeEventListener("change", resize);
  }, []);

  function navigation() {
    return <nav className="feature-links" aria-label="功能导航">
      {entries.map(({ name, href, prefix, Icon }) => {
        const badge = prefix === "/community" && unread > 0;
        return <Link key={name} href={badge ? href : locations[prefix] ?? href} aria-current={active === prefix ? "page" : undefined}
          aria-label={badge ? name + "，" + unread + " 条未读通知" : undefined} onNavigate={() => {
            rememberLocation();
            drawer.current?.close();
          }}>
          <span className="feature-icon"><Icon size={18} aria-hidden="true" />{badge && <i className="feature-unread" aria-hidden="true" />}</span><span>{name}</span>
        </Link>;
      })}
    </nav>;
  }

  return (
    <div className="app-shell">
      {background && <><div className="app-backdrop" style={{ backgroundImage: `url("${background}")` }} aria-hidden="true" /><div className="app-veil" aria-hidden="true" /></>}
      <Suspense fallback={null}><ObserveModuleLocation remember={rememberLocation} /></Suspense>
      <a className="skip-link" href="#main-content">跳至正文</a>
      <aside className="feature-rail">
        <Link className="brand-icon rail-brand" href="/courses" aria-label="AI 费曼学习工作台首页"><GraduationCap size={20} aria-hidden="true" /></Link>
        {navigation()}
      </aside>
      <div className="shell-body">
        <button type="button" className="secondary-button feature-menu" aria-label="功能菜单" aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
          <Menu size={18} aria-hidden="true" />菜单
        </button>
        {error && <div className="save-error" role="alert">{error}<button type="button" className="text-button" onClick={retrySave}>重试保存</button></div>}
        {(account.status === "expired" || account.status === "conflict") && pathname !== "/settings" &&
          <div className="save-error" role="status">{account.status === "expired" ? "同步登录已失效。" : "有同步冲突需要处理。"} <Link className="text-button" href="/settings">查看账户与同步</Link></div>}
        <div key={account.account?.id ?? "guest"}>{children}</div>
      </div>
      <dialog className="directory-drawer feature-drawer" ref={drawer} aria-labelledby="feature-title" onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
        <div className="drawer-body">
          <header><h2 id="feature-title">功能菜单</h2><button type="button" className="icon-button" aria-label="关闭功能菜单" onClick={() => drawer.current?.close()}><X size={20} aria-hidden="true" /></button></header>
          {navigation()}
        </div>
      </dialog>
    </div>
  );
}

export function Hero({ trail, title, children }: { trail: string; title: string; children?: ReactNode }) {
  return (
    <section className="hero">
      <div className="hero-inner">
        <p className="hero-trail">{trail}</p>
        <h1>{title}</h1>
        {children}
      </div>
    </section>
  );
}
