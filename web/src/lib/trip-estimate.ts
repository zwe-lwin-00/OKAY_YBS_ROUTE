import { haversineMeters } from "./geo";
import type { RouteSchedule, SortMode, TripLeg, TripPlan } from "./types";

/** Static planning estimates — not live ETA. */
export const BUS_SPEED_KMH = 16;
export const WALK_SPEED_KMH = 4.5;
export const DWELL_SECONDS_PER_STOP = 28;
export const TRANSFER_PENALTY_MINUTES = 3.5;
export const MAX_TRANSFER_METERS = 300;

const SERVICE_TIME = "Asia/Yangon";
const DAY = 86_400_000;

function scheduleClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

function serviceClock(now: Date): { minute: number; weekday: string; date: Date } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: SERVICE_TIME, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    minute: Number(get("hour")) * 60 + Number(get("minute")),
    weekday: get("weekday").toLowerCase(),
    date: new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00+06:30`),
  };
}

function operatesOn(days: string[] | undefined, weekday: string) {
  if (!days?.length) return true;
  const normalized = days.map((day) => day.trim().toLowerCase());
  return normalized.some((day) =>
    day === "daily" || day === "everyday" || day === "all" ||
    day.startsWith(weekday) || weekday.startsWith(day),
  );
}

export function nextScheduledDeparture(
  schedule: RouteSchedule | undefined,
  at = new Date(),
): { departAt: Date; waitMinutes: number } | null {
  if (!schedule) return null;
  const departureClocks = (schedule.departures ?? []).map(scheduleClock)
    .filter((minute): minute is number => minute !== null)
    .sort((a, b) => a - b);
  const first = schedule.first_departure ? scheduleClock(schedule.first_departure) : null;
  const last = schedule.last_departure ? scheduleClock(schedule.last_departure) : null;
  const headway = schedule.headway_minutes;
  if (!departureClocks.length && (first === null || last === null ||
      !Number.isFinite(headway) || (headway ?? 0) <= 0)) return null;
  for (let offset = 0; offset < 8; offset++) {
    const current = serviceClock(new Date(at.getTime() + offset * DAY));
    if (!operatesOn(schedule.days, current.weekday)) continue;
    const minute = offset ? 0 : current.minute;
    let next: number | undefined;
    next = departureClocks.find((item) => item >= minute);
    if (next === undefined && first !== null && last !== null && headway) {
      next = first >= minute ? first : first + Math.ceil((minute - first) / headway) * headway;
      if (next > last) next = undefined;
    }
    if (next === undefined) continue;
    const departAt = new Date(current.date.getTime() + next * 60_000);
    return { departAt, waitMinutes: Math.max(0, Math.ceil((departAt.getTime() - at.getTime()) / 60_000)) };
  }
  return null;
}

export type { SortMode } from "./types";

export function travelMinutes(meters: number, speedKmh: number): number {
  return (meters / 1000 / speedKmh) * 60;
}

export function formatDuration(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) return `~${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `~${h} h ${rem} min` : `~${h} h`;
}

function walkMinutesForLeg(leg: Extract<TripLeg, { type: "walk" }>) {
  return leg.duration_seconds !== undefined
    ? leg.duration_seconds / 60
    : travelMinutes(leg.distance_meters, WALK_SPEED_KMH);
}

function pathDistanceMeters(
  path: { latitude: number; longitude: number }[],
): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineMeters(
      path[i - 1].latitude,
      path[i - 1].longitude,
      path[i].latitude,
      path[i].longitude,
    );
  }
  return total;
}

