import { currentMaterialConnections } from "./material-connections";
import { materialExcerpt, type MaterialConnection, type MaterialLink, type PublishedMaterial } from "./material-types";

type Point = PublishedMaterial["points"][number];
type Block = PublishedMaterial["blocks"][number];
type DisplayNode = { point: Point; x: number; y: number };
export type MaterialReference = { material: PublishedMaterial; point: Point; block?: Block; connection?: MaterialConnection };
export type MaterialAtlasNode = MaterialReference & { key: string; connections: MaterialConnection[] };
export type MaterialAtlasEdge = { from: string; to: string; association?: true };

const cardWidth = 176;
const cardHeight = 54;
const xStep = 250;
const yStep = 82;
const xPad = 24;
const yPad = 25;

export const materialNodeSize = { width: cardWidth, height: cardHeight };

export function materialMapHref(id: string, point?: string, route: readonly string[] = [], bridge?: string) {
  const params = new URLSearchParams({ view: "materials", material: id, ...(point ? { point } : {}) });
  if (bridge) params.set("bridge", bridge);
  for (const item of route) params.append("route", item);
  return "/map?" + params;
}

export function materialPracticeHref(materialId: string, pointId: string, route: readonly string[] = [], fromMap?: string) {
  const params = new URLSearchParams({ point: pointId });
  if (fromMap) params.set("fromMap", fromMap);
  for (const item of route) params.append("route", item);
  return "/courses/material/" + encodeURIComponent(materialId) + "/explain?" + params;
}

export function materialRouteIds(material: PublishedMaterial | undefined, route: readonly string[]) {
  if (!material) return [];
  const points = new Set(material.points.map(point => point.id));
  return [...new Set(route)].filter(id => points.has(id));
}

export function materialSourceHref(id: string, block?: string, point?: string, fromMap?: string) {
  const params = new URLSearchParams({ ...(point ? { point } : {}), ...(fromMap ? { fromMap } : {}) });
  return "/courses/material/" + encodeURIComponent(id) + (params.size ? "?" + params : "") +
    (block ? "#" + encodeURIComponent(block) : "");
}

export function materialAtlasReturn(value: unknown, materialId: string, pointId: string | undefined) {
  if (typeof value !== "string" || !pointId || !value.startsWith("/map?") || value.length > 1600) return undefined;
  const parsed = new URL(value, "https://local.invalid");
  if (parsed.searchParams.get("material") !== materialId || parsed.searchParams.get("point") !== pointId) return undefined;
  const cleaned = new URLSearchParams({ material: materialId, point: pointId });
  for (const key of ["course", "status", "q", "page", "x", "y", "zoom", "route", "bridge", "fold"]) {
    const item = parsed.searchParams.get(key);
    if (item) cleaned.set(key, item);
  }
  return "/map?" + cleaned;
}

