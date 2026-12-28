import { loadTransitRoutes } from "@/lib/transit-index";
import { rateLimit } from "@/lib/api-limits";

export async function GET(request: Request) {
  const limited = rateLimit(request, { key: "offline", limit: 6 });
  if (limited) return limited;
  try {
    const routes = await loadTransitRoutes(true);
    return Response.json({ version: 1, savedAt: Date.now(), routeCount: routes.length, routes }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Offline data export failed", error);
    return Response.json({ error: "Offline data unavailable" }, { status: 503 });
  }
}
