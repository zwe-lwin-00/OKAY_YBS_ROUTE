import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDataRoot, getRouteBySlug } from "./data";
import { REPORT_CATEGORIES, REPORT_STATUSES, type DataReport } from "./report-types";
import { getPlaceById } from "./transit-index";

export { REPORT_CATEGORIES, REPORT_STATUSES };

export const reportInputSchema = z.object({
  route_slug: z.string().max(80).optional(),
  stop_id: z.string().max(160).optional(),
  stop_index: z.string().max(20).optional(),
  category: z.enum(REPORT_CATEGORIES),
  detail: z.string().trim().min(5).max(500),
  source_url: z.string().max(300).optional(),
  website: z.string().max(0).optional(),
}).superRefine(async (value, ctx) => {
  if (!value.route_slug && !value.stop_id) {
    ctx.addIssue({ code: "custom", message: "Route or stop is required" });
  }
  if (value.route_slug && !(await getRouteBySlug(value.route_slug))) {
    ctx.addIssue({ code: "custom", path: ["route_slug"], message: "Unknown route" });
  }
  if (value.stop_id && !(await getPlaceById(value.stop_id))) {
    ctx.addIssue({ code: "custom", path: ["stop_id"], message: "Unknown stop" });
  }
});

export const reportStatusSchema = z.object({ status: z.enum(REPORT_STATUSES) });
export type DataReportInput = z.infer<typeof reportInputSchema>;

const writes = new Set<string>();

function reportsPath() {
  return process.env.YBS_REPORTS_FILE
    ? path.resolve(process.env.YBS_REPORTS_FILE)
    : path.join(getDataRoot(), ".data", "reports.json");
}

async function readReports(): Promise<DataReport[]> {
  try {
    const raw = await fs.readFile(reportsPath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("Invalid reports file");
    return parsed as DataReport[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function writeReports(reports: DataReport[]) {
  const file = reportsPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, `${JSON.stringify(reports, null, 2)}\n`, { flag: "wx" });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function locked<T>(action: () => Promise<T>): Promise<T> {
  const key = reportsPath();
  if (writes.has(key)) throw new Error("Reports are busy");
  writes.add(key);
  try {
    return await action();
  } finally {
    writes.delete(key);
  }
}

export async function createReport(input: DataReportInput) {
  return locked(async () => {
    const reports = await readReports();
    const content: Omit<DataReportInput, "website"> = {
      route_slug: input.route_slug,
      stop_id: input.stop_id,
      stop_index: input.stop_index,
      category: input.category,
      detail: input.detail,
      source_url: input.source_url,
    };
    const report: DataReport = {
      ...content,
      id: randomUUID(),
      created_at: new Date().toISOString(),
      status: "open",
      source_url: input.source_url ? new URL(input.source_url, "http://local").pathname : undefined,
    };
    reports.push(report);
    await writeReports(reports.slice(-5000));
    return report;
  });
}

export function listReports() {
  return locked(readReports);
}

export function updateReportStatus(id: string, status: DataReport["status"]) {
  return locked(async () => {
    const reports = await readReports();
    const report = reports.find((item) => item.id === id);
    if (!report) return null;
    report.status = status;
    await writeReports(reports);
    return report;
  });
}