function uniqueLinks(points: Point[], links: MaterialLink[]) {
  const ids = new Set(points.map(point => point.id));
  const seen = new Set<string>();
  return links.filter(link => {
    const key = JSON.stringify([link.from, link.to]);
    if (link.from === link.to || !ids.has(link.from) || !ids.has(link.to) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function layoutMaterialGraph(points: Point[], links: MaterialLink[]) {
  const columnsWithoutRelations = 3;
  const edges = uniqueLinks(points, links);
  const layers = new Map<string, number>();
  const pending = new Set(points.map(point => point.id));
  const parents = new Map(points.map(point => [point.id, edges.filter(edge => edge.to === point.id).map(edge => edge.from)]));
  while (pending.size) {
    let changed = false;
    for (const id of pending) {
      const prior = parents.get(id) ?? [];
      if (prior.some(parent => pending.has(parent))) continue;
      layers.set(id, Math.max(0, ...prior.map(parent => (layers.get(parent) ?? 0) + 1)));
      pending.delete(id);
      changed = true;
    }
    if (!changed) break;
  }
  const fallback = !edges.length || pending.size > 0;
  const layerSizes = new Map<number, number>();
  if (!fallback) for (const layer of layers.values()) layerSizes.set(layer, (layerSizes.get(layer) ?? 0) + 1);
  const columns = fallback ? Math.min(columnsWithoutRelations, points.length) : layerSizes.size;
  const rows = fallback ? Math.ceil(points.length / columnsWithoutRelations) : Math.max(1, ...layerSizes.values());
  const height = yPad * 2 + cardHeight + (Math.max(1, rows) - 1) * yStep;
  const occupied = new Map<number, number>();
  const nodes: DisplayNode[] = points.map((point, index) => {
    const column = fallback ? index % columnsWithoutRelations : layers.get(point.id) ?? 0;
    const row = fallback ? Math.floor(index / columnsWithoutRelations) : occupied.get(column) ?? 0;
    occupied.set(column, row + 1);
    const offset = fallback ? 0 : (rows - (layerSizes.get(column) ?? 1)) * yStep / 2;
    return { point, x: xPad + column * xStep, y: yPad + row * yStep + offset };
  });
  return { nodes, edges, width: xPad * 2 + cardWidth + (Math.max(1, columns) - 1) * xStep, height };
}

export function normalizeMaterialSearch(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("zh-CN").replace(/\s+/gu, "");
}

export function indexMaterials(materials: PublishedMaterial[]) {
  return materials.flatMap(material => {
    const blocks = new Map(material.blocks.map(block => [block.id, { block, search: normalizeMaterialSearch(block.title + " " + materialExcerpt(block)) }]));
    const connections = currentMaterialConnections(material.blocks, material.points, material.connections);
    const title = normalizeMaterialSearch(material.title);
    return material.points.map(point => {
      const locations = point.blockIds.flatMap(id => {
        const location = blocks.get(id);
        return location ? [location] : [];
      });
      return { material, point, title, heading: normalizeMaterialSearch(point.title), locations,
        connections: connections.filter(connection => connection.pointId === point.id) };
    });
  });
}

type Index = ReturnType<typeof indexMaterials>;

export function materialAtlasKey(materialId: string, pointId: string) {
  return JSON.stringify([materialId, pointId]);
}

export function materialAtlasPage(index: Index, visible: MaterialReference[], materialId: string | null, pointId: string | null, requestedPage: number) {
  const lookup = new Map(index.map(entry => [materialAtlasKey(entry.material.id, entry.point.id), entry.connections]));
  const pageSize = 8;
  const target = materialId && pointId ? visible.findIndex(({ material, point }) => material.id === materialId && point.id === pointId) : -1;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const page = target >= 0 ? Math.floor(target / pageSize) : Math.max(0, Math.min(pageCount - 1, Math.trunc(requestedPage) || 0));
  const items: MaterialAtlasNode[] = visible.slice(page * pageSize, (page + 1) * pageSize).map(reference => {
    const key = materialAtlasKey(reference.material.id, reference.point.id);
    return { ...reference, key, connections: lookup.get(key) ?? [] };
  });
  const selected = target < 0 ? undefined : items[target % pageSize];
  const keys = new Set(items.map(item => item.key));
  const edges: MaterialAtlasEdge[] = items.flatMap(item => [
    ...item.connections.map(connection => ({ from: connection.conceptId, to: item.key, association: true as const })),
    ...item.material.links.flatMap(link => {
      const from = materialAtlasKey(item.material.id, link.from);
      return link.to === item.point.id && keys.has(from) ? [{ from, to: item.key }] : [];
    }),
  ]);
  return { items, edges, selected, page, pageCount };
}

export function searchMaterials(index: Index, query: string, limit = 16, include?: (reference: MaterialReference) => boolean): MaterialReference[] {
  const keyword = normalizeMaterialSearch(query);
  const ranked = index.flatMap(({ material, point, title, heading, locations }) => {
    const content = keyword ? locations.find(location => location.search.includes(keyword)) : undefined;
    const rank = !keyword ? 1 : heading === keyword ? 4 : heading.includes(keyword) ? 3 : content ? 2 : title.includes(keyword) ? 1 : 0;
    const result = { material, point, block: content?.block ?? locations[0]?.block };
    return rank && (!include || include(result)) ? [{ ...result, rank }] : [];
  });
  return ranked.sort((a, b) => b.rank - a.rank).slice(0, limit).map(({ material, point, block }) => ({ material, point, block }));
}

export function linkedMaterialReferences(index: Index, concept: string, limit = 4, conceptId?: string): MaterialReference[] {
  const confirmed = conceptId ? index.flatMap(({ material, point, locations, connections }) => {
    const connection = connections.find(item => item.conceptId === conceptId);
    return connection ? [{ material, point, block: locations.find(location => location.block.id === connection.blockId)?.block, connection }] : [];
  }) : [];
  const seen = new Set(confirmed.map(item => JSON.stringify([item.material.id, item.point.id])));
  const missing = (item: MaterialReference) => !seen.has(JSON.stringify([item.material.id, item.point.id]));
  const keyword = normalizeMaterialSearch(concept);
  const lexical = keyword.length < 2 ? index.filter(entry => entry.heading === keyword)
    .map(({ material, point, locations }) => ({ material, point, block: locations[0]?.block })) :
    searchMaterials(index, concept, limit * 3).filter(({ point, block }) =>
      normalizeMaterialSearch(point.title).includes(keyword) || (block && normalizeMaterialSearch(block.title + " " + materialExcerpt(block)).includes(keyword)));
  return [...confirmed, ...lexical.filter(missing)].slice(0, limit);
}
