import { AT_DESTINATION_METERS, BOARDING_RADIUS_METERS, haversineMeters } from "./geo";
import { canonicalPlaceId, normalizeStopName as normalizeName, shortPlaceId } from "./stop-id";
import { searchTerms, stopMatchScore, stopSearchFields } from "./search";
import { buildTransferGraph, searchTransfers, type BoardingOptions, type TransferGraph } from "./transfer-search";
import {
  clampWalkTransferMeters,
  enrichPlanEstimates,
  sortPlans,
} from "./trip-estimate";
import type {
  LatLng,
  MapStop,
  NearbyRoute,
  NearbyStop,
  PlanOptions,
  RideDirection,
  RideLeg,
  RouteData,
  RouteSchedule,
  RouteSummary,
  ServingRoute,
  Stop,
  StopPlace,
  TripLeg,
  TripPlan,
  WalkLeg,
} from "./types";

/** Walk between transfer points / opposite curb. */
const WALK_TRANSFER_M = 130;
/** Same stop name, likely opposite lane or nearby pole. */
const NAME_MATCH_M = 120;
/** Exact curb / same-side coordinate match. */
const COORD_MATCH_M = 55;

type IndexedStop = {
  stop: Stop;
  /** Index in the original full route stop list. */
  pos: number;
};

type RouteSegment = {
  id: string;
  slug: string;
  bus_line: string;
  line_name: string;
  direction: RideDirection;
  direction_label: string;
  stops: IndexedStop[];
  schedule?: RouteSchedule;
};

type PlaceAgg = {
  id: string;
  short_id: string;
  name_en: string;
  name_mm: string;
  road: string;
  latitude: number;
  longitude: number;
  nameNorm: string;
  representative: Stop;
  routes: Map<string, NearbyRoute>;
};

export type TransitIndex = {
  summaries: RouteSummary[];
  segments: RouteSegment[];
  graph: TransferGraph;
  searchFields: ReturnType<typeof stopSearchFields>[];
  nameCounts: Map<string, number>;
  places: PlaceAgg[];
  byId: Map<string, PlaceAgg>;
};

export type TransitRoute = {
  summary: RouteSummary;
  data: Pick<RouteData, "stops" | "direction_meta" | "schedule">;
};

function isValidCoord(stop: Stop): boolean {
  return (
    Number.isFinite(stop.latitude) &&
    Number.isFinite(stop.longitude) &&
    !(stop.latitude === 0 && stop.longitude === 0)
  );
}

function directionLabel(direction: RideDirection, lineName: string): string {
  if (direction === "one_way") return "One way";
  if (direction === "outbound") {
    const m = lineName.match(/\)\s*(.+?)\s*-\s*(.+)$/);
    if (m) return `Toward ${m[2].trim()}`;
    return "Outbound (going)";
  }
  const m = lineName.match(/\)\s*(.+?)\s*-\s*(.+)$/);
  if (m) return `Toward ${m[1].trim()}`;
  return "Inbound (return)";
}

/** Farthest stop from start — typical turnaround on out-and-back YBS lists. */
function findApexIndex(stops: IndexedStop[]): number {
  const start = stops[0].stop;
  let bestI = Math.max(1, Math.floor(stops.length / 2));
  let bestD = -1;
  for (let i = 1; i < stops.length; i++) {
    const d = haversineMeters(
      start.latitude,
      start.longitude,
      stops[i].stop.latitude,
      stops[i].stop.longitude,
    );
    if (d >= bestD) {
      bestD = d;
      bestI = i;
    }
  }
  return bestI;
}

function looksLikeRoundTrip(stops: IndexedStop[]): boolean {
  if (stops.length < 8) return false;
  const first = stops[0].stop;
  const last = stops[stops.length - 1].stop;
  const endGap = haversineMeters(
    first.latitude,
    first.longitude,
    last.latitude,
    last.longitude,
  );
  if (endGap <= 350) return true;

  // Duplicate names early + late also signal go/back encoding
  const early = new Set<string>();
  const late = new Set<string>();
  const cut = Math.floor(stops.length * 0.3);
  for (let i = 0; i < cut; i++) {
    early.add(normalizeName(stops[i].stop.stop_name_en));
  }
  for (let i = stops.length - cut; i < stops.length; i++) {
    late.add(normalizeName(stops[i].stop.stop_name_en));
  }
  let shared = 0;
  for (const n of early) if (n && late.has(n)) shared += 1;
  return shared >= 3 && endGap < 2000;
}

