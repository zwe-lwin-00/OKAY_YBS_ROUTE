"use client";

import { useState } from "react";
import type { DataReport, ReportStatus } from "@/lib/report-types";
import { REPORT_STATUSES } from "@/lib/report-types";
import { useLocale } from "@/lib/i18n";

const field = "min-h-10 rounded-xl border border-line bg-bg-elevated px-3 py-2 text-sm text-ink";

export function AdminReports({ token }: { token: string }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [reports, setReports] = useState<DataReport[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<ReportStatus | "all">("open");

  async function load() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/reports", {
        cache: "no-store", headers: { "x-admin-token": token },
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setReports(body.reports);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("report_failed"));
    } finally {
      setBusy(false);
    }
  }

  async function update(id: string, status: ReportStatus) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/reports/${encodeURIComponent(id)}`, {
        method: "PATCH", headers: {
          "x-admin-token": token, "Content-Type": "application/json",
        }, body: JSON.stringify({ status }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setReports((items) => items.map((item) => item.id === id ? body.report : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("report_failed"));
    } finally {
      setBusy(false);
    }

  }

  async function archive() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/reports", {
        method: "DELETE", headers: { "x-admin-token": token },
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setReports((items) => items.filter((item) => item.status === "open" || item.status === "reviewed"));
      window.alert(t("admin_archive_done", { n: body.archived }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("report_failed"));
    } finally {
      setBusy(false);
    }
  }

  function exportReports() {
    const blob = new Blob([JSON.stringify(reports, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "ybs-data-reports.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const shown = filter === "all" ? reports : reports.filter((item) => item.status === filter);
  return (
    <details className="surface mt-4 p-4" onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (event.currentTarget.open) void load();
    }}>
      <summary className="cursor-pointer font-bold text-brand">
        {t("admin_reports")} · {reports.filter((item) => item.status === "open").length}
      </summary>
      {open && <div className="mt-3">
        <div className="mb-3 flex flex-wrap gap-2">
          <select className={field} aria-label={t("admin_report_filter")} value={filter}
            onChange={(event) => setFilter(event.target.value as ReportStatus | "all")}>
            <option value="all">{t("all_stops")}</option>
            {REPORT_STATUSES.map((status) =>
              <option key={status} value={status}>{t(`admin_report_${status}`)}</option>)}
          </select>
          <button className={field} disabled={busy} onClick={() => void load()}>{t("admin_reload")}</button>
          <button className={field} disabled={!reports.length} onClick={exportReports}>{t("admin_export")}</button>
          <button className={field} disabled={busy || !reports.some((item) =>
            item.status === "resolved" || item.status === "dismissed")} onClick={() => void archive()}>
            {t("admin_archive_reports")}
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="max-h-[28rem] space-y-2 overflow-auto">
          {shown.map((report) => (
            <article key={report.id} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-ink-soft">
                <span>{new Date(report.created_at).toLocaleString()}</span>
                <span>{report.id.slice(0, 8)}</span>
              </div>
              <p className="mt-1 font-bold">{report.route_slug || report.stop_id}
                {report.stop_index ? ` · #${report.stop_index}` : ""}</p>
              <p className="text-sm">{t(`report_${report.category}`)}</p>
              <p className="mm mt-2 break-words text-sm text-ink">{report.detail}</p>
              <label className="mt-3 block text-xs font-semibold">{t("admin_report_status")}
                <select className={`${field} ml-2`} disabled={busy} value={report.status}
                  onChange={(event) => void update(report.id, event.target.value as ReportStatus)}>
                  {REPORT_STATUSES.map((status) =>
                    <option key={status} value={status}>{t(`admin_report_${status}`)}</option>)}
                </select>
              </label>
            </article>
          ))}
          {!shown.length && <p className="text-sm text-ink-soft">{t("admin_reports_empty")}</p>}
        </div>
      </div>}
    </details>
  );
}
