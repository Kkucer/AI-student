"use client";

import { ViewTransition, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { gsap } from "gsap";
import { useGSAP } from "@gsap/react";
import { Masthead } from "./masthead";
import { ReaderNotice } from "./reader-notice";
import { NewYear } from "./new-year";
import { Rain } from "./rain";
import type { Palette } from "./themes";
import { prefersReduced, useAppearance, useReducedMotion, useSyncAppearance } from "./appearance";
import { sectionIndex, sectionTravel } from "./sections";

gsap.registerPlugin(useGSAP);
type SnapshotDocument = Document & { activeViewTransition?: ViewTransition | null };
const hasSnapshotLifecycle = () => typeof document.startViewTransition === "function" && "activeViewTransition" in document;
const staticCapability = () => () => {};
const serverCapability = () => false;

function Atmosphere({ field, playing, palette }: { field: ReactNode; playing: boolean; palette: Palette }) {
  const illustrated = palette === "newyear" || palette === "rain";
  const sky = useRef<HTMLDivElement>(null);
  const drift = useRef<gsap.core.Timeline[]>([]);
  useGSAP(() => {
    const glyphs = Array.from(sky.current!.querySelectorAll<HTMLElement>(".formula-glyph"));
    const libraries = new Map(Array.from(
      sky.current!.querySelectorAll<HTMLTemplateElement>("template[data-formula-library]"),
      template => [template.dataset.formulaLibrary, Array.from(template.content.children, element => element.innerHTML)],
    ));
    drift.current = glyphs.map((glyph, i) => {
      const seconds = 16 + (i % 4) * 2.5;
      const dx = Number(glyph.dataset.dx);
      const dy = Number(glyph.dataset.dy);
      const pool = glyph.dataset.formulaPool;
      const entries = libraries.get(pool) ?? [];
      const loop = gsap.timeline({
        repeat: -1, paused: true,
        onRepeat() {
          // The glyph is fully faded when its next cycle starts.
          const inUse = new Set(glyphs.filter(other => other.dataset.formulaPool === pool)
            .map(other => Number(other.dataset.formulaIndex)));
          const choices = entries.map((_, index) => index).filter(index => !inUse.has(index));
          const choice = choices[Math.floor(Math.random() * choices.length)];
          if (choice === undefined) return;
          glyph.innerHTML = entries[choice];
          glyph.dataset.formulaIndex = String(choice);
        },
      });
      loop.fromTo(glyph, { scale: .70, x: -dx * .45, y: -dy * .45 }, { scale: 1.29, x: dx, y: dy, duration: seconds, ease: "sine.in" }, 0)
        .fromTo(glyph, { opacity: 0 }, { opacity: Math.min(.93, Number(glyph.dataset.depth) + .13), duration: seconds * .25, ease: "sine.inOut" }, 0)
        .to(glyph, { opacity: 0, duration: seconds * .27, ease: "sine.inOut" }, seconds * .73);
      loop.progress(.32 + ((i * 7) % 11) / 30);
      return loop;
    });
    return () => { drift.current = []; };
  }, { scope: sky });

  useEffect(() => {
    const sync = () => {
      sky.current?.toggleAttribute("data-still",!playing || document.hidden);
      for (const loop of drift.current) loop.paused(illustrated || !playing || document.hidden);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [playing, illustrated]);
  return <div className="wb-atmosphere" ref={sky} aria-hidden="true">
    {field}
    {palette === "newyear" && <NewYear/>}
    {palette === "rain" && <Rain/>}
  </div>;
}

export function SiteFrame({ field, children }: { field: ReactNode; children: ReactNode }) {
  const path = usePathname();
  const current = sectionIndex(path);
  const learning = path === "/learn";
  const previous = useRef(current);
  const content = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useSyncAppearance();
  const {palette,paused}=useAppearance();
  const reduced = useReducedMotion() || paused;
  const canPair = useSyncExternalStore(staticCapability, hasSnapshotLifecycle, serverCapability);
  useEffect(() => {
    // Focus can be restored by a dialog or route after the original click has finished.
    const root = document.documentElement;
    const pointer = () => { root.dataset.pointerFocus = ""; };
    const keyboard = (event: KeyboardEvent) => {
      // Typing in a clicked field doesn't move keyboard focus.
      if (event.key !== "Tab" && event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.matches("input, textarea"))) return;
      if (event.key === "Tab" || (!event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey && event.key !== "Shift")) {
        delete root.dataset.pointerFocus;
      }
    };
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("keydown", keyboard, true);
    return () => {
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("keydown", keyboard, true);
      delete root.dataset.pointerFocus;
    };
  }, []);
  useLayoutEffect(() => {
    // The learning header paints its own background. Let WebKit scroll long
    // lessons without changing the layout of the entire article on each frame.
    if (learning) return;
    const main = content.current!;
    const clipAtHeader = () => {
      const scrolled = Math.max(0, window.scrollY);
      // Advance the overflow boundary while leaving its sheet in place. A clip-path
      // would isolate the component backdrops from the atmosphere when scrolling.
      main.style.setProperty("--wb-content-clip", scrolled+"px");
    };
    clipAtHeader();
    window.addEventListener("scroll", clipAtHeader, { passive: true });
    return () => {
      window.removeEventListener("scroll", clipAtHeader);
      main.style.removeProperty("--wb-content-clip");
    };
  }, [learning]);

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = current;
    if (from === current || from < 0 || current < 0) return;
    const travel = sectionTravel(from,current);
    document.documentElement.dataset.wbTravel = travel;
    if (reduced || prefersReduced()) return;

    const incoming = sheet.current;
    const snapshot = canPair ? (document as SnapshotDocument).activeViewTransition : undefined;
    let cancelled = false;
    let arrival: Animation | undefined;
    function animateArrival() {
      if (cancelled || !incoming?.isConnected || prefersReduced()) return;
      const start = travel === "wb-forward" ? "100vw" : "-100vw";
      arrival = incoming.animate(
        [{ transform: "translateX("+start+")" }, { transform: "translateX(0)" }],
        { id: "wb-chapter-arrival", duration: 320, easing: "cubic-bezier(.2,.78,.24,1)" },
      );
    }

    if (!snapshot) animateArrival();
    else void snapshot.ready.then(() => {
      const hasChapterAnimation = document.getAnimations().some(animation =>
        "animationName" in animation && animation.animationName === "wb-chapter-enter");
      if (!hasChapterAnimation) animateArrival();
    }, animateArrival);

    return () => {
      cancelled = true;
      arrival?.cancel();
    };
  }, [canPair, current, reduced]);

  return <div className="wb-world" data-section={current === 0 ? "home" : "inside"} data-learning={learning || undefined}>
    <Atmosphere field={field} palette={palette} playing={!reduced}/>
    <Masthead current={current}/>
    {path!=="/companion" && <ReaderNotice/>}
    <main id="main-content" ref={content} tabIndex={-1}>
      <ViewTransition key={current} name="wb-chapter" share={canPair && !reduced ? "wb-slide" : "none"} default="none">
        <div ref={sheet} className="wb-route-sheet">{children}</div>
      </ViewTransition>
    </main>
  </div>;
}