function splitIntoSegments(
  slug: string,
  bus_line: string,
  line_name: string,
  stops: IndexedStop[],
  meta: RouteData["direction_meta"],
  schedule: RouteSchedule | undefined,
): RouteSegment[] {
  if (stops.length < 2) return [];

  if (meta ? meta.pattern === "one_way" : !looksLikeRoundTrip(stops)) {
    return [
      {
        id: `${slug}:one_way`,
        slug,
        bus_line,
        line_name,
        direction: "one_way",
        direction_label: meta?.one_way_label || directionLabel("one_way", line_name),
        stops,
        schedule,
      },
    ];
  }

  // Metadata uses one-based positions in the unfiltered route.
  const declared = stops.findIndex((s) => s.pos + 1 === meta?.apex_index);
  const apexClamped =
    declared > 0 && declared < stops.length - 1
      ? declared
      : Math.min(Math.max(findApexIndex(stops), 2), Math.max(2, stops.length - 3));

  const outbound = stops.slice(0, apexClamped + 1);
  const inbound = stops.slice(apexClamped);

  const segments: RouteSegment[] = [];
  if (outbound.length >= 2) {
    segments.push({
      id: `${slug}:outbound`,
      slug,
      bus_line,
      line_name,
      direction: "outbound",
      direction_label: meta?.outbound_label || directionLabel("outbound", line_name),
      stops: outbound,
      schedule,
    });
  }
  if (inbound.length >= 2) {
    segments.push({
      id: `${slug}:inbound`,
      slug,
      bus_line,
      line_name,
      direction: "inbound",
      direction_label: meta?.inbound_label || directionLabel("inbound", line_name),
      stops: inbound,
      schedule,
    });
  }
  return segments;
}

export function buildIndex(routes: TransitRoute[]): TransitIndex {
  const segments: RouteSegment[] = [];
  const placeMap = new Map<string, PlaceAgg>();

  for (const { summary, data } of routes) {
    const indexedStops: IndexedStop[] = [];
    const { slug, bus_line, line_name } = summary;
    const route = { slug, bus_line, line_name };
    data.stops.forEach((stop, pos) => {
      if (!isValidCoord(stop)) return;
      const nameNorm = normalizeName(stop.stop_name_en);
      indexedStops.push({ stop, pos });

      const id = canonicalPlaceId(nameNorm, stop.latitude, stop.longitude);
      const existing = placeMap.get(id);
      if (existing) {
        existing.routes.set(slug, route);
        if (!existing.name_mm && stop.stop_name_mm) {
          existing.name_mm = stop.stop_name_mm;
        }
      } else {
        placeMap.set(id, {
          id,
          short_id: shortPlaceId(id),
          name_en: stop.stop_name_en,
          name_mm: stop.stop_name_mm,
          road: stop.road,
          latitude: stop.latitude,
          longitude: stop.longitude,
          nameNorm,
          representative: stop,
          routes: new Map([[slug, route]]),
        });
      }
    });

    segments.push(
      ...splitIntoSegments(
        summary.slug,
        summary.bus_line,
        summary.line_name,
        indexedStops,
        data.direction_meta,
        data.schedule,
      ),
    );
  }

  const places = [...placeMap.values()];
  const byId = new Map<string, PlaceAgg>();
  for (const p of places) {
    byId.set(p.id, p);
    byId.set(p.short_id, p);
  }
  return {
    summaries: routes.map(({ summary }) => summary),
    segments, places, byId, graph: buildTransferGraph(segments),
    nameCounts: buildNameCounts(places),
    searchFields: places.map((p) => stopSearchFields(p.name_en, p.name_mm, p.road)),
  };
}

