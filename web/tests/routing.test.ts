import assert from "node:assert/strict";
import test from "node:test";
import { assertCompleteTransitRoutes, getTransitIndex, loadTransitRoutes, planTrips, TransitDataError } from "../src/lib/transit-index";
import { buildPlaceIds } from "../src/lib/stop-id";
import { haversineMeters } from "../src/lib/geo";
import { validatePack, type OfflinePack } from "../src/lib/offline";
import * as local from "../src/lib/transit-engine";
import { buildTransferGraph, searchTransfers } from "../src/lib/transfer-search";
import { collectTripPath, estimatePlan, mapsWalkUrls, nextScheduledDeparture } from "../src/lib/trip-estimate";
import { etaForPlan, liveEtaProvider } from "../src/lib/eta";
import { planOptions, rateLimit } from "../src/lib/api-limits";
import { addWalkingRoutes, routeWalk } from "../src/lib/walking-router";
import { ReportCapacityError, __testReportCapacity } from "../src/lib/data-reports";

process.env.YBS_WALK_ROUTER_URL = "";

const kyiSu = "kyi su@16.8747,96.2800";
const kyiSuReturn = "kyi su@16.8746,96.2799";
const warso = "warso@16.7826,96.1837";
const warsoReturn = "warso@16.7826,96.1827";

test("schedule timing uses the next real departure and service window", () => {
  const now = new Date("2026-01-05T01:00:00.000Z"); // Monday 07:30 in Yangon.
  const next = nextScheduledDeparture({
    first_departure: "07:00", last_departure: "20:00", headway_minutes: 20, days: ["mon"],
  }, now);
  assert.equal(next?.waitMinutes, 10);
  assert.equal(next?.departAt.toISOString(), "2026-01-05T01:10:00.000Z");
  const tomorrow = nextScheduledDeparture({
    first_departure: "07:00", last_departure: "20:00", headway_minutes: 20, days: ["tue"],
  }, now);
  assert.equal(tomorrow?.departAt.toISOString(), "2026-01-06T00:30:00.000Z");
});

test("report capacity is explicit rather than silently discarding records", () => {
  assert.doesNotThrow(() => __testReportCapacity(4999));
  assert.throws(() => __testReportCapacity(5000), ReportCapacityError);
});

test("rate limiting trusts the proxy-appended client IP, not spoofed prefixes", () => {
  const original = process.env.TRUST_PROXY;
  process.env.TRUST_PROXY = "true";
  const key = `spoof-${Date.now()}`;
  try {
    const first = new Request("http://localhost/api/test", {
      headers: { "x-forwarded-for": "198.51.100.10, 203.0.113.8" },
    });
    const spoofedAgain = new Request("http://localhost/api/test", {
      headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.8" },
    });
    assert.equal(rateLimit(first, { key, limit: 1 }), null);
    assert.equal(rateLimit(spoofedAgain, { key, limit: 1 })?.status, 429);
  } finally {
    if (original === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = original;
  }
});

test("live provider rejects malformed data and accepts an operator arrival contract", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.YBS_LIVE_ETA_URL;
  process.env.YBS_LIVE_ETA_URL = "https://timing.example/arrivals/{stopId}";
  try {
    globalThis.fetch = async (input) => {
      assert.match(String(input), /p_lr4rhu/);
      return Response.json({ arrivals: [{
        stop_id: "p_lr4rhu", bus_line: "100", arrival_at: "2026-01-05T01:10:00.000Z",
      }] });
    };
    const arrivals = await liveEtaProvider.getVehicleEtas("p_lr4rhu");
    assert.equal(arrivals?.[0].bus_line, "100");
    globalThis.fetch = async () => Response.json({ arrivals: [{ stop_id: "p_lr4rhu" }] });
    await assert.rejects(() => liveEtaProvider.getVehicleEtas("p_lr4rhu"));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.YBS_LIVE_ETA_URL;
    else process.env.YBS_LIVE_ETA_URL = originalUrl;
  }
});

