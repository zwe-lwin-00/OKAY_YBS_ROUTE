import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/api-limits";
import { createReport, reportInputSchema } from "@/lib/data-reports";

export async function POST(request: Request) {
  const limited = rateLimit(request, { key: "report", limit: 5, windowMs: 5 * 60_000 });
  if (limited) return limited;
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid report" }, { status: 400 });
  }
  const report = await reportInputSchema.safeParseAsync(input);
  if (!report.success) {
    return NextResponse.json({ error: report.error.issues[0]?.message ?? "Invalid report" }, { status: 400 });
  }
  try {
    const saved = await createReport(report.data);
    return NextResponse.json({ id: saved.id, status: saved.status }, {
      status: 201, headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Could not save data report", error);
    if (error instanceof Error && "code" in error && error.code === "REPORT_CAPACITY_REACHED") {
      return NextResponse.json(
        { error: "Report storage is full. The operator must export and archive existing reports." },
        { status: 507, headers: { "Retry-After": "3600" } },
      );
    }
    return NextResponse.json({ error: "Could not save report" }, { status: 503 });
  }
}