function matchScore(stop: Stop, place: PlaceAgg): number | null {
  const dist = haversineMeters(
    stop.latitude,
    stop.longitude,
    place.latitude,
    place.longitude,
  );
  const sameName = normalizeName(stop.stop_name_en) === place.nameNorm;

  // Prefer close matches; allow a longer walk only for the same stop name.
  if (dist <= COORD_MATCH_M) return dist;
  if (sameName && dist <= NAME_MATCH_M) return dist + 40; // slight penalty vs exact curb
  return null;
}

function walkBetween(
  a: Stop,
  b: Stop,
  reason: WalkLeg["reason"] = "transfer",
): WalkLeg | null {
  const distance = haversineMeters(
    a.latitude,
    a.longitude,
    b.latitude,
    b.longitude,
  );
  if (Math.round(distance) === 0) return null;
  return {
    type: "walk",
    from_stop: a,
    to_stop: b,
    distance_meters: Math.round(distance),
    reason,
  };
}

function placeAsStop(place: PlaceAgg): Stop {
  return {
    index: "0",
    stop_name_en: place.name_en,
    stop_name_mm: place.name_mm,
    road: place.road,
    latitude: place.latitude,
    longitude: place.longitude,
  };
}

function rideLeg(segment: RouteSegment, fromIdx: number, toIdx: number): RideLeg {
  const from = segment.stops[fromIdx];
  const to = segment.stops[toIdx];
  const slice = segment.stops.slice(fromIdx, toIdx + 1);
  return {
    type: "ride",
    slug: segment.slug,
    bus_line: segment.bus_line,
    line_name: segment.line_name,
    direction: segment.direction,
    direction_label: segment.direction_label,
    from_stop: from.stop,
    to_stop: to.stop,
    from_index: from.pos + 1,
    to_index: to.pos + 1,
    stop_count: toIdx - fromIdx,
    schedule: segment.schedule,
    stops: slice.map(({ stop }) => ({
      index: stop.index,
      stop_name_en: stop.stop_name_en,
      stop_name_mm: stop.stop_name_mm,
      road: stop.road,
    })),
    path: slice.map((s) => ({
      latitude: s.stop.latitude,
      longitude: s.stop.longitude,
    })),
  };
}

function scorePlan(transfers: number, rideStops: number, walkM: number): number {
  return transfers * 1000 + rideStops * 3 + walkM * 0.08;
}

function summarize(legs: TripLeg[], transfers: number): string {
  const rides = legs.filter((l): l is RideLeg => l.type === "ride");
  const lines = rides
    .map((r) => `${r.bus_line} (${r.direction === "inbound" ? "return" : r.direction === "outbound" ? "going" : "one-way"})`)
    .join(" → ");
  if (transfers === 0) return `Direct: ${lines}`;
  if (transfers === 1) return `1 transfer: ${lines}`;
  return `${transfers} transfers: ${lines}`;
}

function finalize(
  transfers: 0 | 1 | 2 | 3,
  legs: TripLeg[],
  seen: Set<string>,
  out: TripPlan[],
  from: PlaceAgg | LatLng,
  to: PlaceAgg,
) {
  const rides = legs.filter((l): l is RideLeg => l.type === "ride");
  if (!rides.length) return;
  const board = rides[0].from_stop;
  const alight = rides[rides.length - 1].to_stop;
  const access = "id" in from
    ? walkBetween(placeAsStop(from), board, "cross_to_lane")
    : walkBetween({
        latitude: from.latitude, longitude: from.longitude,
        index: "0", stop_name_en: "Current location", stop_name_mm: "လက်ရှိတည်နေရာ", road: "",
      }, board, "access");
  const exit = walkBetween(alight, placeAsStop(to), "destination");
  if (access) legs.unshift(access);
  if (exit) legs.push(exit);
  const walks = legs.filter((l): l is WalkLeg => l.type === "walk");
  const total_ride_stops = rides.reduce((s, r) => s + r.stop_count, 0);
  const total_walk_meters = walks.reduce((s, w) => s + w.distance_meters, 0);
  const signature = rides
    .map(
      (r) =>
        `${r.slug}:${r.direction}:${r.from_index}-${r.to_index}`,
    )
    .join("|");
  if (seen.has(signature)) return;
  seen.add(signature);

  out.push({
    id: `${transfers}-${signature}`,
    transfers,
    score: scorePlan(transfers, total_ride_stops, total_walk_meters),
    total_ride_stops,
    total_walk_meters,
    summary: summarize(legs, transfers),
    legs,
  });
}

