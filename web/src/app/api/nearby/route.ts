import { NextResponse } from "next/server";
import {
  clampNearbyLimit,
  clampNearbyRadius,
  locationSchema,
  NEARBY_RADIUS_MAX,
  rateLimit,
} from "@/lib/api-limits";
import { nearbyStops } from "@/lib/transit-index";

export function GET(request: Request) {
  return handleNearby(request);
}

export function POST(request: Request) {
  return handleNearby(request);
}

async function handleNearby(request: Request) {
  const limited = rateLimit(request, { key: "nearby", limit: 45 });
  if (limited) return limited;

  const { searchParams } = new URL(request.url);
  let input: unknown;
  if (request.method === "POST") {
    try {
      input = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
  } else {
    input = {
      latitude: Number(searchParams.get("lat")?.trim() || NaN),
      longitude: Number(searchParams.get("lng")?.trim() || NaN),
    };
  }
  const location = locationSchema.safeParse(input);
  const radius = clampNearbyRadius(Number(searchParams.get("radius") ?? 1200));
  const limit = clampNearbyLimit(Number(searchParams.get("limit") ?? 40));

  if (!location.success) {
    return NextResponse.json(
      { error: "Valid latitude (-90 to 90) and longitude (-180 to 180) are required" },
      { status: 400 },
    );
  }

  try {
    const { latitude: lat, longitude: lng } = location.data;
    const stops = await nearbyStops(lat, lng, radius, limit);

    return NextResponse.json({
      lat,
      lng,
      radius,
      count: stops.length,
      stops,
      meta: { limit, radiusMax: NEARBY_RADIUS_MAX },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: "Nearby search failed", detail: String(error) },
      { status: 500 },
    );
  }
}
