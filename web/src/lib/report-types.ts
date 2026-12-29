export const REPORT_STATUSES = ["open", "reviewed", "resolved", "dismissed"] as const;
export const REPORT_CATEGORIES = [
  "wrong_stop", "wrong_location", "wrong_direction", "missing_route", "other",
] as const;

export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export type DataReport = {
  id: string;
  created_at: string;
  status: ReportStatus;
  route_slug?: string;
  stop_id?: string;
  stop_index?: string;
  category: ReportCategory;
  detail: string;
  source_url?: string;
};