/** Best index on this directed segment matching a place (closest curb preferred). */
function bestMatchIndex(segment: RouteSegment, place: PlaceAgg): number | null {
  let best: { idx: number; score: number } | null = null;
  for (let i = 0; i < segment.stops.length; i++) {
    const score = matchScore(segment.stops[i].stop, place);
    if (score == null) continue;
    if (!best || score < best.score) best = { idx: i, score };
  }
  return best?.idx ?? null;
}

function directOnSegment(
  segment: RouteSegment,
  from: PlaceAgg,
  to: PlaceAgg,
): RideLeg | null {
  const candidatesFrom: { idx: number; score: number }[] = [];
  const candidatesTo: { idx: number; score: number }[] = [];

  for (let i = 0; i < segment.stops.length; i++) {
    const fs = matchScore(segment.stops[i].stop, from);
    if (fs != null) candidatesFrom.push({ idx: i, score: fs });
    const ts = matchScore(segment.stops[i].stop, to);
    if (ts != null) candidatesTo.push({ idx: i, score: ts });
  }
  if (!candidatesFrom.length || !candidatesTo.length) return null;

  let best: {
    a: number;
    b: number;
    boardScore: number;
    alightScore: number;
  } | null = null;

  for (const a of candidatesFrom) {
    for (const b of candidatesTo) {
      if (b.idx <= a.idx) continue;
      const hops = b.idx - a.idx;
      if (
        !best ||
        a.score + b.score < best.boardScore + best.alightScore ||
        (a.score + b.score === best.boardScore + best.alightScore &&
          hops < best.b - best.a)
      ) {
        best = {
          a: a.idx,
          b: b.idx,
          boardScore: a.score,
          alightScore: b.score,
        };
      }
    }
  }
  if (!best) return null;

  return rideLeg(segment, best.a, best.b);
}

export function nearbyStops({ places }: TransitIndex, lat: number, lng: number, radius: number, limit: number): NearbyStop[] {
  const nearby = [];
  for (const place of places) {
    if (Math.abs(lat - place.latitude) * 110_000 > radius) continue;
    const distanceMeters = haversineMeters(lat, lng, place.latitude, place.longitude);
    if (distanceMeters <= radius) nearby.push({ place, distanceMeters });
  }
  return nearby.sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, limit)
    .map(({ place, distanceMeters }) => {
      const routes = [...place.routes.values()];
      const first = routes[0];
      routes.sort((a, b) => a.bus_line.localeCompare(b.bus_line, "en", { numeric: true }));
      return {
        ...place.representative, ...first, stop_name_mm: place.name_mm,
        id: place.id, short_id: place.short_id, distanceMeters,
        routes, route_count: routes.length,
      };
    });
}

export function searchStopMatches(
  { places, nameCounts, searchFields }: TransitIndex,
  query: string,
  limit = 12,
): { stops: StopPlace[]; route_slugs: string[] } {
  const terms = searchTerms(query);
  if (!query.trim()) {
    const stops = places
      .slice()
      .sort((a, b) => b.routes.size - a.routes.size)
      .slice(0, limit)
      .map((p) => toStopPlace(p, nameCounts));
    return { stops, route_slugs: [] };
  }

  const scored = places
    .map((p, i) => ({ p, score: stopMatchScore(searchFields[i], terms) }))
    .filter(({ score }) => score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || b.p.routes.size - a.p.routes.size,
    );

  // Include every curb of the strongest name matches, not incidental road hits.
  const routes = new Set<string>();
  for (const { p, score } of scored) {
    if (score < 2 || score !== scored[0].score) break;
    for (const slug of p.routes.keys()) routes.add(slug);
  }
  return {
    stops: scored.slice(0, limit).map(({ p }) => toStopPlace(p, nameCounts)),
    route_slugs: [...routes],
  };
}

