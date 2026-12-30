import { getRouteBySlug, getRouteSummaries } from "./data";
import * as engine from "./transit-engine";
import type { LatLng, PlanOptions } from "./types";
import { addWalkingRoutes } from "./walking-router";
import { sortPlans } from "./trip-estimate";

export class TransitDataError extends Error {
  readonly code = "TRANSIT_DATA_UNAVAILABLE";

  constructor(readonly missingSlugs: string[]) {
    super(`Transit dataset is incomplete; missing routes: ${missingSlugs.join(", ")}`);
    this.name = "TransitDataError";
  }
}

export function assertCompleteTransitRoutes(
  expected: readonly { slug: string }[],
  routes: readonly engine.TransitRoute[],
) {
  const expectedSlugs = expected.map(({ slug }) => slug);
  const loadedSlugs = new Set(routes.map(({ summary }) => summary.slug));
  const missingSlugs = expectedSlugs.filter((slug) => !loadedSlugs.has(slug));
  const duplicates = expectedSlugs.filter((slug, index) => expectedSlugs.indexOf(slug) !== index);
  if (missingSlugs.length || duplicates.length || routes.length !== expectedSlugs.length) {
    throw new TransitDataError([...new Set([...missingSlugs, ...duplicates])]);
  }
}

export async function loadTransitRoutes() {
  const summaries = await getRouteSummaries();
  const routes: engine.TransitRoute[] = [];
  for (const summary of summaries) {
    const loaded = await getRouteBySlug(summary.slug);
    if (!loaded || !loaded.data.stops?.length) {
      continue;
    }
    const { stops, direction_meta, schedule } = loaded.data;
    routes.push({ summary, data: { stops, direction_meta, schedule } });
  }
  if (!routes.length) {
    throw new TransitDataError(summaries.map(({ slug }) => slug));
  }
  assertCompleteTransitRoutes(summaries, routes);
  return routes;
}

let indexPromise: Promise<engine.TransitIndex> | null = null;

export function getTransitIndex() {
  if (!indexPromise) {
    const pending = loadTransitRoutes().then(engine.buildIndex);
    indexPromise = pending;
    pending.catch(() => {
      if (indexPromise === pending) indexPromise = null;
    });
  }
  return indexPromise;
}

export function resetTransitIndex() {
  indexPromise = null;
}

export async function nearbyStops(lat: number, lng: number, radius: number, limit: number) {
  return engine.nearbyStops(await getTransitIndex(), lat, lng, radius, limit);
}

export async function searchStopMatches(query: string, limit = 12) {
  return engine.searchStopMatches(await getTransitIndex(), query, limit);
}

export async function searchStopPlaces(query: string, limit = 12) {
  return (await searchStopMatches(query, limit)).stops;
}

export async function planTrips(origin: string | LatLng, to: string, options?: 0 | 1 | 2 | 3 | PlanOptions, limit?: number) {
  const index = await getTransitIndex();
  const normalized = typeof options === "object" ? options : undefined;
  const desiredLimit = normalized?.limit ?? limit ?? 8;
  const batchLimit = Math.min(20, Math.max(desiredLimit, desiredLimit * 3));
  const routingOptions = normalized
    ? { ...normalized, limit: batchLimit }
    : options;
  const result = engine.planTrips(index, origin, to, routingOptions, batchLimit);
  if (!result) return result;
  const walking = await addWalkingRoutes(result.plans,
    normalized?.walkTransferMeters ?? 130);
  const plans = sortPlans(walking.plans, normalized?.sort ?? "balanced").slice(0, desiredLimit);
  return {
    ...result,
    plans,
    meta: { routed_walk_legs: walking.routedLegs },
  };
}

export async function getPlaceById(id: string) {
  return engine.getPlaceById(await getTransitIndex(), id);
}

export async function getRoutesServingStop(id: string) {
  return engine.getRoutesServingStop(await getTransitIndex(), id);
}
