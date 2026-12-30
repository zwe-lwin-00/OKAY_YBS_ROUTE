"use client";

import { useEffect, useRef, useState } from "react";
import { REPORT_CATEGORIES } from "@/lib/report-types";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/i18n";
import { useOfflineIndex } from "./OfflineContext";

type Props = {
  routeSlug?: string;
  stopId?: string;
  stopIndex?: string;
};

const field = "mt-2 min-h-11 w-full rounded-xl border border-line bg-bg-elevated px-3 py-2 text-ink";

export function ReportIssue({ routeSlug, stopId, stopIndex }: Props) {
  const { t } = useLocale();
  const offline = useOfflineIndex();
  const dialog = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [category, setCategory] = useState<(typeof REPORT_CATEGORIES)[number]>("wrong_stop");
  const [detail, setDetail] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (visible) dialog.current?.showModal();
  }, [visible]);
  if (offline) return null;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          route_slug: routeSlug, stop_id: stopId, stop_index: stopIndex,
          category, detail, website, source_url: window.location.pathname,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Report failed");
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("report_failed"));
    } finally {
      setBusy(false);
    }
  }

  function open() {
    setDone(false);
    setError("");
    setVisible(true);
  }

  function close() {
    dialog.current?.close();
    setVisible(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  return (
    <>
      <button ref={triggerRef} type="button" className="min-h-11 rounded-full border border-line bg-white px-3 text-xs font-bold text-ink-soft"
        onClick={open}>{t("report_issue")}</button>
      {visible && <dialog ref={dialog} className="surface w-[min(92vw,32rem)] p-5 backdrop:backdrop-blur-sm"
        aria-label={t("report_issue")}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}>
        <h2 className="text-lg font-bold">{t("report_title")}</h2>
        <p className="mt-1 text-sm text-ink-soft">{t("report_privacy")}</p>
        {done ? (
          <div className="py-5 text-center">
            <p role="status" className="font-bold text-brand">{t("report_thanks")}</p>
            <button type="button" className="btn-primary mt-4" onClick={close}>{t("close")}</button>
          </div>
        ) : (
          <form className="mt-4 space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <label className="block text-sm font-semibold">{t("report_category")}
              <select className={field} value={category} onChange={(event) =>
                setCategory(event.target.value as (typeof REPORT_CATEGORIES)[number])}>
                {REPORT_CATEGORIES.map((value) =>
                  <option key={value} value={value}>{t(`report_${value}` as MessageKey)}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">{t("report_detail")}
              <textarea className={`${field} min-h-28 resize-y`} required minLength={5} maxLength={500}
                value={detail} onChange={(event) => setDetail(event.target.value)}
                placeholder={t("report_detail_ph")} />
            </label>
            <label className="absolute -left-[10000px]" aria-hidden>
              Website<input tabIndex={-1} autoComplete="off" value={website}
                onChange={(event) => setWebsite(event.target.value)} />
            </label>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex gap-2">
              <button type="submit" className="btn-primary flex-1" disabled={busy}>{t(busy ? "report_sending" : "report_send")}</button>
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={close}>{t("close")}</button>
            </div>
          </form>
        )}
      </dialog>}
    </>
  );
}