test("trip ETA explicitly distinguishes scheduled waiting from static estimates", async () => {
  const result = await planTrips("p_1gqe2ed", "p_1k2iu6o", 0);
  const base = result?.plans.find((item) => item.id === "0-100:outbound:4-5");
  assert.ok(base);
  const scheduled = structuredClone(base);
  const ride = scheduled.legs.find((leg) => leg.type === "ride");
  assert.ok(ride?.type === "ride");
  ride.schedule = { departures: ["07:40"], days: ["mon"] };
  const now = new Date("2026-01-05T01:00:00.000Z");
  const estimate = estimatePlan(scheduled, now);
  assert.equal(estimate.timing_source, "schedule");
  assert.equal(estimate.wait_minutes, 10);
  assert.ok(estimate.estimated_minutes > estimatePlan(base, now).estimated_minutes);
  assert.equal(etaForPlan(scheduled, now).source, "schedule");
  assert.equal(etaForPlan(scheduled, now).depart_at, "2026-01-05T01:10:00.000Z");
  assert.equal(etaForPlan(base, now).source, "static_estimate");
});

test("walking router decodes street geometry but never routes private GPS access", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.YBS_WALK_ROUTER_URL;
  process.env.YBS_WALK_ROUTER_URL = "https://walk.example";
  const access = {
    type: "walk" as const,
    from_stop: { index: "0", stop_name_en: "GPS", stop_name_mm: "", road: "", latitude: 16.876, longitude: 96.28 },
    to_stop: { index: "1", stop_name_en: "Stop", stop_name_mm: "", road: "", latitude: 16.875, longitude: 96.281 },
    distance_meters: 100, reason: "access" as const,
  };
  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return Response.json({ trip: { legs: [{
        shape: "kh}d_@azmsvDc@dC",
        summary: { length: 0.15, time: 115 },
        maneuvers: [{ instruction: "Walk east" }],
      }] } });
    };
    assert.equal((await routeWalk(access)).routing, undefined);
    assert.equal(calls, 0);
    const routed = await routeWalk({ ...access, reason: "transfer" });
    assert.equal(routed.routing, "foot");
    assert.equal(routed.distance_meters, 150);
    assert.equal(routed.duration_seconds, 115);
    assert.ok((routed.path?.length ?? 0) >= 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.YBS_WALK_ROUTER_URL;
    else process.env.YBS_WALK_ROUTER_URL = originalUrl;
  }
});

test("routing rejects transfer walks that exceed the selected street-walk limit", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.YBS_WALK_ROUTER_URL;
  process.env.YBS_WALK_ROUTER_URL = "https://walk.example";
  try {
    globalThis.fetch = async () => Response.json({ trip: { legs: [{
      shape: "kh}d_@azmsvDc@dC", summary: { length: 0.35, time: 300 }, maneuvers: [],
    }] } });
    const walk = {
      type: "walk" as const,
      from_stop: { index: "1", stop_name_en: "A", stop_name_mm: "", road: "", latitude: 16.8, longitude: 96.1 },
      to_stop: { index: "2", stop_name_en: "B", stop_name_mm: "", road: "", latitude: 16.801, longitude: 96.101 },
      distance_meters: 150, reason: "transfer" as const,
    };
    const plan = {
      id: "walk-limit", transfers: 1 as const, score: 1, total_ride_stops: 2,
      total_walk_meters: 150, summary: "test", legs: [walk],
    };
    const result = await addWalkingRoutes([plan], 300);
    assert.deepEqual(result.plans, []);
    assert.equal(result.routedLegs, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.YBS_WALK_ROUTER_URL;
    else process.env.YBS_WALK_ROUTER_URL = originalUrl;
  }
});

