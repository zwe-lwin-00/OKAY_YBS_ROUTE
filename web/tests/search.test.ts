import assert from "node:assert/strict";
import test from "node:test";
import { getRouteBySlug, getRouteSummaries } from "../src/lib/data";
import { filterRoutes, filterStops } from "../src/lib/search";
import { getPlaceById, nearbyStops, searchStopMatches, searchStopPlaces } from "../src/lib/transit-index";

test("Nearby limits places, keeps distinct curbs and includes every line at Kar Gyi Gate", async () => {
  const [first, second] = await nearbyStops(16.84739, 96.20904, 100, 2);
  assert.equal(first.stop_name_en, "Kar Gyi Gate");
  assert.equal(first.route_count, 27);
  assert.equal(new Set(first.routes.map((r) => r.slug)).size, 27);
  assert.equal(second.stop_name_en, first.stop_name_en);
  assert.notEqual(second.id, first.id);
  assert.ok(first.distanceMeters < second.distanceMeters);
  assert.equal((await getPlaceById(first.short_id))?.id, first.id);
  const limited = await nearbyStops(16.84739, 96.20904, 100, 1);
  assert.deepEqual(limited, [first]);
  assert.deepEqual(await nearbyStops(0, 0, 5000, 40), []);
});

test("spelling, suffix, Unicode and Zawgyi return the same Hledan curbs first", async () => {
  const expected = await searchStopPlaces("Hledan", 2);
  assert.equal(expected.length, 2);
  assert.ok(expected.every((p) => p.name_mm === "လှည်းတန်း"));
  for (const query of ["Hle Dan", "Hledann", "Hledna", "လှည်းတန်းမှတ်တိုင်", "လွည္းတန္းမွတ္တိုင္"]) {
    assert.deepEqual(await searchStopPlaces(query, 2), expected, query);
  }
  assert.equal((await searchStopPlaces("Bogyoke Market"))[0].name_en, "Bogyoke Zay");
  assert.deepEqual(await searchStopPlaces("!!!"), []);
});

test("Myanmar digits preserve line variants, agency and QR filters", async () => {
  const routes = await getRouteSummaries();
  const variants = filterRoutes(routes, "YBS ၇၀");
  assert.deepEqual(variants.map((r) => r.bus_line), ["70", "70 (Mini Bus)"]);
  assert.deepEqual(filterRoutes(routes, "၇၀", { qrOnly: true }), variants.filter((r) => r.qrSupported));
  assert.deepEqual(filterRoutes(routes, "၇၀", { agency: "GYCT" }), []);
  const route = await getRouteBySlug("100");
  assert.ok(route);
  assert.deepEqual(filterStops(route.data.stops, "ကျီစုမှတ်တိုင်"), filterStops(route.data.stops, "KyiSu"));
});

test("catalog search finds lines serving Hledan even when the stop list is limited", async () => {
  const matches = await searchStopMatches("Hle Dan", 1);
  const serving = new Set(matches.route_slugs);
  assert.equal(matches.stops.length, 1);
  assert.ok(serving.size >= matches.stops[0].route_count);
  const routes = filterRoutes(await getRouteSummaries(), "Hle Dan", { serving });
  assert.ok(routes.length > 0);
  assert.deepEqual(new Set(routes.map((r) => r.slug)), serving);
});
