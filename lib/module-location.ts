import { uuidPattern } from "./account-types";

const browserOrigin = "https://local.invalid";
const maxAddressLength = 16_000;
type Area = keyof typeof queryKeys;
export type ModuleLocations = Partial<Record<Area, string>>;

const queryKeys = {
  "/courses": ["subject", "point", "fromMap", "job", "block"],
  "/learn": ["node", "paper", "panel", "history", "point", "route", "fromMap", "report", "finding", "edition", "turn"],
  "/map": ["view", "node", "course", "status", "q", "material", "point", "bridge", "page", "x", "y", "zoom", "route", "subject", "mode", "relation", "fold"],
  "/diagnostics": ["report", "draft"],
  "/review": ["tab", "attempt"],
  "/exam": ["course", "hours", "target"],
  "/notes": ["lesson"],
  "/community": ["group", "view", "concept", "reference"],
  "/settings": [],
} as const;

export function moduleArea(path: string): Area | undefined {
  if (/^\/learn\/(work|kinetic-energy|kinetic-energy-theorem|mechanical-energy)$/.test(path)) return "/learn";
  const material = /^\/courses\/material\/([^/]+)(\/explain)?$/.exec(path);
  if (material && uuidPattern.test(material[1])) return material[2] ? "/learn" : "/courses";
  if (path === "/courses/import") return "/courses";
  if (path === "/learn" || !Object.hasOwn(queryKeys, path)) return undefined;
  return path as Area;
}

function localFragment(hash: string) {
  try {
    const id = decodeURIComponent(hash.slice(1));
    return /^[a-zA-Z0-9_:-]{1,250}$/.test(id) ? "#" + encodeURIComponent(id) : "";
  } catch {
    return "";
  }
}

export function moduleLocation(address: string) {
  if (!/^\/[a-z]/.test(address) || address.length > maxAddressLength) return undefined;
  const url = new URL(address, browserOrigin);
  const area = moduleArea(url.pathname);
  if (url.origin !== browserOrigin || !area || area === "/settings") return undefined;
  if (area === "/community" && url.searchParams.get("view") === "inbox") return undefined;
  if (url.pathname.endsWith("/explain") && !url.searchParams.get("point")) return undefined;

  const keys: readonly string[] = queryKeys[area];
  const params = new URLSearchParams();
  for (const [key, value] of url.searchParams) {
    if (!keys.includes(key) || !value) continue;
    if (key === "turn" && !url.pathname.endsWith("/explain")) continue;
    if (key === "attempt" && !uuidPattern.test(value)) continue;
    if (key === "draft" && value !== "1") continue;
    if ((key === "job" || key === "block") && url.pathname !== "/courses/import") continue;
    if (key === "job" && !uuidPattern.test(value)) continue;
    if (key === "fromMap") {
      const map = value.startsWith("/map?") && moduleLocation(value);
      if (map && map.area === "/map") params.set(key, map.href);
    } else if (key === "route") {
      if (params.getAll("route").length < 80) params.append(key, value);
    } else if (!params.has(key)) {
      params.set(key, value);
    }
  }
  // A selected board should open as a board. A step fragment would focus the
  // text editor before the user has a chance to resume drawing.
  const hash = area === "/learn" && params.get("paper") === "board" ? "" : localFragment(url.hash);
  return { area, href: url.pathname + (params.size ? "?" + params : "") + hash };
}

export function readModuleLocations(raw: string): ModuleLocations {
  try {
    const values: unknown = JSON.parse(raw);
    if (!values || typeof values !== "object" || Array.isArray(values)) return {};
    const locations: ModuleLocations = {};
    for (const [area, address] of Object.entries(values)) {
      if (typeof address !== "string") continue;
      const location = moduleLocation(address);
      if (location?.area === area) locations[location.area] = location.href;
    }
    return locations;
  } catch {
    return {};
  }
}

export function replaceModuleQuery(values: Record<string, string>, hash?: string) {
  const previousHash = window.location.hash;
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(values)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  if (hash !== undefined) url.hash = hash;
  if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  if (url.hash !== previousHash) window.dispatchEvent(new Event("hashchange"));
}
