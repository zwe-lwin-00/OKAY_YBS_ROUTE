import { NextResponse } from "next/server";

export function transitErrorResponse(error: unknown, message: string) {
  if (typeof error === "object" && error !== null && "code" in error &&
      (error.code === "TRANSIT_DATA_UNAVAILABLE" || error.code === "ROUTE_DATA_UNAVAILABLE")) {
    return NextResponse.json(
      { error: "Transit route data is temporarily unavailable", code: error.code },
      { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json({ error: message }, { status: 500 });
}
