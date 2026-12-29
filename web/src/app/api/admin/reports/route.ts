import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { listReports } from "@/lib/data-reports";

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    return NextResponse.json({ reports: await listReports() }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Could not read data reports", error);
    return NextResponse.json({ error: "Could not load reports" }, { status: 503 });
  }
}