export function estimatePlan(plan: TripPlan, now = new Date()): {
  estimated_minutes: number;
  ride_minutes: number;
  walk_minutes: number;
  wait_minutes: number;
  timing_source: "static_estimate" | "schedule";
  depart_at?: Date;
} {
  let rideMinutes = 0;
  let walkMinutes = 0;

  for (const leg of plan.legs) {
    if (leg.type === "walk") {
      walkMinutes += walkMinutesForLeg(leg);
      continue;
    }

    const path = leg.path?.length
      ? leg.path
      : [
          {
            latitude: leg.from_stop.latitude,
            longitude: leg.from_stop.longitude,
          },
          {
            latitude: leg.to_stop.latitude,
            longitude: leg.to_stop.longitude,
          },
        ];
    const moving = travelMinutes(pathDistanceMeters(path), BUS_SPEED_KMH);
    const dwell = (Math.max(0, leg.stop_count - 1) * DWELL_SECONDS_PER_STOP) / 60;
    rideMinutes += moving + dwell;
  }

  let cursor = now;
  let waitMinutes = 0;
  let scheduledRides = 0;
  let departAt: Date | undefined;
  for (const leg of plan.legs) {
    if (leg.type === "walk") {
      cursor = new Date(cursor.getTime() + walkMinutesForLeg(leg) * 60_000);
      continue;
    }
    const departure = nextScheduledDeparture(leg.schedule, cursor);
    if (departure) {
      departAt ??= departure.departAt;
      waitMinutes += departure.waitMinutes;
      scheduledRides++;
      cursor = departure.departAt;
    }
    const ride = estimateRideMinutes(leg);
    cursor = new Date(cursor.getTime() + ride * 60_000);
  }
  return {
    ride_minutes: rideMinutes,
    walk_minutes: walkMinutes,
    wait_minutes: waitMinutes,
    timing_source: scheduledRides ? "schedule" : "static_estimate",
    depart_at: departAt,
    estimated_minutes: rideMinutes + walkMinutes + waitMinutes +
      (plan.transfers - Math.max(0, scheduledRides - 1)) * TRANSFER_PENALTY_MINUTES,
  };
}

export function estimateRideMinutes(leg: TripLeg) {
  if (leg.type === "walk") return walkMinutesForLeg(leg);
  const path = leg.path?.length ? leg.path : [
    { latitude: leg.from_stop.latitude, longitude: leg.from_stop.longitude },
    { latitude: leg.to_stop.latitude, longitude: leg.to_stop.longitude },
  ];
  return travelMinutes(pathDistanceMeters(path), BUS_SPEED_KMH) +
    (Math.max(0, leg.stop_count - 1) * DWELL_SECONDS_PER_STOP) / 60;
}

export function enrichPlanEstimates(plan: TripPlan, now = new Date()): TripPlan {
  const est = estimatePlan(plan, now);
  const minutes = Math.max(1, Math.round(est.estimated_minutes));
  const arrive = new Date(now.getTime() + minutes * 60_000);
  return {
    ...plan,
    estimated_minutes: minutes,
    ride_minutes: Math.round(est.ride_minutes),
    walk_minutes: Math.round(est.walk_minutes),
    wait_minutes: est.wait_minutes,
    estimated_arrive_at: arrive.toISOString(),
    eta_source: est.timing_source,
  };
}

export function clampWalkTransferMeters(meters: number): number {
  if (!Number.isFinite(meters)) return 130;
  return Math.min(MAX_TRANSFER_METERS, Math.max(60, Math.round(meters)));
}

export function sortPlans(plans: TripPlan[], mode: SortMode): TripPlan[] {
  const copy = [...plans];
  copy.sort((a, b) => {
    if (mode === "fewer_walks") {
      return (
        a.total_walk_meters - b.total_walk_meters ||
        a.transfers - b.transfers ||
        a.total_ride_stops - b.total_ride_stops ||
        (a.estimated_minutes ?? a.score) - (b.estimated_minutes ?? b.score)
      );
    }
    if (mode === "fewer_hops") {
      return (
        a.total_ride_stops - b.total_ride_stops ||
        a.transfers - b.transfers ||
        a.total_walk_meters - b.total_walk_meters ||
        (a.estimated_minutes ?? a.score) - (b.estimated_minutes ?? b.score)
      );
    }
    // balanced: prefer time estimate, then transfers
    return (
      (a.estimated_minutes ?? a.score) - (b.estimated_minutes ?? b.score) ||
      a.transfers - b.transfers ||
      a.total_walk_meters - b.total_walk_meters
    );
  });
  return copy;
}

