import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { locationSchema, PLAN_LIMIT_MAX, planOptions, rateLimit } from "@/lib/api-limits";
import { planTrips, resetTransitIndex } from "@/lib/transit-index";
import { BOARDING_RADIUS_METERS } from "@/lib/geo";
import type { LatLng } from "@/lib/types";
import { transitErrorResponse } from "@/lib/api-errors";

export function GET(request: Request) {
  return handlePlan(request, false);
}

export function POST(request: Request) {
  return handlePlan(request, true);
}

async function handlePlan(request: Request, gps: boolean) {
  const limited = rateLimit(request, { key: "plan", limit: 40 });
  if (limited) return limited;

  const { searchParams } = new URL(request.url);
  let from: string | LatLng | null = searchParams.get("from");
  if (gps) {
    if (from !== null) {
      return NextResponse.json({ error: "Use either a stop or GPS, not both" }, { status: 400 });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const location = locationSchema.safeParse(body);
    if (!location.success) {
      return NextResponse.json({ error: "Valid latitude and longitude required" }, { status: 400 });
    }
    from = location.data;
  }
  const to = searchParams.get("to");
  const options = planOptions(searchParams);

  // Index rebuild is admin-only (was public refresh=1 → cache stampede).
  if (searchParams.get("refresh") === "1") {
    const denied = requireAdmin(request);
    if (denied) return denied;
    resetTransitIndex();
  }

  if (!from || !to) {
    return NextResponse.json(
      { error: gps ? "Destination stop required" : "from and to place ids are required" },
      { status: 400 },
    );
  }

  try {
    const result = await planTrips(from, to, options);
    if (!result) {
      return NextResponse.json({ error: "Unknown from/to stop" }, { status: 404 });
    }
    return NextResponse.json({
      ...result,
      meta: {
        maxTransfers: options.maxTransfers,
        walkTransferMeters: options.walkTransferMeters,
        limit: options.limit,
        limitMax: PLAN_LIMIT_MAX,
        eta: "static_estimate",
        walking: result.meta?.routed_walk_legs ? "foot" : "straight_line",
        routedWalkLegs: result.meta?.routed_walk_legs ?? 0,
        ...(gps && { boardingRadiusMeters: BOARDING_RADIUS_METERS }),
      },
    }, gps ? { headers: { "Cache-Control": "private, no-store" } } : undefined);
  } catch (error) {
    return transitErrorResponse(error, "Trip planning failed");
  }
}
