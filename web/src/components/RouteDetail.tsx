"use client";

import Link from "next/link";
import { useState } from "react";
import type { RouteData, RouteSummary, Stop } from "@/lib/types";
import { useLocale } from "@/lib/i18n";
import { FavoriteRouteButton } from "./FavoriteButton";
import { RouteBadge } from "./RouteBadge";
import { RouteMap } from "./RouteMap";
import { StopList } from "./StopList";
import { useOfflineIndex } from "./OfflineContext";
import { ReportIssue } from "./ReportIssue";

export function RouteDetail({ summary, stops, meta }: {
  summary: RouteSummary;
  stops: Stop[];
  meta: RouteData["direction_meta"];
}) {
  const { t, locale } = useLocale();
  const offline = useOfflineIndex();
  const [direction, setDirection] = useState<"outbound" | "inbound" | "all">("all");
  const apex = meta?.apex_index ?? 0;
  const split = meta?.pattern === "out_and_back" && Number.isInteger(apex) && apex > 1 && apex < stops.length;
  const visible = direction === "outbound" ? stops.slice(0, apex)
    : direction === "inbound" ? stops.slice(apex - 1) : stops;
  const name = (stop: Stop) => locale === "mm" ? stop.stop_name_mm || stop.stop_name_en : stop.stop_name_en;
  const last = visible.at(-1);

  return (
    <>
      <Link href="/routes" className="text-sm font-bold text-brand">← {t("all_routes")}</Link>
      <section className="surface my-4 p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <RouteBadge line={summary.bus_line} />
          <h1 className="min-w-0 flex-1 font-display text-xl font-bold">{t("line")} {summary.bus_line}</h1>
          <FavoriteRouteButton route={summary} />
        </div>
        <p className="mm mt-3 font-medium">{summary.line_name}</p>
        <p className="mt-2 text-sm text-ink-soft">
          {summary.agency} · {t("stop_total", { n: stops.length })} · {summary.route_type} · QR: {summary.qr_payment}
        </p>
        <div className="mt-3"><ReportIssue routeSlug={summary.slug} /></div>
        {split && (
          <div className="mt-4 grid grid-cols-3 gap-1 rounded-2xl bg-bg p-1">
            {(["all", "outbound", "inbound"] as const).map((item) => (
              <button key={item} aria-pressed={direction === item} onClick={() => setDirection(item)}
                className={`min-h-11 rounded-xl text-sm font-bold ${direction === item ? "bg-brand text-white" : "text-ink-soft"}`}>
                {t(item === "all" ? "all_stops" : item)}
              </button>
            ))}
          </div>
        )}
      </section>
      <div className={offline ? "pt-5" : "grid items-start lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-5"}>
        {!offline && <div className="isolate lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1">
          <RouteMap key={direction} stops={visible} className="route-map h-[max(20rem,40dvh)] lg:h-[72dvh]" />
        </div>}
        <details open className="route-sheet surface px-4 lg:col-start-1 lg:row-start-1">
          <summary className="cursor-pointer py-3">
            <span className="flex items-center justify-between gap-2 font-bold">
              {t("stop_total", { n: visible.length })}
              <span className="chevron text-brand" aria-hidden>⌄</span>
            </span>
            {last && <span className="text-sm text-ink-soft">
              {name(visible[0])} → {split && direction === "all" && `${name(stops[apex - 1])} → `}{name(last)}
            </span>}
          </summary>
          <div key={direction}><StopList stops={visible} /></div>
        </details>
      </div>
    </>
  );
}
