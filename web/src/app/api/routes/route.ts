import { NextResponse } from "next/server";
import { getRouteSummaries } from "@/lib/data";
import { getTransitIndex } from "@/lib/transit-index";
import { transitErrorResponse } from "@/lib/api-errors";

export async function GET() {
  try {
    await getTransitIndex();
    const routes = await getRouteSummaries();
    return NextResponse.json({ route_count: routes.length, routes });
  } catch (error) {
    return transitErrorResponse(error, "Failed to load catalog");
  }
}