test("street routing refills the requested plan count after over-limit candidates are removed", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.YBS_WALK_ROUTER_URL;
  process.env.YBS_WALK_ROUTER_URL = "https://walk.example";
  let routeRequests = 0;
  try {
    globalThis.fetch = async (input) => {
      routeRequests++;
      const url = decodeURIComponent(String(input));
      const isFirstCandidate = url.includes("16.780298") && url.includes("96.134971");
      return Response.json({ trip: { legs: [{
        shape: "kh}d_@azmsvDc@dC",
        summary: { length: isFirstCandidate ? 0.35 : 0.24, time: 180 },
        maneuvers: [],
      }] } });
    };
    const result = await planTrips(
      "maw taw yin@17.1082,96.0742",
      "than din zay@16.9634,96.0622",
      { maxTransfers: 1, walkTransferMeters: 300, limit: 1 },
    );
    assert.equal(result?.plans.length, 1);
    assert.ok(result.plans[0].legs.some((leg) =>
      leg.type === "ride" && leg.slug === "90"));
    assert.ok(routeRequests > 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.YBS_WALK_ROUTER_URL;
    else process.env.YBS_WALK_ROUTER_URL = originalUrl;
  }
});

test("routed walking duration controls trip ETA instead of straight-line speed", () => {
  const now = new Date("2026-01-05T01:00:00.000Z");
  const walk = {
    type: "walk" as const,
    from_stop: { index: "0", stop_name_en: "A", stop_name_mm: "", road: "", latitude: 16.8, longitude: 96.1 },
    to_stop: { index: "1", stop_name_en: "B", stop_name_mm: "", road: "", latitude: 16.81, longitude: 96.11 },
    distance_meters: 200, duration_seconds: 600, routing: "foot" as const,
  };
  const plan = {
    id: "timed-walk", transfers: 0 as const, score: 1, total_ride_stops: 0,
    total_walk_meters: 200, summary: "test", legs: [walk],
  };
  assert.equal(estimatePlan(plan, now).walk_minutes, 10);
  assert.equal(estimatePlan(plan, now).estimated_minutes, 10);
});

test("an incomplete transit dataset fails instead of building a partial index", async () => {
  const routes = await loadTransitRoutes();
  const missing = routes.slice(0, -1);
  assert.throws(
    () => assertCompleteTransitRoutes(routes.map(({ summary }) => summary), missing),
    (error) => error instanceof TransitDataError && error.missingSlugs.length === 1 &&
      error.missingSlugs[0] === routes.at(-1)?.summary.slug,
  );
});

test("every catalog direction is reachable via public stop links and the transfer graph matches actual distances", async () => {
  const index = await getTransitIndex();
  const coordinates: { latitude: number; longitude: number }[] = [];
  for (const [i, segment] of index.segments.entries()) {
    const ids = segment.stops.map(({ stop }, j) => {
      coordinates[index.graph.routes[i].nodes[j]] = stop;
      const { id, short_id } = buildPlaceIds(stop.stop_name_en, stop.latitude, stop.longitude);
      const place = index.byId.get(short_id);
      assert.equal(place?.id, id);
      assert.ok(place?.routes.has(segment.slug));
      return short_id;
    });
    const result = local.planTrips(index, ids[0], ids[ids.length - 1], 0, index.segments.length);
    const ride = result?.plans.flatMap((plan) => plan.legs).find((leg) =>
      leg.type === "ride" && leg.slug === segment.slug && leg.direction === segment.direction
    );
    assert.ok(ride?.type === "ride", segment.id);
    assert.equal(buildPlaceIds(ride.from_stop.stop_name_en, ride.from_stop.latitude, ride.from_stop.longitude).short_id, ids[0], segment.id);
    assert.equal(buildPlaceIds(ride.to_stop.stop_name_en, ride.to_stop.latitude, ride.to_stop.longitude).short_id, ids.at(-1), segment.id);
    const expected = segment.stops.filter(({ pos }) => pos + 1 >= ride.from_index && pos + 1 <= ride.to_index);
    assert.deepEqual(ride.stops.map((stop) => stop.stop_name_en), expected.map(({ stop }) => stop.stop_name_en), segment.id);
    assert.equal(ride.stops.length, ride.stop_count + 1, segment.id);
  }
  for (const [i, point] of coordinates.entries()) {
    const reachable = new Set(index.graph.edges[i].map((edge) => edge.node));
    for (const [j, other] of coordinates.entries()) {
      const meters = haversineMeters(point.latitude, point.longitude, other.latitude, other.longitude);
      if (reachable.has(j) !== (meters <= 300)) assert.fail(`Transfer ${i} → ${j}: ${meters} m`);
    }
  }
});

