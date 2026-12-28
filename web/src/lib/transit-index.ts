import { getRouteBySlug, getRouteSummaries } from "./data";
import * as engine from "./transit-engine";
import type { LatLng, PlanOptions } from "./types";

export async function loadTransitRoutes(requireComplete = false) {
  const summaries = await getRouteSummaries();
  const routes: engine.TransitRoute[] = [];
  for (const summary of summaries) {
    const loaded = await getRouteBySlug(summary.slug);
    if (!loaded || !loaded.data.stops?.length) {
      if (requireComplete) throw new Error(`Missing route ${summary.slug}`);
      continue;
    }
    const { stops, direction_meta } = loaded.data;
    routes.push({ summary, data: { stops, direction_meta } });
  }
  if (!routes.length) throw new Error("No transit routes available");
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
  return engine.planTrips(await getTransitIndex(), origin, to, options, limit);
}

export async function getPlaceById(id: string) {
  return engine.getPlaceById(await getTransitIndex(), id);
}

export async function getRoutesServingStop(id: string) {
  return engine.getRoutesServingStop(await getTransitIndex(), id);
}
