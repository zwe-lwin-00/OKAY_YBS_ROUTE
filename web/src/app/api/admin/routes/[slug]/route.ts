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
  const loaded = await getRouteBySlug(slug, true);
  if (!loaded) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(loaded, {
    headers: { ETag: routeRevision(loaded.data), "Cache-Control": "private, no-store" },
  });
}

export async function PUT(request: Request, ctx: Ctx) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { slug } = await ctx.params;
  const existing = await getRouteBySlug(slug);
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
    if (!await writeRouteData(slug, parsed.data, request.headers.get("if-match"))) {
      return NextResponse.json({ error: "Route changed or busy. Export your draft and reopen the route." }, { status: 409 });
    }
    resetTransitIndex();
    return NextResponse.json({ ok: true, slug }, { headers: { ETag: routeRevision(parsed.data) } });
  } catch (error) {
    console.error("Route save failed", slug, error);
    return NextResponse.json({ error: "Could not write route data" }, { status: 500 });
  }
}
