import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { reportStatusSchema, updateReportStatus } from "@/lib/data-reports";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const input = reportStatusSchema.safeParse(body);
  if (!input.success) return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  const { id } = await context.params;
  try {
    const report = await updateReportStatus(id, input.data.status);
    if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });
    return NextResponse.json({ report }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not update data report", error);
    return NextResponse.json({ error: "Could not update report" }, { status: 503 });
  }
}