function toStopPlace(
  p: PlaceAgg,
  nameCounts?: Map<string, number>,
): StopPlace {
  const sameName = nameCounts?.get(p.nameNorm) ?? 1;
  const ambiguous = sameName > 1;
  return {
    id: p.id,
    short_id: p.short_id,
    name_en: p.name_en,
    name_mm: p.name_mm,
    road: p.road,
    latitude: p.latitude,
    longitude: p.longitude,
    route_count: p.routes.size,
    ambiguous,
    same_name_count: sameName,
    ambiguity_hint: ambiguous
      ? `Same name at ${sameName} places — check road / curb side`
      : undefined,
  };
}

function buildNameCounts(places: PlaceAgg[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of places) {
    if (!p.nameNorm) continue;
    counts.set(p.nameNorm, (counts.get(p.nameNorm) ?? 0) + 1);
  }
  return counts;
}

export function planTrips(
  index: TransitIndex,
  origin: string | LatLng,
  toId: string,
  maxTransfersOrOptions: 0 | 1 | 2 | 3 | PlanOptions = 2,
  limitArg = 8,
): { from: StopPlace | LatLng; to: StopPlace; plans: TripPlan[] } | null {
  const options: PlanOptions =
    typeof maxTransfersOrOptions === "object"
      ? maxTransfersOrOptions
      : { maxTransfers: maxTransfersOrOptions, limit: limitArg };

  const maxTransfers = ([0, 1, 2, 3].includes(options.maxTransfers as number)
    ? options.maxTransfers
    : 2) as 0 | 1 | 2 | 3;
  const limit = options.limit ?? limitArg;
  const walkMax = clampWalkTransferMeters(
    options.walkTransferMeters ?? WALK_TRANSFER_M,
  );

  const from = typeof origin === "string"
    ? index.byId.get(origin)
    : { latitude: origin.latitude, longitude: origin.longitude, gps: true };
  const to = index.byId.get(toId);
  if (!from || !to) return null;
  const endpoints = {
    from: "gps" in from ? from : toStopPlace(from, index.nameCounts),
    to: toStopPlace(to, index.nameCounts),
  };
  const gps = "gps" in from;
  const atDestination = gps
    ? haversineMeters(from.latitude, from.longitude, to.latitude, to.longitude) <= AT_DESTINATION_METERS
    : from.id === to.id;
  if (atDestination) {
    return { ...endpoints, plans: [] };
  }

  const plans: TripPlan[] = [];
  const seen = new Set<string>();

  if (!gps) {
    for (const segment of index.segments) {
      const direct = directOnSegment(segment, from, to);
      if (direct) finalize(0, [direct], seen, plans, from, to);
    }
  }

  if (gps || maxTransfers >= 1) {
    const origins: BoardingOptions = new Map();
    const targets = new Map<number, number>();
    for (const [route, segment] of index.segments.entries()) {
      const end = bestMatchIndex(segment, to);
      if (end !== null && end > 0) targets.set(route, end);
      if (!gps) {
        const board = bestMatchIndex(segment, from);
        if (board !== null && board < segment.stops.length - 1) {
          const walk = walkBetween(placeAsStop(from), segment.stops[board].stop, "cross_to_lane");
          origins.set(route, new Map([[board, walk?.distance_meters ?? 0]]));
        }
      } else {
        // A closer stop can be on the wrong side or beyond the destination.
        const boards = new Map<number, number>();
        for (let i = 0; i < segment.stops.length - 1; i++) {
          const stop = segment.stops[i].stop;
          const meters = haversineMeters(from.latitude, from.longitude, stop.latitude, stop.longitude);
          if (meters <= BOARDING_RADIUS_METERS) boards.set(i, Math.round(meters));
        }
        if (boards.size) origins.set(route, boards);
      }
    }
    const matches = searchTransfers(
      index.graph, origins, targets, maxTransfers, walkMax, options.sort ?? "balanced", limit, gps,
    );
    for (const match of matches) {
      const rides: RideLeg[] = [];
      for (let step: typeof match | undefined = match; step; step = step.previous) {
        rides.unshift(rideLeg(index.segments[step.route], step.board, step.alight));
      }
      const legs: TripLeg[] = [];
      for (const [i, ride] of rides.entries()) {
        if (i > 0) {
          const walk = walkBetween(rides[i - 1].to_stop, ride.from_stop);
          if (walk) legs.push(walk);
        }
        legs.push(ride);
      }
      const transfers = rides.length - 1;
      if (transfers === 0 || transfers === 1 || transfers === 2 || transfers === 3) {
        finalize(transfers, legs, seen, plans, from, to);
      }
    }
  }

  const now = new Date();
  const ranked = sortPlans(plans.map((plan) => enrichPlanEstimates(plan, now)), options.sort ?? "balanced");

  const unique: TripPlan[] = [];
  const pairSeen = new Set<string>();
  for (const plan of ranked) {
    const rides = plan.legs.filter((l): l is RideLeg => l.type === "ride");
    const pairKey = rides.map((r) => `${r.slug}:${r.direction}`).join(">");
    if (pairSeen.has(pairKey)) continue;
    pairSeen.add(pairKey);
    unique.push(plan);
    if (unique.length >= limit) break;
  }

  return { ...endpoints, plans: unique };
}

