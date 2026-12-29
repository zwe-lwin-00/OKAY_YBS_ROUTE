import { NextResponse } from "next/server";
import { etaForPlan, liveEtaProvider } from "@/lib/eta";
import { planTrips } from "@/lib/transit-index";
import { planOptions } from "@/lib/api-limits";
import { transitErrorResponse } from "@/lib/api-errors";
import { rateLimit } from "@/lib/api-limits";

/**
 * Static ETA for a trip (or placeholder for future live feed).
 * Accept both API parameters and planner share links.
 */
export async function GET(request: Request) {
  const limited = rateLimit(request, { key: "eta", limit: 60 });
  if (limited) return limited;
  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const stopId = searchParams.get("stopId");
  const planId = searchParams.get("planId") ?? searchParams.get("plan");

  if (stopId) {
    try {
      const live = await liveEtaProvider.getVehicleEtas(stopId);
      if (live) {
        return NextResponse.json({ source: "live", stop_id: stopId, etas: live }, {
          headers: { "Cache-Control": "private, max-age=10", "X-Timing-Source": "live" },
        });
      }
      return NextResponse.json({
        error: "Live transit timing is not configured",
        code: "TIMING_UNAVAILABLE",
      }, { status: 503, headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("Live ETA provider failed", error);
      return NextResponse.json({
        error: "Live transit timing provider is unavailable",
        code: "TIMING_PROVIDER_UNAVAILABLE",
      }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
  }

  if (!from || !to) {
    return NextResponse.json(
      {
        error: "from and to required for static ETA (or stopId with live feed)",
        note: "No live AVL feed configured — returning static or schedule-derived estimates only",
      },
      { status: 400 },
    );
  }

  let result;
  try {
    result = await planTrips(from, to, planOptions(searchParams, planId ? 12 : 8));
    if (!result) return NextResponse.json({ error: "Unknown from/to stop" }, { status: 404 });
  } catch (error) {
    return transitErrorResponse(error, "Trip planning failed");
  }

  const plan = planId ? result.plans.find((p) => p.id === planId) : result.plans[0];
  if (!plan) {
    if (planId) return NextResponse.json({ error: "Selected trip not found" }, { status: 404 });
    return NextResponse.json({
      source: "static_estimate",
      from: result.from,
      to: result.to,
      etas: [],
      note: "No trip plans to estimate",
    });
  }

  const eta = etaForPlan(plan);
  return NextResponse.json({
    source: eta.source,
    from: result.from,
    to: result.to,
    plan_id: plan.id,
    summary: plan.summary,
    eta,
    alternatives: result.plans.slice(0, 5).map((p) => ({
      plan_id: p.id,
      summary: p.summary,
      eta: etaForPlan(p),
    })),
  });
}
