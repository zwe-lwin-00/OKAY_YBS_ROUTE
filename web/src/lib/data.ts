import { promises as fs } from "fs";
import { createHash, randomUUID } from "node:crypto";
import path from "path";
import type { Catalog, CatalogRoute, RouteData, RouteSummary } from "./types";
import { dataFileToSlug, slugToDataFile } from "./slug";
import { filterRoutes } from "./search";

/** Host bind mount (e.g. `/repo`) keeps admin writes durable across container rebuilds. */
const DATA_ROOT = process.env.YBS_DATA_ROOT
  ? path.resolve(process.env.YBS_DATA_ROOT)
  : path.resolve(process.cwd(), "..");

let catalogCache: Catalog | null = null;
const routeCache = new Map<string, RouteData>();

function toSummary(route: CatalogRoute): RouteSummary {
  return {
    ...route,
    slug: dataFileToSlug(route.data_file),
    qrSupported: route.qr_payment.includes("Supported"),
  };
}

export async function getCatalog(): Promise<Catalog> {
  if (catalogCache) return catalogCache;
  const raw = await fs.readFile(
    path.join(DATA_ROOT, "api", "routes.json"),
    "utf8",
  );
  catalogCache = JSON.parse(raw) as Catalog;
  return catalogCache;
}

export async function getRouteSummaries(): Promise<RouteSummary[]> {
  const catalog = await getCatalog();
  return catalog.routes.map(toSummary);
}

export async function getRouteBySlug(
  slug: string,
  fresh = false,
): Promise<{ summary: RouteSummary; data: RouteData } | null> {
  const summaries = await getRouteSummaries();
  const summary = summaries.find((r) => r.slug === slug);
  if (!summary) return null;

  const cached = routeCache.get(slug);
  if (cached && !fresh) return { summary, data: cached };

  const filePath = path.join(DATA_ROOT, slugToDataFile(slug));
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const data = JSON.parse(raw) as RouteData;
    if (!fresh) routeCache.set(slug, data);
    return { summary, data };
  } catch (error) {
    console.error("Could not read route", slug, error);
    return null;
  }
}

export async function searchRoutes(query: string): Promise<RouteSummary[]> {
  return filterRoutes(await getRouteSummaries(), query);
}

export function clearDataCaches() {
  catalogCache = null;
  routeCache.clear();
}

export function getDataRoot() {
  return DATA_ROOT;
}

export function routeRevision(data: RouteData) {
  return `"${createHash("sha256").update(JSON.stringify(data)).digest("hex")}"`;
}

const writing = new Set<string>();

export async function writeRouteData(slug: string, data: RouteData, revision: string | null) {
  if (writing.has(slug)) return false;
  writing.add(slug);
  const filePath = path.join(DATA_ROOT, slugToDataFile(slug));
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    const current = await getRouteBySlug(slug, true);
    if (!current || (revision !== null && routeRevision(current.data) !== revision)) return false;
    try {
      await fs.writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { flag: "wx" });
      await fs.rename(temp, filePath);
    } finally {
      await fs.rm(temp, { force: true });
    }
    routeCache.delete(slug);
    return true;
  } finally {
    writing.delete(slug);
  }
}
