import { z } from "zod";
import type { RouteSummary } from "./types";

const timeString = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm (00:00–23:59)");
const serviceDay = z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun", "daily", "everyday", "all"]);

function minutes(value: string | null | undefined) {
  if (!value) return null;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

const stopSchema = z.looseObject({
  index: z.string(),
  stop_name_en: z.string().regex(/\S/, "Enter a stop name"),
  stop_name_mm: z.string(),
  road: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  direction: z
    .enum(["outbound", "inbound", "one_way", "turnaround"])
    .optional(),
  lane: z
    .enum(["unspecified", "right", "left", "center", "shared"])
    .optional(),
  opposite_stop_index: z.string().optional(),
});

const fareSchema = z
  .looseObject({
    currency: z.string().optional(),
    amount_min: z.number().nullable().optional(),
    amount_max: z.number().nullable().optional(),
    notes: z.string().optional(),
    source: z.string().optional(),
    updated_at: z.string().optional(),
  })
  .optional();

const scheduleSchema = z
  .looseObject({
    first_departure: timeString.nullable().optional(),
    last_departure: timeString.nullable().optional(),
    headway_minutes: z.number().int().min(1).max(720).nullable().optional(),
    days: z.array(serviceDay).min(1).max(7).optional(),
    departures: z.array(timeString).min(1).max(500).optional(),
    notes: z.string().optional(),
    source: z.string().optional(),
    updated_at: z.string().optional(),
  })
  .superRefine((schedule, ctx) => {
    const first = minutes(schedule.first_departure);
    const last = minutes(schedule.last_departure);
    if (first !== null && last !== null && first > last) {
      ctx.addIssue({ code: "custom", path: ["last_departure"], message: "Last departure must be after first departure" });
    }
    if ((schedule.first_departure || schedule.last_departure || schedule.headway_minutes) &&
        !(first !== null && last !== null && schedule.headway_minutes != null)) {
      ctx.addIssue({ code: "custom", message: "Headway schedules require first departure, last departure and headway" });
    }
    if (schedule.departures) {
      const sorted = schedule.departures.map((value) => minutes(value)!).sort((a, b) => a - b);
      if (new Set(sorted).size !== sorted.length) {
        ctx.addIssue({ code: "custom", path: ["departures"], message: "Departure times must be unique" });
      }
    }
    if (!schedule.departures?.length && !schedule.headway_minutes) {
      ctx.addIssue({ code: "custom", message: "Schedule needs departures or a valid headway" });
    }
  })
  .optional();

const routeSchema = z.looseObject({
  bus_line: z.string(),
  route_info: z.object({
    "Route Name": z.string(),
    "Line Name": z.string(),
    Agency: z.string(),
    "Route Type": z.string(),
    "Total Stops": z.string(),
    "QR Payment": z.string(),
  }).catchall(z.string()),
  stops: z.array(stopSchema).min(1),
  fare: fareSchema,
  schedule: scheduleSchema,
  direction_meta: z
    .looseObject({
      pattern: z.enum(["out_and_back", "one_way"]),
      apex_index: z.number().int().optional(),
      outbound_label: z.string().optional(),
      inbound_label: z.string().optional(),
      one_way_label: z.string().optional(),
    })
    .optional(),
});

export function validateRoute(input: unknown, summary: RouteSummary) {
  return routeSchema.superRefine((route, ctx) => {
    function issue(path: (string | number)[], message: string) {
      ctx.addIssue({ code: "custom", path, message });
    }
    if (route.bus_line !== summary.bus_line) issue(["bus_line"], `Expected line ${summary.bus_line}`);
    const catalogFields = {
      "Route Name": summary.route_name,
      "Line Name": summary.line_name,
      Agency: summary.agency,
      "Route Type": summary.route_type,
      "QR Payment": summary.qr_payment,
    };
    for (const [field, value] of Object.entries(catalogFields)) {
      if (route.route_info[field] !== value) {
        issue(["route_info", field], "This field is managed in the route catalog");
      }
    }
    const count = route.stops.length;
    if (count !== summary.total_stops || route.route_info["Total Stops"] !== `${count} stops`) {
      issue(["stops"], `Keep the catalog count of ${summary.total_stops} stops`);
    }
    const meta = route.direction_meta;
    const apex = meta?.apex_index;
    if (meta?.pattern === "out_and_back" && (!apex || apex < 2 || apex >= count)) {
      issue(["direction_meta", "apex_index"], "Turnaround must be between the first and last stops");
    }
    route.stops.forEach((stop, i) => {
      const pos = i + 1;
      if (stop.latitude === 0 && stop.longitude === 0) {
        issue(["stops", i, "latitude"], "Missing location (0, 0) is excluded from routing");
      }
      if (stop.index !== String(pos)) issue(["stops", i, "index"], `Expected ${pos}`);
      const opposite = stop.opposite_stop_index;
      if (opposite !== undefined && (opposite === stop.index || route.stops[Number(opposite) - 1]?.index !== opposite)) {
        issue(["stops", i, "opposite_stop_index"], "Choose another existing stop number");
      }
      if (meta && stop.direction && (meta.pattern === "one_way" || apex)) {
        const expected = meta.pattern === "one_way" ? "one_way" : pos === apex ? "turnaround"
          : pos < Number(apex) ? "outbound" : "inbound";
        if (stop.direction !== expected) issue(["stops", i, "direction"], `Expected ${expected}`);
      }
    });
  }).safeParse(input);
}

export function validationMessage(error: z.ZodError) {
  return error.issues.slice(0, 4).map(({ path, message }) =>
    `${path[0] === "stops" && typeof path[1] === "number"
      ? `Stop #${path[1] + 1} ${path.slice(2).join(".")}` : path.join(".")}: ${message}`,
  ).join("\n");
}
