import { NextResponse } from "next/server";
import { rateLimit, clampInt } from "@/lib/api-limits";
import { getTransitIndex } from "@/lib/transit-index";
import { mapStops } from "@/lib/transit-engine";
import { transitErrorResponse } from "@/lib/api-errors";

export async function GET(request: Request) {
  const limited = rateLimit(request, { key: "stop-map", limit: 15 });
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const limit = clampInt(Number(params.get("limit") ?? 4000), 4000, 1, 4000);
  try {
    const stops = mapStops(await getTransitIndex(), limit);
    return NextResponse.json({ count: stops.length, stops }, {
      headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" },
    });
  } catch (error) {
    return transitErrorResponse(error, "Stop map unavailable");
  }
}