export function getPlaceById({ byId, nameCounts }: TransitIndex, id: string): StopPlace | null {
  const place = byId.get(id);
  if (!place) return null;
  return toStopPlace(place, nameCounts);
}

/** All catalog routes that serve a selected stop place (either curb/direction). */
export function getRoutesServingStop(
  index: TransitIndex,
  placeId: string,
): { stop: StopPlace; routes: ServingRoute[] } | null {
  const place = index.byId.get(placeId);
  if (!place) return null;

  const bySlug = new Map<
    string,
    {
      slug: string;
      bus_line: string;
      line_name: string;
      directions: Set<string>;
      stop_indexes: Set<number>;
    }
  >();

  for (const segment of index.segments) {
    for (const s of segment.stops) {
      if (matchScore(s.stop, place) == null) continue;
      const existing = bySlug.get(segment.slug);
      if (existing) {
        existing.directions.add(segment.direction_label);
        existing.stop_indexes.add(s.pos + 1);
      } else {
        bySlug.set(segment.slug, {
          slug: segment.slug,
          bus_line: segment.bus_line,
          line_name: segment.line_name,
          directions: new Set([segment.direction_label]),
          stop_indexes: new Set([s.pos + 1]),
        });
      }
    }
  }

  const summaryBySlug = new Map(index.summaries.map((r) => [r.slug, r]));

  const routes: ServingRoute[] = [...bySlug.values()]
    .map((item) => {
      const summary = summaryBySlug.get(item.slug);
      return {
        slug: item.slug,
        bus_line: item.bus_line,
        line_name: item.line_name,
        agency: summary?.agency ?? "",
        qrSupported: summary?.qrSupported ?? false,
        total_stops: summary?.total_stops ?? 0,
        directions: [...item.directions],
        stop_indexes: [...item.stop_indexes].sort((a, b) => a - b),
      };
    })
    .sort((a, b) => {
      const na = Number(a.bus_line);
      const nb = Number(b.bus_line);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a.bus_line.localeCompare(b.bus_line);
    });

  return {
    stop: toStopPlace(place, index.nameCounts),
    routes,
  };
}

export function mapStops(index: TransitIndex, limit = 4000): MapStop[] {
  return index.places
    .slice()
    .sort((a, b) => a.name_en.localeCompare(b.name_en) || a.latitude - b.latitude)
    .slice(0, limit)
    .map((place) => ({
      ...toStopPlace(place, index.nameCounts),
      routes: [...place.routes.values()],
    }));
}
