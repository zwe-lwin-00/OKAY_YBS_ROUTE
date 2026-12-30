import { NextResponse } from "next/server";
import { isIP } from "node:net";
import { z } from "zod";
import { clampWalkTransferMeters } from "./trip-estimate";
import type { PlanOptions } from "./types";

export const PLAN_LIMIT_MAX = 20;

export const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export function planOptions(params: URLSearchParams, defaultLimit = 8): Required<PlanOptions> {
  const transfers = Number(params.get("maxTransfers") ?? params.get("xfer") ?? 2);
  const sort = params.get("sort");
  return {
    maxTransfers: transfers === 0 || transfers === 1 || transfers === 3 ? transfers : 2,
    limit: clampInt(Number(params.get("limit") ?? defaultLimit), defaultLimit, 1, PLAN_LIMIT_MAX),
    walkTransferMeters: clampWalkTransferMeters(Number(params.get("walk") ?? 130)),
    sort: sort === "fewer_walks" || sort === "fewer_hops" ? sort : "balanced",
  };
}

export const SEARCH_LIMIT_DEFAULT = 12;
export const SEARCH_LIMIT_MAX = 40;

export const NEARBY_LIMIT_DEFAULT = 40;
export const NEARBY_LIMIT_MAX = 80;
export const NEARBY_RADIUS_DEFAULT = 1200;
export const NEARBY_RADIUS_MAX = 5000;
export const NEARBY_RADIUS_MIN = 100;

export function clampInt(
  raw: number,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

export function clampSearchLimit(raw: number): number {
  return clampInt(raw, SEARCH_LIMIT_DEFAULT, 1, SEARCH_LIMIT_MAX);
}

export function clampNearbyLimit(raw: number): number {
  return clampInt(raw, NEARBY_LIMIT_DEFAULT, 1, NEARBY_LIMIT_MAX);
}

export function clampNearbyRadius(raw: number): number {
  return clampInt(raw, NEARBY_RADIUS_DEFAULT, NEARBY_RADIUS_MIN, NEARBY_RADIUS_MAX);
}

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

function forwardedClientIp(request: Request): string {
  if (process.env.TRUST_PROXY !== "true") return "direct";
  const chain = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  for (let index = chain.length - 1; index >= 0; index--) {
    if (isIP(chain[index])) return chain[index];
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp && isIP(realIp) ? realIp : "proxy-unknown";
}

/** Best-effort in-memory rate limit (per process). */
export function rateLimit(
  request: Request,
  {
    key,
    limit = 60,
    windowMs = 60_000,
  }: { key: string; limit?: number; windowMs?: number },
): NextResponse | null {
  const ip = forwardedClientIp(request);
  const bucketKey = `${key}:${ip}`;
  const now = Date.now();
  let bucket = buckets.get(bucketKey);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(bucketKey, bucket);
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    const retry = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return NextResponse.json(
      { error: "Too many requests", retryAfterSeconds: retry },
      {
        status: 429,
        headers: { "Retry-After": String(retry) },
      },
    );
  }
  // opportunistic cleanup
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (now >= v.resetAt) buckets.delete(k);
    }
  }
  return null;
}
