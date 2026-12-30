import assert from "node:assert/strict";
import test from "node:test";
import { validateRoute, validationMessage } from "../src/lib/admin-validation";
import { getRouteBySlug, getRouteSummaries } from "../src/lib/data";

test("admin validation accepts all catalog routes without discarding fields", async () => {
  for (const summary of await getRouteSummaries()) {
    const loaded = await getRouteBySlug(summary.slug);
    assert.ok(loaded);
    const result = validateRoute(loaded.data, summary);
    assert.ok(result.success, summary.slug);
    assert.deepEqual(result.data, loaded.data);
  }
});

test("invalid stop coordinates, references and directions identify the affected row", async () => {
  const loaded = await getRouteBySlug("100");
  assert.ok(loaded);
  const route = structuredClone(loaded.data);
  Object.assign(route.stops[1], { latitude: 91, longitude: -181, opposite_stop_index: "2", direction: "inbound" });
  const result = validateRoute(route, loaded.summary);
  assert.ok(!result.success);
  const message = validationMessage(result.error);
  for (const key of ["latitude", "longitude", "opposite_stop_index", "direction"]) {
    assert.ok(message.includes(`Stop #2 ${key}`), message);
  }
});

test("admin rejects a different line, a stale count or an invalid turnaround", async () => {
  const loaded = await getRouteBySlug("100");
  assert.ok(loaded);
  const { summary, data } = loaded;
  for (const edit of [
    { bus_line: "103" },
    { route_info: { ...data.route_info, Agency: "Different agency" } },
    { stops: [{ ...data.stops[0], latitude: 0, longitude: 0 }, ...data.stops.slice(1)] },
    { stops: data.stops.slice(1) },
    { direction_meta: { pattern: "out_and_back", apex_index: data.stops.length } },
  ]) {
    assert.equal(validateRoute({ ...data, ...edit }, summary).success, false);
  }
});

test("admin schedule validation rejects malformed timing and accepts a complete timetable", async () => {
  const loaded = await getRouteBySlug("100");
  assert.ok(loaded);
  const { summary, data } = loaded;
  for (const schedule of [
    { departures: ["99:99"] },
    { first_departure: "07:00", last_departure: "06:00", headway_minutes: 15 },
    { first_departure: "07:00", last_departure: "20:00", headway_minutes: -1 },
    { first_departure: "07:00", last_departure: "20:00", headway_minutes: 15, days: ["funday"] },
    { departures: ["07:00", "07:00"] },
    { first_departure: "07:00" },
  ]) {
    assert.equal(validateRoute({ ...data, schedule }, summary).success, false, JSON.stringify(schedule));
  }
  const valid = validateRoute({
    ...data,
    schedule: {
      first_departure: "07:00", last_departure: "20:00",
      headway_minutes: 20, days: ["mon", "tue", "wed", "thu", "fri"],
    },
  }, summary);
  assert.equal(valid.success, true);
  const explicit = validateRoute({
    ...data, schedule: { departures: ["07:00", "07:20"], days: ["daily"] },
  }, summary);
  assert.equal(explicit.success, true);
});