test("a short ride has the same nonzero duration in the planner and ETA", async () => {
  const result = await planTrips("p_1gqe2ed", "p_1k2iu6o", 0);
  const plan = result?.plans.find((item) => item.id === "0-100:outbound:4-5");
  assert.ok(plan);
  assert.equal(plan.estimated_minutes, 1);
  assert.equal(plan.estimated_minutes, etaForPlan(plan).estimated_minutes);
});

test("each ride lists exactly its boarding, intermediate and alighting stops in travel order", async () => {
  const routes = await loadTransitRoutes();
  for (const [from, to, transfers, walk] of [
    [kyiSu, warso, 0, 130],
    [warsoReturn, kyiSuReturn, 0, 130],
    ["maw taw yin@17.1082,96.0742", "than din zay@16.9634,96.0622", 1, 300],
  ] as const) {
    const result = await planTrips(from, to, { maxTransfers: transfers, walkTransferMeters: walk, limit: 12 });
    assert.ok(result?.plans.length);
    for (const plan of result.plans) {
      for (const leg of plan.legs) {
        if (leg.type !== "ride") continue;
        const route = routes.find(({ summary }) => summary.slug === leg.slug);
        assert.ok(route);
        const expected = route.data.stops.slice(leg.from_index - 1, leg.to_index);
        assert.equal(leg.stops.length, leg.stop_count + 1);
        assert.deepEqual(leg.stops.map((stop) => stop.index), expected.map((stop) => stop.index));
        assert.deepEqual(leg.stops.map((stop) => stop.stop_name_en), expected.map((stop) => stop.stop_name_en));
        assert.equal(leg.stops[0].index, leg.from_stop.index);
        assert.equal(leg.stops.at(-1)?.index, leg.to_stop.index);
      }
    }
  }
});

test("ETA can reproduce the last less-walking option of a shared 12-trip search", async () => {
  const args = new URLSearchParams("xfer=2&sort=fewer_walks&walk=130");
  const from = "p_lr4rhu", to = "p_1t6qoq1";
  const trip = await planTrips(from, to, { limit: 12, maxTransfers: 2, sort: "fewer_walks" });
  const selected = trip?.plans[11];
  assert.ok(selected);
  const result = await planTrips(from, to, planOptions(args, 12));
  assert.ok(result?.plans.some((plan) => plan.id === selected.id));
});

test("downloaded routes support new local searches and transfers after a JSON round trip", async () => {
  const routes = await loadTransitRoutes();
  const pack: OfflinePack = JSON.parse(JSON.stringify({
    version: 1, savedAt: Date.now(), routeCount: routes.length, routes,
  }));
  const index = local.buildIndex(validatePack(pack).routes);
  const [stop] = local.searchStopMatches(index, "Kyi Su").stops;
  assert.equal(stop.id, kyiSu);
  assert.ok(local.getRoutesServingStop(index, stop.short_id!)?.routes.some((r) => r.slug === "100"));
  const result = local.planTrips(index, "maw taw yin@17.1082,96.0742", "than din zay@16.9634,96.0622",
    { maxTransfers: 1, walkTransferMeters: 300 });
  assert.deepEqual(result?.plans.map((plan) => plan.total_walk_meters), [250, 241]);
  assert.throws(() => validatePack({ ...pack, routes: pack.routes.slice(1) }), /Invalid offline data/);
  const duplicate = [...pack.routes];
  duplicate[1] = duplicate[0];
  assert.throws(() => validatePack({ ...pack, routes: duplicate }), /Invalid offline data/);
  pack.routes[0].data.stops.pop();
  assert.throws(() => validatePack(pack), /Invalid offline data/);
  pack.routes[0].data.stops = [];
  assert.throws(() => validatePack(pack), /Invalid offline data/);
});

