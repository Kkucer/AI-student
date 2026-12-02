"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { moduleLocation, readModuleLocations } from "@/lib/module-location";
import { workspaceOwner } from "@/lib/workspace-storage";

const keyPrefix = "feynman-module-locations.v1:";
const positionsChanged = "feynman-module-locations-changed";
const fallback = new Map<string, string>();
const keyFor = (owner: string | null) => keyPrefix + (owner ?? "guest");

function subscribe(refresh: () => void) {
  window.addEventListener(positionsChanged, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(positionsChanged, refresh);
    window.removeEventListener("storage", refresh);
  };
}

function read(key: string) {
  if (fallback.has(key)) return fallback.get(key)!;
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

export function useModuleLocations(owner: string | null, ready: boolean) {
  const key = keyFor(owner);
  const raw = useSyncExternalStore(subscribe, () => ready ? read(key) : "", () => "");
  const locations = useMemo(() => readModuleLocations(raw), [raw]);
  const observed = useRef<{ owner: string | null; address: string; inherited: boolean } | undefined>(undefined);
  const rememberLocation = useCallback(() => {
    if (!ready || workspaceOwner() !== owner) return;
    const { pathname, search, hash } = window.location;
    const address = pathname + search + hash;
    const previous = observed.current;
    const inherited = previous?.address === address && (previous.inherited || previous.owner !== owner);
    observed.current = { owner, address, inherited };
    if (inherited) return;
    const location = moduleLocation(address);
    if (!location) return;
    const next = readModuleLocations(read(key));
    if (next[location.area] === location.href) return;
    next[location.area] = location.href;
    const serialized = JSON.stringify(next);
    try { localStorage.setItem(key, serialized); fallback.delete(key); }
    catch { fallback.set(key, serialized); }
    window.dispatchEvent(new Event(positionsChanged));
  }, [key, owner, ready]);
  return { locations, rememberLocation };
}

export function ObserveModuleLocation({ remember }: { remember: () => void }) {
  const pathname = usePathname();
  const query = useSearchParams();
  useEffect(() => { remember(); }, [pathname, query, remember]);
  useEffect(() => {
    window.addEventListener("hashchange", remember);
    window.addEventListener("pagehide", remember);
    return () => {
      window.removeEventListener("hashchange", remember);
      window.removeEventListener("pagehide", remember);
    };
  }, [remember]);
  return null;
}
