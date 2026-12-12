import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { sectionIndex, sections, sectionTravel } from "./sections";

const idleTime = 180;
const swipeDistance = 72;

function belongsToScrollRegion(event: WheelEvent) {
  for (const target of event.composedPath()) {
    if (!(target instanceof Element) || target === document.body || target === document.documentElement) continue;
    if (target.matches(".ka-scroll, input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=dialog], dialog")) return true;
    if (target.scrollWidth > target.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(target).overflowX)) return true;
  }
  return false;
}

type Swipe = {
  time: number;
  axis: "horizontal" | "ignored" | null;
  distance: number;
  consumed: boolean;
};

export function useSectionSwipe() {
  const router = useRouter();
  const swipe = useRef<Swipe>({ time: -Infinity, axis: null, distance: 0, consumed: false });

  useEffect(() => {
    function onWheel(event: WheelEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
      if (event.timeStamp - swipe.current.time > idleTime) {
        swipe.current = { time: event.timeStamp, axis: null, distance: 0, consumed: false };
      }
      const gesture = swipe.current;
      gesture.time = event.timeStamp;

      const mode = event.deltaMode;
      const {deltaX, deltaY} = event;
      if (gesture.axis === null) {
        if (Math.abs(deltaX) > 1.5 * Math.abs(deltaY)) {
          gesture.axis = belongsToScrollRegion(event) ? "ignored" : "horizontal";
        } else if (Math.abs(deltaY) >= Math.abs(deltaX)) {
          gesture.axis = "ignored";
        }
      }
      if (gesture.axis !== "horizontal") return;
      if (event.cancelable) event.preventDefault();
      if (gesture.consumed || !deltaX) return;

      const scale = mode === WheelEvent.DOM_DELTA_LINE ? 16 : mode === WheelEvent.DOM_DELTA_PAGE ? window.innerWidth : 1;
      gesture.distance += deltaX * scale;
      if (Math.abs(gesture.distance) < swipeDistance) return;
      gesture.consumed = true;

      // A leftward swipe moves the document toward its right, reported as a positive scroll delta.
      const from = sectionIndex(window.location.pathname);
      const to = from + Math.sign(gesture.distance);
      const destination = sections[to];
      if (from >= 0 && destination) router.push(destination.href, { transitionTypes: [sectionTravel(from,to)] });
    }

    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [router]);
}
