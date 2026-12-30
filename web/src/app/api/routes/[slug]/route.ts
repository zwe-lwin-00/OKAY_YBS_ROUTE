import { NextResponse } from "next/server";
import { getRouteBySlug, RouteDataError } from "@/lib/data";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  try {
    const result = await getRouteBySlug(slug);
    if (!result) {
      return NextResponse.json({ error: "Route not found" }, { status: 404 });
    }
    return NextResponse.json(result.data);
  } catch (error) {
    const unavailable = error instanceof RouteDataError ||
      (typeof error === "object" && error !== null && "code" in error &&
       error.code === "ROUTE_DATA_UNAVAILABLE");
    return NextResponse.json(
      { error: unavailable ? "Route data temporarily unavailable" : "Failed to load route",
        ...(unavailable && { code: "ROUTE_DATA_UNAVAILABLE" }) },
      { status: unavailable ? 503 : 500,
        ...(unavailable && { headers: { "Retry-After": "30", "Cache-Control": "no-store" } }) },
    );
  }
}
