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
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (error) {
    console.error("Could not read route", slug, error);
    throw new RouteDataError(slug, "unreadable", error);
  }
  let data: RouteData;
  try {
    data = JSON.parse(raw) as RouteData;
  } catch (error) {
    console.error("Could not parse route", slug, error);
    throw new RouteDataError(slug, "invalid", error);
  }
  if (!fresh) routeCache.set(slug, data);
  return { summary, data };
}

export class RouteDataError extends Error {
  readonly code = "ROUTE_DATA_UNAVAILABLE";
  constructor(readonly slug: string, readonly reason: "unreadable" | "invalid", options?: unknown) {
    super(`Route ${slug} is ${reason}`);
    this.name = "RouteDataError";
    this.cause = options;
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

export type RouteWriteResult = "written" | "busy" | "conflict" | "not_found";

export async function writeRouteData(slug: string, data: RouteData, revision: string): Promise<RouteWriteResult> {
  if (!revision) return "conflict";
  if (writing.has(slug)) return "busy";
  writing.add(slug);
  const filePath = path.join(DATA_ROOT, slugToDataFile(slug));
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    const current = await getRouteBySlug(slug, true);
    if (!current) return "not_found";
    if (routeRevision(current.data) !== revision) return "conflict";
    try {
      await fs.writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { flag: "wx" });
      await fs.rename(temp, filePath);
    } finally {
      await fs.rm(temp, { force: true });
    }
    routeCache.delete(slug);
    return "written";
  } finally {
    writing.delete(slug);
  }
}