test("GPS selects a forward boarding curb and counts access separately from transfers", async () => {
  const gps = { latitude: 16.876, longitude: 96.28 };
  const result = await planTrips(gps, warso, { maxTransfers: 0, walkTransferMeters: 60 });
  assert.ok(result);
  const plan = result.plans[0];
  const [walk, ride] = plan.legs;
  assert.ok(walk.type === "walk" && ride.type === "ride");
  assert.equal(walk.reason, "access");
  assert.equal(walk.distance_meters, 146);
  assert.equal(ride.from_stop.stop_name_en, "Kyi Su");
  assert.equal(ride.direction, "outbound");
  assert.equal(plan.total_walk_meters, 146);
  assert.equal(plan.walk_minutes, 2);
  assert.equal(plan.transfers, 0);
  const map = collectTripPath(plan.legs);
  assert.deepEqual(map.start, [gps.latitude, gps.longitude]);
  assert.equal(map.transfers.length, 0);
  const urls = mapsWalkUrls(null, walk.to_stop);
  assert.equal(new URL(urls.google).searchParams.has("origin"), false);
  assert.equal(new URL(urls.apple).searchParams.has("saddr"), false);
});

test("GPS compares multiple stops on the same line according to the selected preference", async () => {
  const gps = { latitude: 16.88, longitude: 96.28 };
  const shortest = await planTrips(gps, warso, { maxTransfers: 0, sort: "fewer_walks" });
  const fewest = await planTrips(gps, warso, { maxTransfers: 0, sort: "fewer_hops" });
  assert.ok(shortest && fewest);
  assert.ok(shortest.plans[0].total_walk_meters < fewest.plans[0].total_walk_meters);
  assert.ok(shortest.plans[0].total_ride_stops > fewest.plans[0].total_ride_stops);
  assert.ok(fewest.plans[0].total_walk_meters <= 1200);
});

test("GPS access works with transfers and does not invent trips outside service or at the goal", async () => {
  const result = await planTrips(
    { latitude: 17.1082, longitude: 96.0742 }, "than din zay@16.9634,96.0622",
    { maxTransfers: 1, walkTransferMeters: 300 },
  );
  assert.ok(result);
  const plan = result.plans[0];
  assert.equal(plan.transfers, 1);
  assert.deepEqual(plan.legs.filter((l) => l.type === "walk").map((l) => l.reason),
    ["access", "transfer", "destination"]);
  assert.equal(plan.total_walk_meters, 252);
  for (const gps of [{ latitude: 0, longitude: 0 }, { latitude: 16.782604, longitude: 96.183742 }]) {
    assert.deepEqual((await planTrips(gps, warso))?.plans, []);
  }
});

function segment(...latitudes: number[]) {
  return { stops: latitudes.map((latitude) => ({ stop: { latitude, longitude: 96 } })) };
}

test("a short walk across a cell boundary keeps both incoming lines", () => {
  const graph = buildTransferGraph([
    segment(16.78, 16.7999),
    segment(16.78, 16.79, 16.7999),
    segment(16.8001, 16.81),
  ]);
  const starts = new Map([0, 1].map((route) => [route, new Map([[0, 0]])]));
  const ends = new Map([[2, 1]]);
  const matches = searchTransfers(graph, starts, ends, 1, 60, "balanced", 8);
  assert.deepEqual(matches.map((m) => m.previous?.route), [0, 1]);
  assert.ok(matches.every((m) => m.walk === 22));
});

test("three transfers require four forward rides and cannot chain short walks", () => {
  const graph = buildTransferGraph([
    segment(16.75, 16.76),
    segment(16.76, 16.77),
    segment(16.77, 16.78),
    segment(16.7827, 16.79),
    segment(16.78135, 16.80),
  ]);
  const origins = new Map([[0, new Map([[0, 0]])]]);
  const targets = new Map([[3, 1]]);
  const search = (count: number, meters: number) =>
    searchTransfers(graph, origins, targets, count, meters, "balanced", 8);
  // 0.0027 degrees latitude is just over 300 m, even though it rounds to 300.
  assert.equal(search(3, 300).length, 0);
  const connected = buildTransferGraph([
    segment(16.75, 16.76),
    segment(16.76, 16.77),
    segment(16.77, 16.78),
    segment(16.78269, 16.79),
  ]);
  const find = (count: number, meters: number) =>
    searchTransfers(connected, origins, targets, count, meters, "balanced", 8);
  assert.equal(find(2, 300).length, 0);
  assert.equal(find(3, 299).length, 0);
  const [match] = find(3, 300);
  assert.equal(match.walk, 299);
  assert.equal(match.hops, 4);
});

