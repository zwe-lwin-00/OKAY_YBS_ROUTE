import type { LiveArrival, TripPlan } from "./types";
import { estimatePlan } from "./trip-estimate";
import { z } from "zod";

/**
 * Static ETA helpers — NOT live GPS / vehicle tracking.
 * Ready to swap in a live feed later via LiveEtaProvider.
 */

export type EtaSnapshot = {
  source: "static_estimate" | "schedule" | "live";
  depart_at: string;
  arrive_at: string;
  estimated_minutes: number;
  confidence: "low" | "medium";
  note: string;
};

export function formatClock(date: Date, locale = "en-US"): string {
  return date.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function etaFromMinutes(
  minutes: number,
  now = new Date(),
): EtaSnapshot {
  const m = Math.max(1, Math.round(minutes));
  const arrive = new Date(now.getTime() + m * 60_000);
  return {
    source: "static_estimate",
    depart_at: now.toISOString(),
    arrive_at: arrive.toISOString(),
    estimated_minutes: m,
    confidence: "low",
    note: "Static schedule-free estimate from distance — not live bus tracking",
  };
}

export function etaForPlan(plan: TripPlan, now = new Date()): EtaSnapshot {
  const estimate = estimatePlan(plan, now);
  const minutes = plan.estimated_minutes ?? estimate.estimated_minutes;
  const eta = etaFromMinutes(minutes, now);
  if (estimate.timing_source === "schedule") {
    eta.source = "schedule";
    eta.confidence = "medium";
    eta.note = "Schedule-derived estimate including the next expected boarding time";
    if (estimate.depart_at) eta.depart_at = estimate.depart_at.toISOString();
  }
  return eta;
}

const liveArrivalSchema = z.object({
  route_slug: z.string().optional(),
  bus_line: z.string().optional(),
  stop_id: z.string(),
  arrival_at: z.string().datetime().optional(),
  wait_minutes: z.number().min(0).max(1_440).optional(),
  confidence: z.enum(["low", "medium"]).optional(),
  source: z.string().optional(),
}).refine((value) => value.arrival_at || value.wait_minutes !== undefined);

const livePayloadSchema = z.object({
  arrivals: z.array(liveArrivalSchema).max(100),
});

export type LiveEtaProvider = {
  getVehicleEtas: (stopId: string) => Promise<LiveArrival[] | null>;
};

export const liveEtaProvider: LiveEtaProvider = {
  async getVehicleEtas(stopId) {
    const template = process.env.YBS_LIVE_ETA_URL?.trim();
    if (!template) return null;
    const url = new URL(template.replace("{stopId}", encodeURIComponent(stopId)));
    const timeout = AbortSignal.timeout(4_000);
    const response = await fetch(url, {
      signal: timeout,
      headers: process.env.YBS_LIVE_ETA_TOKEN
        ? { Authorization: `Bearer ${process.env.YBS_LIVE_ETA_TOKEN}` }
        : undefined,
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Live timing provider returned ${response.status}`);
    return livePayloadSchema.parse(await response.json()).arrivals.filter(
      (arrival) => arrival.stop_id === stopId,
    );
  },
};
