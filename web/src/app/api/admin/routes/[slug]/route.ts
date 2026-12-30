import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { validateRoute, validationMessage } from "@/lib/admin-validation";
import { getRouteBySlug, routeRevision, writeRouteData } from "@/lib/data";
import { resetTransitIndex } from "@/lib/transit-index";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { slug } = await ctx.params;
  let loaded;
  try {
    loaded = await getRouteBySlug(slug, true);
  } catch {
    return NextResponse.json({ error: "Route data temporarily unavailable" }, { status: 503 });
  }
  if (!loaded) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(loaded, {
    headers: { ETag: routeRevision(loaded.data), "Cache-Control": "private, no-store" },
  });
}

export async function PUT(request: Request, ctx: Ctx) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const revision = request.headers.get("if-match")?.trim();
  if (!revision || revision === "*") {
    return NextResponse.json(
      { error: "If-Match with the current ETag is required" },
      { status: 428, headers: { "Accept-Patch": "application/json" } },
    );
  }
  const { slug } = await ctx.params;
  let existing;
  try {
    existing = await getRouteBySlug(slug);
  } catch {
    return NextResponse.json({ error: "Route data temporarily unavailable" }, { status: 503 });
  }
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = validateRoute(body, existing.summary);
  if (!parsed.success) {
    return NextResponse.json(
      { error: validationMessage(parsed.error), detail: parsed.error.flatten() },
      { status: 400 },
    );
  }
  try {
    const result = await writeRouteData(slug, parsed.data, revision);
    if (result === "not_found") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (result === "busy") {
      return NextResponse.json(
        { error: "Route is being saved. Retry after the current write finishes." },
        { status: 409, headers: { "Retry-After": "1" } },
      );
    }
    if (result === "conflict") {
      return NextResponse.json(
        { error: "Route changed. Export your draft and reopen the route." },
        { status: 412 },
      );
    }
    resetTransitIndex();
    return NextResponse.json({ ok: true, slug }, { headers: { ETag: routeRevision(parsed.data) } });
  } catch (error) {
    console.error("Route save failed", slug, error);
    return NextResponse.json({ error: "Could not write route data" }, { status: 500 });
  }
}
