"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ServingRoute, StopPlace } from "@/lib/types";
import { useLocale } from "@/lib/i18n";
import { EmptyState } from "./EmptyState";
import { FavoriteStopButton } from "./FavoriteButton";
import { RouteListSkeleton } from "./Skeleton";
import { StopPicker } from "./StopPicker";
import { RouteBadge } from "./RouteBadge";
import { getRoutesServingStop } from "@/lib/transit-engine";
import { resolveStop, useOfflineIndex } from "./OfflineContext";
import { ReportIssue } from "./ReportIssue";

export function StopSearchPage({ initialStopId }: { initialStopId?: string }) {
  return <StopSearch key={initialStopId} initialStopId={initialStopId} />;
}

function StopSearch({ initialStopId }: { initialStopId?: string }) {
  const offline = useOfflineIndex();
  const { t } = useLocale();
  const [stop, setStop] = useState<StopPlace | null | undefined>(initialStopId ? undefined : null);
  const [result, setResult] = useState<{ stop: StopPlace; routes: ServingRoute[] | null } | null>(null);
  const [lookupError, setLookupError] = useState<"search_failed" | "stop_unavailable" | null>(null);
  const routes = stop && result?.stop === stop ? result.routes : null;
  const loading = stop === undefined || (stop && result?.stop !== stop);
  const error = lookupError ? t(lookupError) : stop && !loading && !routes ? t("search_failed") : null;

  useEffect(() => {
    if (!initialStopId || stop !== undefined) return;
    let cancelled = false;
    resolveStop(initialStopId, offline).then((place) => {
      if (cancelled) return;
      setStop(place);
      if (!place) setLookupError("stop_unavailable");
    }).catch((err) => {
      if (cancelled) return;
      console.error("Stop lookup failed", err);
      setStop(null);
      setLookupError("search_failed");
    });
    return () => {
      cancelled = true;
    };
  }, [initialStopId, offline, stop]);

  useEffect(() => {
    if (!stop) return;
    let cancelled = false;
    void (async () => {
      try {
        if (offline) {
          const local = getRoutesServingStop(offline, stop.id);
          if (!local) throw new Error("Stop not in offline index");
          setResult({ stop, routes: local.routes });
          return;
        }
        const res = await fetch(
          `/api/stops/routes?id=${encodeURIComponent(stop.id)}`,
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed");
        if (!Array.isArray(data.routes)) throw new Error("Invalid route response");
        if (!cancelled) setResult({ stop, routes: data.routes });
      } catch (err) {
        if (!cancelled) {
          console.error("Stop routes failed", err);
          setResult({ stop, routes: null });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [stop, offline]);

  return (
    <div>
      <div className="mb-5">
        <h1 className="font-[family-name:var(--font-syne)] text-2xl font-bold text-ink sm:text-3xl">
          {t("stop_search")}
        </h1>
        <p className="mm mt-1 text-sm text-ink-soft">{t("stop_search_sub")}</p>
      </div>

      <StopPicker
        label={t("nav_stops")}
        placeholder={t("search_stops_ph")}
        value={stop}
        onChange={(place) => {
          setLookupError(null);
          setStop(place);
        }}
      />

      {!stop ? (
        <div className="mt-5">
          <EmptyState title={t("type_to_search")} />
        </div>
      ) : null}

      {stop ? (
        <div className="mt-5 surface p-4 shadow-[var(--shadow)] backdrop-blur">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-[family-name:var(--font-syne)] text-xl font-bold">
                {stop.name_en}
              </p>
              <p className="mm text-sm text-ink-soft">{stop.name_mm}</p>
              {stop.road ? (
                <p className="mt-1 text-xs text-ink-soft">{stop.road}</p>
              ) : null}
              {stop.ambiguous ? (
                <p className="mt-2 rounded-xl bg-accent/20 px-2 py-1 text-[11px] font-medium text-accent-ink">
                  {stop.ambiguity_hint}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <FavoriteStopButton stop={stop} />
              <ReportIssue stopId={stop.short_id ?? stop.id} />
              <Link
                      href={`/plan?from=${encodeURIComponent(stop.short_id || stop.id)}`}
                className="inline-flex min-h-10 items-center rounded-full border border-line bg-white px-3 text-xs font-bold text-ink-soft"
              >
                {t("use_in_planner")}
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="mt-5">
          <RouteListSkeleton rows={5} />
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}

      {!loading && routes ? (
        <div className="mt-5">
          <p className="mb-2 text-sm text-ink-soft">
            {t("routes_through")} · {t("routes_count", { n: routes.length })}
          </p>
          {routes.length ? (
            <div className="overflow-hidden surface-quiet px-3 backdrop-blur">
              {routes.map((route) => (
                <Link
                  key={route.slug}
                  href={`/routes/${route.slug}`}
                  className="flex items-center gap-3 border-b border-line py-3.5 last:border-b-0"
                >
                  <RouteBadge line={route.bus_line} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{t("line")} {route.bus_line}</p>
                    <p className="mm truncate text-sm text-ink-soft">
                      {route.line_name}
                    </p>
                    <p className="mt-1 text-[11px] text-ink-soft">
                      {route.agency}
                      {route.qrSupported ? " · QR" : ""}
                      {" · "}
                      {route.directions.join(" / ")}
                      {" · #"}
                      {route.stop_indexes.slice(0, 4).join(", #")}
                      {route.stop_indexes.length > 4 ? "…" : ""}
                    </p>
                  </div>
                  <span className="text-brand" aria-hidden>
                    →
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <EmptyState title={t("no_routes_stop")} />
          )}
        </div>
      ) : null}
    </div>
  );
}