test("Maw Taw Yin to Than Din Zay finds two cross-grid changes to 143", async () => {
  const search = (walkTransferMeters: number) =>
    planTrips("maw taw yin@17.1082,96.0742", "than din zay@16.9634,96.0622", {
      maxTransfers: 1, walkTransferMeters,
    });
  assert.deepEqual((await search(130))?.plans, []);
  const result = await search(300);
  assert.ok(result);
  const options = result.plans.map((plan) => {
    const rides = plan.legs.filter((leg) => leg.type === "ride");
    const walk = plan.legs.find((leg) => leg.type === "walk" && leg.reason === "transfer");
    assert.ok(walk?.type === "walk");
    assert.ok(rides.every((ride) => ride.from_index < ride.to_index));
    return [rides[0].bus_line, rides[1].bus_line, walk.distance_meters];
  });
  assert.deepEqual(options, [["41", "143", 226], ["90", "143", 217]]);
});

test("Kyi Su to the opposite Warso curb includes the final walk and its time", async () => {
  const result = await planTrips(kyiSu, warsoReturn, 0);
  assert.ok(result);
  ["100", "8", "134"].forEach((line) => {
    const plan = result.plans.find((p) =>
      p.legs.some((leg) => leg.type === "ride" && leg.bus_line === line),
    );
    assert.ok(plan);
    const [ride, exit] = plan.legs;
    assert.ok(ride.type === "ride" && exit.type === "walk");
    assert.equal(ride.direction, "outbound");
    assert.equal(exit.reason, "destination");
    assert.equal(plan.total_walk_meters, 108);
    assert.ok(plan.walk_minutes);
    const map = collectTripPath(plan.legs);
    assert.deepEqual(map.end, [result.to.latitude, result.to.longitude]);
    assert.equal(map.transfers.length, 0);
  });
});

test("a short boarding walk keeps the origin marker and is not a transfer", async () => {
  const result = await planTrips(kyiSuReturn, warso, 0);
  assert.ok(result);
  const plan = result.plans[0];
  const [walk, ride] = plan.legs;
  assert.ok(walk.type === "walk" && ride.type === "ride");
  assert.equal(walk.reason, "cross_to_lane");
  assert.equal(plan.total_walk_meters, 15);
  const map = collectTripPath(plan.legs);
  assert.deepEqual(map.start, [result.from.latitude, result.from.longitude]);
  assert.deepEqual(map.end, [result.to.latitude, result.to.longitude]);
  assert.equal(map.transfers.length, 0);
});

test("matching inbound curbs require no walk or direction change", async () => {
  const result = await planTrips(warsoReturn, kyiSuReturn, 0);
  assert.ok(result);
  const plan = result.plans[0];
  assert.equal(plan.legs.length, 1);
  const [ride] = plan.legs;
  assert.ok(ride.type === "ride");
  assert.equal(ride.direction, "inbound");
  assert.equal(plan.total_walk_meters, 0);
});

test("faster transfer survives the limit and includes its destination walk", async () => {
  const result = await planTrips(kyiSu, warsoReturn, { maxTransfers: 1, limit: 2 });
  assert.ok(result);
  const plan = result.plans[1];
  assert.equal(plan.transfers, 1);
  const exit = plan.legs.at(-1);
  assert.ok(exit?.type === "walk" && exit.reason === "destination");
  assert.equal(collectTripPath(plan.legs).transfers.length, 1);
  const lessWalking = await planTrips(kyiSu, warsoReturn, {
    maxTransfers: 1, limit: 1, sort: "fewer_walks",
  });
  assert.ok(lessWalking);
  assert.ok(lessWalking.plans[0].total_walk_meters < plan.total_walk_meters);
});