export function mapsWalkUrls(
  from: { latitude: number; longitude: number } | null,
  to: { latitude: number; longitude: number },
): { google: string; apple: string } {
  const o = from && `${from.latitude},${from.longitude}`;
  const d = `${to.latitude},${to.longitude}`;
  return {
    google: `https://www.google.com/maps/dir/?api=1${o ? `&origin=${o}` : ""}&destination=${d}&travelmode=walking`,
    apple: `https://maps.apple.com/?${o ? `saddr=${o}&` : ""}daddr=${d}&dirflg=w`,
  };
}

export function collectTripPath(legs: TripLeg[]): {
  start?: [number, number];
  end?: [number, number];
  ridePaths: {
    bus_line: string;
    direction: string;
    points: { latitude: number; longitude: number }[];
    stops: { latitude: number; longitude: number; name: string; index: string; showLabel: boolean }[];
  }[];
  transfers: {
    latitude: number;
    longitude: number;
    label: string;
  }[];
  walks: {
    from: { latitude: number; longitude: number };
    to: { latitude: number; longitude: number };
    points: { latitude: number; longitude: number }[];
    routing: "straight_line" | "foot";
  }[];
} {
  const ridePaths: {
    bus_line: string;
    direction: string;
    points: { latitude: number; longitude: number }[];
    stops: { latitude: number; longitude: number; name: string; index: string; showLabel: boolean }[];
  }[] = [];
  const transfers: {
    latitude: number;
    longitude: number;
    label: string;
  }[] = [];
  const walks: {
    from: { latitude: number; longitude: number };
    to: { latitude: number; longitude: number };
    points: { latitude: number; longitude: number }[];
    routing: "straight_line" | "foot";
  }[] = [];

  for (const leg of legs) {
    if (leg.type === "walk") {
      walks.push({
        from: {
          latitude: leg.from_stop.latitude,
          longitude: leg.from_stop.longitude,
        },
        to: {
          latitude: leg.to_stop.latitude,
          longitude: leg.to_stop.longitude,
        },
        points: leg.path ?? [
          { latitude: leg.from_stop.latitude, longitude: leg.from_stop.longitude },
          { latitude: leg.to_stop.latitude, longitude: leg.to_stop.longitude },
        ],
        routing: leg.routing ?? "straight_line",
      });
      continue;
    }

    const points =
      leg.path && leg.path.length >= 2
        ? leg.path
        : [
            {
              latitude: leg.from_stop.latitude,
              longitude: leg.from_stop.longitude,
            },
            {
              latitude: leg.to_stop.latitude,
              longitude: leg.to_stop.longitude,
            },
          ];
    if (ridePaths.length) {
      transfers.push({
        latitude: leg.from_stop.latitude,
        longitude: leg.from_stop.longitude,
        label: `Transfer · ${leg.from_stop.stop_name_en}`,
      });
    }
    ridePaths.push({
      bus_line: leg.bus_line,
      direction: leg.direction,
      points,
      stops: leg.stops.map((stop, stopIndex) => ({
        latitude: leg.path?.[stopIndex]?.latitude ??
          (stop.index === leg.from_stop.index ? leg.from_stop.latitude : leg.to_stop.latitude),
        longitude: leg.path?.[stopIndex]?.longitude ??
          (stop.index === leg.from_stop.index ? leg.from_stop.longitude : leg.to_stop.longitude),
        name: stop.stop_name_en,
        index: stop.index,
        showLabel: stopIndex === 0 || stopIndex === leg.stops.length - 1 ||
          stopIndex % Math.max(1, Math.ceil(leg.stops.length / 8)) === 0,
      })),
    });
  }

  const first = legs[0]?.from_stop;
  const last = legs.at(-1)?.to_stop;
  return {
    start: first && [first.latitude, first.longitude],
    end: last && [last.latitude, last.longitude],
    ridePaths, transfers, walks,
  };
}
