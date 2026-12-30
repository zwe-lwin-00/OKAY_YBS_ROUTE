"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { NearbyStop } from "@/lib/types";
import { travelMinutes, WALK_SPEED_KMH } from "@/lib/trip-estimate";
import { BOARDING_RADIUS_METERS, formatDistance, requestLocation } from "@/lib/geo";
import { useLocale } from "@/lib/i18n";
import { EmptyState } from "./EmptyState";
import { RouteListSkeleton } from "./Skeleton";
import { nearbyStops } from "@/lib/transit-engine";
import { useOfflineIndex } from "./OfflineContext";

export function NearbyClient() {
  const offline = useOfflineIndex();
  const { t } = useLocale();
  const [status, setStatus] = useState<"idle" | "locating" | "loading" | "ready" | "error">(
    "idle",
  );
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<NearbyStop[]>([]);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  const findNearby = useCallback(async (lat: number, lng: number, signal: AbortSignal) => {
    setStatus("loading");
    setError(null);
    try {
      if (offline) {
        setResults(nearbyStops(offline, lat, lng, BOARDING_RADIUS_METERS, 40));
        setStatus("ready");
        return;
      }
      const res = await fetch(
        `/api/nearby?radius=${BOARDING_RADIUS_METERS}&limit=40`,
        { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ latitude: lat, longitude: lng }), cache: "no-store", signal },
      );
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data = (await res.json()) as { stops: NearbyStop[] };
      if (!Array.isArray(data.stops)) throw new Error("Invalid nearby response");
      setResults(data.stops);
      setStatus("ready");
    } catch (err) {
      if (signal.aborted) return;
      setStatus("error");
      setError(err instanceof Error ? err.message : "Nearby search failed");
    }
  }, [offline]);

  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setStatus("error");
      setError(t("gps_unavailable"));
      return;
    }
    setStatus("locating");
    setError(null);
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    requestLocation(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        void findNearby(lat, lng, controller.signal);
      },
      (err) => {
        setStatus("error");
        setError(t(err.code === 1 ? "gps_denied" : err.code === 3 ? "gps_timeout" : "gps_unavailable"));
      },
      controller.signal,
    );
  }, [findNearby, t]);

  return (
    <div>
      <div className="surface p-5">
        <h1 className="font-[family-name:var(--font-syne)] text-2xl font-bold text-ink">
          {t("nearby_stops")}
        </h1>
        <p className="mm mt-2 text-sm text-ink-soft">{t("stop_search_sub")}</p>
        <p className="mt-2 text-xs text-ink-soft" role="status">
          {status === "locating" ? t("nearby_locating") : status === "loading" ? t("searching") : t("nearby_hint")}
        </p>
        <button
          type="button"
          onClick={locate}
          disabled={status === "locating" || status === "loading"}
          className="mt-4 min-h-12 w-full rounded-2xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-deep active:scale-[0.99] sm:w-auto sm:px-6"
        >
          {status === "locating" || status === "loading"
            ? t("loading")
            : t("nearby_stops")}
        </button>
        {error ? <p role="alert" aria-live="assertive" className="mt-3 text-sm text-red-700">{error}</p> : null}
      </div>

      {status === "loading" || status === "locating" ? (
        <div className="mt-5">
          <RouteListSkeleton rows={4} />
        </div>
      ) : null}

      {status === "ready" ? (
        results.length ? (
          <div className="mt-5 overflow-hidden surface-quiet px-3 backdrop-blur" aria-live="polite" aria-label={t("nearby_stops")}>
            {results.map((stop) => (
              <article
                key={stop.id}
                className="flex items-start gap-3 border-b border-line py-3.5 last:border-b-0"
              >
                <span className="mt-0.5 rounded-full bg-accent/30 px-2.5 py-1 text-xs font-bold text-accent-ink">
                  {formatDistance(stop.distanceMeters)}
                </span>
                <div className="min-w-0">
                  <Link href={`/stops?id=${stop.short_id}`} className="block font-semibold text-brand hover:underline">
                    {stop.stop_name_en} · {stop.stop_name_mm} →
                  </Link>
                  <p className="mt-1 text-xs text-ink-soft">{stop.road}</p>
                  {Math.round(stop.distanceMeters) > 0 && (
                    <p className="mt-1 text-xs text-ink-soft">
                      {t("nearby_walk", { n: Math.ceil(travelMinutes(stop.distanceMeters, WALK_SPEED_KMH)) })}
                    </p>
                  )}
                  <p className="mt-2 text-xs font-semibold">{t("routes_count", { n: stop.route_count })}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {stop.routes.map((route) => (
                      <Link key={route.slug} href={`/routes/${route.slug}`} prefetch={false}
                        title={route.line_name}
                        className="rounded-xl bg-brand/10 px-2.5 py-2 text-xs font-bold text-brand hover:bg-brand/20">
                        {route.bus_line}
                      </Link>
                    ))}
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="mt-5">
            <EmptyState title={t("empty_nearby")} />
          </div>
        )
      ) : null}
    </div>
  );
}
