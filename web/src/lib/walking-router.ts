import { z } from "zod";
import type { LatLng, TripPlan, WalkLeg } from "./types";
import { enrichPlanEstimates } from "./trip-estimate";

const cache = new Map<string, Promise<WalkLeg>>();
let activeRequests = 0;
const waiting: Array<() => void> = [];

async function withLimit<T>(work: () => Promise<T>): Promise<T> {
  if (activeRequests >= 4) await new Promise<void>((resolve) => waiting.push(resolve));
  activeRequests++;
  try {
    return await work();
  } finally {
    activeRequests--;
    waiting.shift()?.();
  }
}
const responseSchema = z.object({
  trip: z.object({
    legs: z.array(z.object({
      shape: z.string(),
      summary: z.object({ length: z.number().min(0), time: z.number().min(0) }),
      maneuvers: z.array(z.object({ instruction: z.string() })).default([]),
    })).min(1),
  }),
});

function decodePolyline6(shape: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0, latitude = 0, longitude = 0;
  while (index < shape.length) {
    let result = 0, shift = 0, byte: number;
    do {
      byte = shape.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32 && index < shape.length);
    latitude += result & 1 ? ~(result >> 1) : result >> 1;
    result = 0; shift = 0;
    do {
      byte = shape.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32 && index < shape.length);
    longitude += result & 1 ? ~(result >> 1) : result >> 1;
    points.push({ latitude: latitude / 1e6, longitude: longitude / 1e6 });
  }
  return points;
}

function routeKey(leg: WalkLeg) {
  return [
    leg.from_stop.latitude.toFixed(6), leg.from_stop.longitude.toFixed(6),
    leg.to_stop.latitude.toFixed(6), leg.to_stop.longitude.toFixed(6),
  ].join(",");
}

export async function routeWalk(leg: WalkLeg): Promise<WalkLeg> {
  const baseUrl = process.env.YBS_WALK_ROUTER_URL === ""
    ? "" : process.env.YBS_WALK_ROUTER_URL ?? "https://valhalla1.openstreetmap.de";
  if (leg.reason === "access" || !baseUrl) return leg;
  const key = routeKey(leg);
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = (async () => {
    const request = {
      locations: [
        { lat: leg.from_stop.latitude, lon: leg.from_stop.longitude },
        { lat: leg.to_stop.latitude, lon: leg.to_stop.longitude },
      ],
      costing: "pedestrian",
      shape_format: "polyline6",
      directions_options: { units: "kilometers" },
      language: "en-US",
    };
    try {
      const url = new URL("/route", baseUrl);
      url.searchParams.set("json", JSON.stringify(request));
      const response = await withLimit(() => fetch(url, {
        signal: AbortSignal.timeout(4_000),
        cache: "force-cache",
        headers: { "User-Agent": "YBS-Finder/1.0 walking route" },
      }));
      if (!response.ok) throw new Error(`Walking router returned ${response.status}`);
      const { trip } = responseSchema.parse(await response.json());
      const routed = trip.legs[0];
      const path = decodePolyline6(routed.shape);
      if (path.length < 2) throw new Error("Walking router returned no geometry");
      return {
        ...leg,
        distance_meters: Math.max(1, Math.round(routed.summary.length * 1000)),
        duration_seconds: Math.round(routed.summary.time),
        routing: "foot" as const,
        path,
        instructions: routed.maneuvers.map(({ instruction }) => instruction).filter(Boolean),
      };
    } catch (error) {
      console.error("Walking route unavailable; using straight-line estimate", key, error);
      cache.delete(key);
      return leg;
    }
  })();
  cache.set(key, pending);
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return pending;
}

export async function addWalkingRoutes(
  plans: TripPlan[],
  maxTransferMeters: number,
): Promise<{ plans: TripPlan[]; routedLegs: number }> {
  const unique = new Map<string, Promise<WalkLeg>>();
  const prepare = (leg: WalkLeg) => {
    if (leg.reason === "access") return Promise.resolve(leg);
    const key = routeKey(leg);
    let routed = unique.get(key);
    if (!routed) {
      routed = routeWalk(leg);
      unique.set(key, routed);
    }
    return routed;
  };
  const enriched = await Promise.all(plans.map(async (plan) => {
    const legs = await Promise.all(plan.legs.map(async (leg) => {
      if (leg.type !== "walk") return leg;
      const routed = await prepare(leg);
      return routed;
    }));
    const tooFar = legs.some((leg) => leg.type === "walk" &&
      leg.reason === "transfer" && leg.routing === "foot" && leg.distance_meters > maxTransferMeters);
    if (tooFar) return null;
    const walking = enrichPlanEstimates({ ...plan, legs }, new Date());
    return {
      ...walking,
      total_walk_meters: legs.reduce((sum, leg) =>
        sum + (leg.type === "walk" ? leg.distance_meters : 0), 0),
    };
  }));
  const kept = enriched.filter((plan): plan is TripPlan => plan !== null);
  const routedLegs = kept.reduce((count, plan) => count + plan.legs.filter(
    (leg) => leg.type === "walk" && leg.routing === "foot",
  ).length, 0);
  return { plans: kept, routedLegs };
}
