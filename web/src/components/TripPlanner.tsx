"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { LatLng, LiveArrival, RecentTrip, StopPlace, TripPlan } from "@/lib/types";
import { buildPlaceIds } from "@/lib/stop-id";
import { formatClock } from "@/lib/eta";
import { AT_DESTINATION_METERS, formatDistance, haversineMeters, requestLocation } from "@/lib/geo";
import { loadRecentTrips, saveRecentTrip } from "@/lib/recent-trips";
import {
  clampWalkTransferMeters,
  formatDuration,
  mapsWalkUrls,
  sortPlans,
  type SortMode,
} from "@/lib/trip-estimate";
import { useLocale } from "@/lib/i18n";
import { StopPicker } from "./StopPicker";
import { TripMap } from "./TripMap";
import { planTrips } from "@/lib/transit-engine";
import { resolveStop, useOfflineIndex } from "./OfflineContext";

type Xfer = 0 | 1 | 2 | 3;

function shareId(place: StopPlace): string {
  return place.short_id || place.id;
}

function tripLines(plan: TripPlan) {
  return plan.legs.filter((leg) => leg.type === "ride").map((leg) => leg.bus_line).join(" → ");
}

export function TripPlanner() {
  const offline = useOfflineIndex();
  const { t, locale } = useLocale();
  const searchParams = useSearchParams();
  const [from, setFrom] = useState<StopPlace | null>(null);
  const [gps, setGps] = useState<(LatLng & { accuracy: number }) | null>(null);
  const [locating, setLocating] = useState(false);
  const [to, setTo] = useState<StopPlace | null>(null);
  const [maxTransfers, setMaxTransfers] = useState<Xfer>(2);
  const [walkMeters, setWalkMeters] = useState(130);
  const [sortMode, setSortMode] = useState<SortMode>("balanced");
  const [loading, setLoading] = useState(false);
  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<TripPlan[] | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [mapPicker, setMapPicker] = useState<"from" | "to" | null>(null);
  const [liveResult, setLiveResult] = useState<{ planId: string; arrival: LiveArrival | null } | null>(null);
  const [recent, setRecent] = useState<RecentTrip[]>([]);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const qrDialog = useRef<HTMLDialogElement>(null);
  const qrTrigger = useRef<HTMLButtonElement>(null);
  const fromMapTrigger = useRef<HTMLButtonElement>(null);
  const toMapTrigger = useRef<HTMLButtonElement>(null);
  const resultsHeading = useRef<HTMLParagraphElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const [qrUrl, setQrUrl] = useState("");
  const pending = useRef<AbortController | null>(null);
  const startWithGps = useRef(searchParams.get("gps") === "1");

  useEffect(() => () => pending.current?.abort(), []);

  function beginRequest() {
    pending.current?.abort();
    pending.current = new AbortController();
    return pending.current.signal;
  }

  const canPlan = Boolean(to && (gps || (from && from.id !== to.id)));
  const atDestination = gps && to &&
    haversineMeters(gps.latitude, gps.longitude, to.latitude, to.longitude) <= AT_DESTINATION_METERS;

  function clearResult() {
    setError(null);
    setPlans(null);
    setSelectedPlanId(null);
    setDetailOpen(false);
    setMapPicker(null);
    setShareNote(null);
    if (window.location.search) window.history.replaceState(null, "", "/plan");
  }

  function closeMapPicker() {
    const role = mapPicker;
    setMapPicker(null);
    requestAnimationFrame(() => (role === "from" ? fromMapTrigger : toMapTrigger).current?.focus());
  }

  function changeOrigin(place: StopPlace | null) {
    clearResult();
    setGps(null);
    setFrom(place);
  }

  function locate() {
    if (!navigator.geolocation) {
      setError(t("gps_unavailable"));
      return;
    }
    setLocating(true);
    setError(null);
    const signal = beginRequest();
    requestLocation(({ coords }) => {
      changeOrigin(null);
      setGps({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy });
      setLocating(false);
    }, (err) => {
      setLocating(false);
      setError(t(err.code === 1 ? "gps_denied" : err.code === 3 ? "gps_timeout" : "gps_unavailable"));
    }, signal);
  }

  const sortedPlans = useMemo(
    () => (plans ? sortPlans(plans, sortMode) : null),
    [plans, sortMode],
  );

  const selectedPlan = useMemo(() => {
    if (!sortedPlans?.length) return null;
    return (
      sortedPlans.find((p) => p.id === selectedPlanId) ?? sortedPlans[0] ?? null
    );
  }, [sortedPlans, selectedPlanId]);
  const visiblePlans = sortedPlans;

  useEffect(() => {
    if (offline || !detailOpen) return;
    const ride = selectedPlan?.legs.find((leg) => leg.type === "ride");
    if (!ride) return;
    const controller = new AbortController();
    const stopId = buildPlaceIds(ride.from_stop.stop_name_en, ride.from_stop.latitude, ride.from_stop.longitude).short_id;
    void fetch(`/api/eta?stopId=${encodeURIComponent(stopId)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (response.status === 503) return null;
        if (!response.ok) throw new Error(`Live timing failed (${response.status})`);
        const data = await response.json() as { source: string; etas: LiveArrival[] };
        const matches = data.etas.filter((item) => item.bus_line === ride.bus_line ||
          item.route_slug === ride.slug);
        return matches[0] ?? null;
      })
      .then((arrival) => {
        if (!controller.signal.aborted && selectedPlan) {
          setLiveResult({ planId: selectedPlan.id, arrival });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) console.error("Live timing lookup failed", error);
      });
    return () => controller.abort();
  }, [selectedPlan, offline, detailOpen]);
  const liveArrival = liveResult && selectedPlan && liveResult.planId === selectedPlan.id
    ? liveResult.arrival : null;

  // Restore from URL deep link
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const fromId = searchParams.get("from");
      const toId = searchParams.get("to");
      const xfer = Number(searchParams.get("xfer") ?? 2);
      const walk = Number(searchParams.get("walk") ?? 130);
      const sort = searchParams.get("sort");
      const plan = searchParams.get("plan");
      if (sort === "fewer_walks" || sort === "fewer_hops" || sort === "balanced") {
        setSortMode(sort);
      }
      if ([0, 1, 2, 3].includes(xfer)) setMaxTransfers(xfer as Xfer);
      setWalkMeters(clampWalkTransferMeters(walk));
      if (plan) setSelectedPlanId(plan);

      try {
        const [start, end] = await Promise.all([
          fromId ? resolveStop(fromId, offline) : null,
          toId ? resolveStop(toId, offline) : null,
        ]);
        if (cancelled) return;
        setFrom(start);
        setTo(end);
        if ((fromId && !start) || (toId && !end)) setError(t("stop_unavailable"));
      } catch (err) {
        if (!cancelled) {
          console.error("Trip stop lookup failed", err);
          setError(t("search_failed"));
        }
      } finally {
        if (!cancelled) {
          setRecent(loadRecentTrips());
          setBooting(false);
        }
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (booting) return;
    if (startWithGps.current) {
      startWithGps.current = false;
      locate();
      return;
    }
    const fromId = searchParams.get("from");
    const toId = searchParams.get("to");
    if (from && to && fromId && toId) {
      const matches =
        (from.id === fromId || from.short_id === fromId) &&
        (to.id === toId || to.short_id === toId);
      if (matches) void runPlan(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booting, from?.id, to?.id]);

  function buildShareUrl(
    nextFrom: StopPlace,
    nextTo: StopPlace,
    xfer: number,
    sort: SortMode,
    walk: number,
    planId?: string | null,
  ) {
    const params = new URLSearchParams();
    params.set("from", shareId(nextFrom));
    params.set("to", shareId(nextTo));
    params.set("xfer", String(xfer));
    params.set("sort", sort);
    params.set("walk", String(walk));
    if (planId) params.set("plan", planId);
    return `/plan?${params.toString()}`;
  }

  function syncUrl(
    nextFrom: StopPlace,
    nextTo: StopPlace,
    xfer: number,
    sort: SortMode,
    walk: number,
    planId?: string | null,
  ) {
    const path = buildShareUrl(nextFrom, nextTo, xfer, sort, walk, planId);
    window.history.replaceState(null, "", path);
  }

  async function runPlan(updateHistory = true, sort = sortMode) {
    if ((!from && !gps) || !to) return;
    const signal = beginRequest();
    setLoading(true);
    setError(null);
    setPlans(null);
    try {
      const walk = clampWalkTransferMeters(walkMeters);
      let nextPlans: TripPlan[];
      if (offline) {
        const origin = gps ?? from?.id;
        if (!origin) throw new Error(t("search_failed"));
        const result = planTrips(offline, origin, to.id, {
          maxTransfers, walkTransferMeters: walk, sort, limit: 12,
        });
        if (!result) throw new Error(t("search_failed"));
        nextPlans = result.plans;
      } else {
        const params = new URLSearchParams({
          to: to.id, maxTransfers: String(maxTransfers), walk: String(walk), sort, limit: "12",
        });
        if (from) params.set("from", from.id);
        const res = await fetch(`/api/plan?${params}`, gps ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ latitude: gps.latitude, longitude: gps.longitude }),
          cache: "no-store", signal,
        } : { signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Planning failed");
        if (!Array.isArray(data.plans)) throw new Error(t("search_failed"));
        nextPlans = data.plans;
      }
      if (signal.aborted || window.location.pathname !== "/plan") return;
      setPlans(nextPlans);
      window.setTimeout(() => resultsHeading.current?.focus(), 0);
      const requested = !updateHistory && sort === sortMode ? selectedPlanId : null;
      const match = requested ? nextPlans.find((p) => p.id === requested) : undefined;
      if (requested && !match) setError(t("trip_unavailable"));
      const preferred = match?.id ?? null;
      setSelectedPlanId(preferred);
      setDetailOpen(Boolean(match));
      if (from) {
        syncUrl(from, to, maxTransfers, sort, walk, preferred);
        if (updateHistory) {
          try {
            setRecent(saveRecentTrip(from, to));
          } catch (err) {
            if (!(err instanceof DOMException)) throw err;
            setError(t("storage_error"));
          }
        }
      }
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "Planning failed");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }

  function swap() {
    clearResult();
    setFrom(to);
    setTo(from);
  }

  async function shareTrip() {
    if (!from || !to) return;
    const walk = clampWalkTransferMeters(walkMeters);
    const path = buildShareUrl(
      from,
      to,
      maxTransfers,
      sortMode,
      walk,
      selectedPlan?.id,
    );
    const url = `${window.location.origin}${path}`;
    syncUrl(from, to, maxTransfers, sortMode, walk, selectedPlan?.id);
    const text = `YBS trip: ${from.name_en} → ${to.name_en}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "YBS Finder trip", text, url });
        setShareNote("Shared");
      } else {
        await navigator.clipboard.writeText(url);
        setShareNote("Link copied");
      }
    } catch {
      try {
        await navigator.clipboard.writeText(url);
        setShareNote("Link copied");
      } catch {
        setShareNote(url);
      }
    }
    window.setTimeout(() => setShareNote(null), 2500);
  }

  function selectTrip(plan: TripPlan) {
    setError(null);
    setSelectedPlanId(plan.id);
    setDetailOpen(true);
    window.setTimeout(() => {
      detailHeading.current?.focus();
    }, 0);
    if (from && to) syncUrl(from, to, maxTransfers, sortMode, walkMeters, plan.id);
  }

  const plan = detailOpen ? selectedPlan : null;
  const firstRide = plan?.legs.find((leg) => leg.type === "ride");
  const arrive = plan?.estimated_arrive_at
    ? formatClock(new Date(plan.estimated_arrive_at))
    : null;

  return (
    <div className={`grid min-w-0 items-start gap-4 ${sortedPlans?.length ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "mx-auto max-w-2xl"}`}>
      <div className="surface min-w-0 p-4 sm:p-5">
        <h1 className="font-[family-name:var(--font-syne)] text-xl font-bold text-ink">{t("trip_planner")}</h1>
        <details
          className="mt-3 rounded-2xl border border-amber-200/80 bg-amber-50 px-3 py-2.5"
        >
          <summary className="text-xs font-bold uppercase tracking-wide text-amber-900/80">
            {t("plan_eta_title")}
          </summary>
          <p className="mt-1 text-sm text-amber-950/90">{t("plan_eta_body")}</p>
        </details>

        <fieldset className="mt-5 space-y-4" disabled={loading || booting || locating}>
          {!gps && <div><StopPicker
            label={t("origin")}
            placeholder={t("search_stops_ph")}
            value={from}
            onChange={changeOrigin}
          />{!offline && <button ref={fromMapTrigger} type="button" className="mt-2 min-h-10 text-sm font-bold text-brand"
            onClick={() => setMapPicker("from")}>{t("pick_from_map")}</button>}</div>}
          {!gps && <div className="flex justify-center">
            <button type="button" onClick={swap}
              className="min-h-10 rounded-full border border-line bg-white px-4 text-sm font-semibold text-brand">
              {t("swap")} ↕
            </button>
          </div>}
          <StopPicker
            label={t("destination")}
            placeholder={t("destination_stop")}
            value={to}
            onChange={(place) => {
              clearResult();
              setTo(place);
            }}
          />
          {!offline && <button ref={toMapTrigger} type="button" className="min-h-10 text-left text-sm font-bold text-brand"
            onClick={() => setMapPicker("to")}>{t("pick_to_map")}</button>}
          {mapPicker && <div className="rounded-2xl border border-line p-2"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeMapPicker();
              }
            }}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <strong className="text-sm">{t(mapPicker === "from" ? "map_pick_from" : "map_pick_to")}</strong>
              <button type="button" className="btn-secondary" onClick={closeMapPicker}>{t("close")}</button>
            </div>
            <TripMap className="h-96 w-full" showLocation initialShowAllStops initialSelectionRole={mapPicker}
              from={from} to={to} onSelectStop={(stop, role) => {
                if (role === "from") changeOrigin(stop);
                else { clearResult(); setTo(stop); }
                requestAnimationFrame(closeMapPicker);
              }} />
          </div>}
          <div className="rounded-2xl bg-brand/5 p-3">
            {gps && (
              <p className="mb-2 text-sm font-semibold text-brand">
                {t("gps_origin", { accuracy: formatDistance(gps.accuracy) })}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={locate}
                className="min-h-11 rounded-xl bg-brand px-4 text-sm font-semibold text-white">
                {locating ? t("nearby_locating") : gps ? t("gps_refresh") : t("gps_use")}
              </button>
              {gps && (
                <button type="button" onClick={() => changeOrigin(null)}
                  className="min-h-11 rounded-xl border border-line bg-white px-4 text-sm font-semibold text-brand">
                  {t("gps_manual")}
                </button>
              )}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-soft">{t(offline ? "offline_gps" : "gps_hint")}</p>
          </div>
        </fieldset>

        <button
          type="button"
          disabled={!canPlan || loading || booting || locating || Boolean(atDestination)}
          onClick={() => void runPlan(true)}
          className="mt-4 min-h-12 w-full rounded-2xl bg-accent text-sm font-bold text-accent-ink transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading || booting ? t("searching") : t("find_trips")}
        </button>
        {from && to && from.id === to.id && <p role="status" className="mt-2 text-sm text-ink-soft">{t("journey_same_stop")}</p>}

        <details className="mt-4 rounded-2xl border border-line px-3 pb-3">
          <summary className="min-h-11 content-center text-sm font-bold text-brand">{t("journey_options")}</summary>
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">
            {t("transfers")} · {maxTransfers ? t("changes", { n: maxTransfers }) : t("direct")}
          </p>
          <div className="grid grid-cols-4 gap-2">
            {([0, 1, 2, 3] as const).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={maxTransfers === n}
                disabled={booting || loading || locating}
                onClick={() => {
                  if (n !== maxTransfers) clearResult();
                  setMaxTransfers(n);
                }}
                className={`min-h-11 rounded-2xl text-sm font-semibold transition ${
                  maxTransfers === n
                    ? "bg-brand text-white"
                    : "border border-line bg-bg-elevated text-ink-soft"
                }`}
              >
                {n === 0 ? t("direct") : n}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">
              {t("transfer_walk")}
            </p>
            <span className="text-xs font-semibold text-brand">
              {clampWalkTransferMeters(walkMeters)} m
            </span>
          </div>
          <input
            type="range"
            aria-label={t("transfer_walk")}
            min={60}
            max={300}
            step={10}
            value={walkMeters}
            disabled={booting || loading || locating}
            onChange={(e) => {
              setWalkMeters(Number(e.target.value));
              clearResult();
            }}
            className="w-full accent-[var(--brand)]"
          />
        </div>

        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">
            {t("prefer")}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(["balanced", "fewer_walks", "fewer_hops"] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={sortMode === id}
                disabled={booting || loading || locating}
                onClick={() => {
                  setSortMode(id);
                  if (plans && id !== sortMode) void runPlan(false, id);
                }}
                className={`min-h-11 rounded-2xl text-sm font-semibold transition ${
                  sortMode === id
                    ? "bg-brand text-white"
                    : "border border-line bg-bg-elevated text-ink-soft"
                }`}
              >
                {t(id)}
              </button>
            ))}
          </div>
        </div>
        </details>

        <div className="mt-5 flex flex-wrap gap-2">
          {!gps && <button
            type="button"
            disabled={!canPlan || locating || loading || booting}
            onClick={() => void shareTrip()}
            className="min-h-12 rounded-2xl border border-line bg-white px-4 text-sm font-semibold text-ink-soft disabled:opacity-50"
          >
            {t("share_trip")}
          </button>}
          {from && to && !gps && selectedPlan && (
            <>
              <button ref={qrTrigger} type="button" className="btn-secondary" disabled={locating}
                aria-label={t("qr_trip")}
                onClick={() => {
                  const path = buildShareUrl(from, to, maxTransfers, sortMode, walkMeters, selectedPlan.id);
                  setQrUrl(new URL(path, window.location.origin).href);
                  qrDialog.current?.showModal();
                }}>QR</button>
              <dialog className="surface trip-qr" ref={qrDialog} aria-label={t("qr_trip")}
                onClose={() => qrTrigger.current?.focus()}>
                <h2 className="text-lg font-bold">{t("qr_trip")}</h2>
                <p className="my-3 text-sm">{from.name_en} → {to.name_en}</p>
                {qrUrl && <QRCodeSVG value={qrUrl} marginSize={4} size={300} title={t("qr_trip")} />}
                <button className="btn-primary mt-3 w-full" onClick={() => {
                  qrDialog.current?.close();
                  qrTrigger.current?.focus();
                }}>{t("close")}</button>
              </dialog>
            </>
          )}
        </div>
        {atDestination && <p role="status" className="mt-3 text-sm text-brand">{t("gps_arrived")}</p>}
        {shareNote ? (
          <p className="mt-2 break-all text-xs text-brand">{shareNote}</p>
        ) : null}
        {error ? <p role="alert" className="mt-3 text-sm text-red-700">{error}</p> : null}
      </div>

      {recent.length && !sortedPlans ? (
        <div className="surface-quiet order-last min-w-0 p-4 lg:col-span-full">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">
            {t("recent_trips")}
          </p>
          <ul className="mt-2 space-y-2">
            {recent.map((item) => (
              <li key={`${item.from.id}-${item.to.id}-${item.savedAt}`}>
                <button
                  type="button"
                  className="w-full rounded-2xl px-2 py-2 text-left text-sm hover:bg-brand/8"
                  disabled={loading || booting || locating}
                  onClick={() => {
                    changeOrigin(item.from);
                    setTo(item.to);
                  }}
                >
                  <span className="font-semibold text-ink">
                    {item.from.name_en}
                  </span>
                  <span className="mx-2 text-brand">→</span>
                  <span className="font-semibold text-ink">{item.to.name_en}</span>
                  <span className="mt-0.5 block text-[11px] text-ink-soft">
                    {item.from.road || item.from.name_mm} ·{" "}
                    {item.to.road || item.to.name_mm}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {sortedPlans ? (
        <div className="min-w-0 space-y-3" aria-live="polite">
          <p ref={resultsHeading} tabIndex={-1} className="font-display text-lg font-bold">
            {sortedPlans.length
              ? `${t("journey_results")} · ${sortedPlans.length}`
              : t(gps ? "gps_empty" : "empty_plans")}
          </p>
          {sortedPlans.length > 0 && !detailOpen && (
            <div className="grid gap-2">
              {visiblePlans?.map((plan) => (
                <button key={plan.id} data-plan-id={plan.id} type="button" aria-pressed={detailOpen && selectedPlan?.id === plan.id}
                  onClick={() => selectTrip(plan)}
                  className="snap-start w-full rounded-2xl border border-line bg-bg-elevated p-4 text-left text-sm shadow-[var(--shadow-sm)] aria-pressed:border-brand aria-pressed:bg-brand-soft">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-lg font-bold text-brand">YBS {tripLines(plan)}</span>
                    <span className="font-bold text-ink">{formatDuration(plan.estimated_minutes ?? 1)}</span>
                  </span>
                  <span className="mt-1 block text-xs text-ink-soft">
                    {plan.transfers ? t("changes", { n: plan.transfers }) : t("direct")} · {t("walking")} {formatDistance(plan.total_walk_meters)}
                  </span>
                  <span className="mt-2 block text-xs font-bold text-brand">{t(detailOpen && selectedPlan?.id === plan.id ? "journey_selected" : "journey_choose")} →</span>
                </button>
              ))}
            </div>
          )}

          {!detailOpen && sortedPlans.length > 0 && (
            <p className="rounded-2xl border border-line bg-brand-soft p-3 text-sm text-brand">
              {t("journey_pick")}
            </p>
          )}
          {detailOpen && plan && (
              <article
                key={plan.id}
                className="surface p-4"
              >
                <div>
                  <button type="button" aria-label={t("journey_back")} onClick={() => {
                    setDetailOpen(false);
                    if (from && to) window.history.replaceState(null, "", buildShareUrl(
                      from, to, maxTransfers, sortMode, walkMeters,
                    ));
                    window.setTimeout(() => resultsHeading.current?.focus(), 0);
                  }}
                    className="mb-3 min-h-11 text-sm font-bold text-brand">
                    ← {t("journey_back")}
                  </button>
                  <h2 ref={detailHeading} tabIndex={-1} className="mb-3 text-lg font-bold">{t("journey_details")}</h2>
                  {!offline && (
                    <div className="mb-4">
                      <TripMap plan={plan} className="h-72 w-full sm:h-96" showLocation />
                      <p className="mt-2 px-1 text-xs text-ink-soft">{t("map_key")}</p>
                    </div>
                  )}
                  {liveArrival && firstRide && (
                    <p role="status" className="mb-3 rounded-xl bg-brand-soft p-3 text-sm font-bold text-brand">
                      {t("live_departure", {
                        line: firstRide.bus_line,
                        minutes: liveArrival.wait_minutes ??
                          Math.max(1, Math.ceil((new Date(liveArrival.arrival_at ?? 0).getTime() - Date.now()) / 60_000)),
                      })}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-brand px-2.5 py-1 text-xs font-bold text-white">
                      {plan.transfers === 0
                        ? t("direct")
                        : t("changes", { n: plan.transfers })}
                    </span>
                    <span className="rounded-full bg-accent/30 px-2.5 py-1 text-xs font-bold text-accent-ink">
                      {formatDuration(plan.estimated_minutes ?? 1)}
                    </span>
                    {arrive ? (
                      <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-ink">
                        ETA ~{arrive}
                      </span>
                    ) : null}
                    <span className="text-sm font-semibold text-ink">
                      {tripLines(plan)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    {t("stop_total", { n: plan.total_ride_stops })}
                    {plan.total_walk_meters
                      ? ` · ${t("walking")} ${formatDistance(plan.total_walk_meters)}`
                      : ""}
                    {typeof plan.ride_minutes === "number"
                      ? ` · ride ~${plan.ride_minutes}m`
                      : ""}
                    {plan.walk_minutes
                      ? ` · walk ~${plan.walk_minutes}m`
                      : ""}
                    {" · "}
                    {t(plan.eta_source === "schedule" ? "schedule_eta_badge" : "plan_eta_badge")}
                    {plan.wait_minutes ? ` · ${t("schedule_wait", { minutes: plan.wait_minutes })}` : ""}
                  </p>
                </div>

                <ol className="mt-3 space-y-2">
                  {plan.legs.map((leg, idx) =>
                    leg.type === "ride" ? (
                      <li
                        key={`${plan.id}-ride-${idx}`}
                        className="rounded-2xl bg-brand/8 px-3 py-2.5 text-sm"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/routes/${leg.slug}`}
                            className="font-bold text-brand"
                          >
                            {t("line")} {leg.bus_line}
                          </Link>
                          <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-brand">
                            {leg.direction_label}
                          </span>
                          <span className="text-xs text-ink-soft">
                            {t("stop_total", { n: leg.stop_count })} · #{leg.from_index}→#
                            {leg.to_index}
                          </span>
                        </div>
                        <p className="mt-1 text-ink">
                          {leg.from_stop.stop_name_en}
                          <span className="mx-1.5 text-brand">→</span>
                          {leg.to_stop.stop_name_en}
                        </p>
                        <p className="mm text-xs text-ink-soft">
                          {leg.from_stop.stop_name_mm} → {leg.to_stop.stop_name_mm}
                        </p>
                        <p className="mt-1 text-xs text-ink-soft">
                          {leg.from_stop.road} · {t("board_side", {
                            side: t(`lane_${leg.from_stop.lane ?? "unspecified"}`),
                          })}
                        </p>
                        <details className="mt-3 rounded-xl bg-bg-elevated p-3">
                          <summary className="font-bold text-brand">{t("journey_stops")} · {t("stop_total", { n: leg.stops.length })}</summary>
                          <ol className="mt-3 border-l-2 border-brand/30 pl-4">
                            {leg.stops.map((stop, stopIndex) => (
                              <li key={`${stop.index}-${stopIndex}`} className="relative pb-3 last:pb-0">
                                <span aria-hidden className="absolute -left-[1.4rem] top-1.5 size-2.5 rounded-full bg-brand" />
                                <span className="block font-semibold text-ink">
                                  {locale === "mm" ? stop.stop_name_mm || stop.stop_name_en : stop.stop_name_en}
                                </span>
                                {locale === "mm" && stop.stop_name_mm && <span className="block text-xs text-ink-soft">{stop.stop_name_en}</span>}
                                {(stopIndex === 0 || stopIndex === leg.stops.length - 1) && (
                                  <span className="text-xs font-bold text-brand">
                                    {t(stopIndex === 0 ? "journey_board" : "journey_alight")}
                                  </span>
                                )}
                              </li>
                            ))}
                          </ol>
                        </details>
                      </li>
                    ) : (
                      <li
                        key={`${plan.id}-walk-${idx}`}
                        className="rounded-2xl border border-dashed border-line px-3 py-2 text-sm text-ink-soft"
                      >
                        <p>
                          {leg.reason === "access" ? t("gps_access", {
                            distance: formatDistance(leg.distance_meters),
                            stop: locale === "mm" ? leg.to_stop.stop_name_mm || leg.to_stop.stop_name_en : leg.to_stop.stop_name_en,
                          }) : t(leg.reason === "destination"
                            ? "walk_exit"
                            : leg.reason === "cross_to_lane" ? "walk_board" : "walk_transfer",
                          { distance: formatDistance(leg.distance_meters) })}
                        </p>
                        <p className="mt-1 text-xs text-amber-900">{t("crossing_hint")}</p>
                        <p className="mt-1 text-[11px] font-semibold text-brand">
                          {t(leg.routing === "foot" ? "walk_route" : "walk_straight")}
                          {leg.duration_seconds
                            ? ` · ~${Math.max(1, Math.round(leg.duration_seconds / 60))} min`
                            : ""}
                        </p>
                        {leg.instructions?.[0] && (
                          <p className="mt-1 text-xs text-ink">{t("walk_first_step", { step: leg.instructions[0] })}</p>
                        )}
                        <span className="mm block text-xs">
                          {leg.from_stop.stop_name_mm} → {leg.to_stop.stop_name_mm}
                        </span>
                        {!offline && (() => {
                          const urls = mapsWalkUrls(leg.reason === "access" ? null : leg.from_stop, leg.to_stop);
                          return (
                            <span className="mt-2 flex flex-wrap gap-2">
                              <a
                                href={urls.google}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-full bg-brand/10 px-3 py-1 text-xs font-semibold text-brand"
                              >
                                Google Maps walk
                              </a>
                              <a
                                href={urls.apple}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-full bg-brand/10 px-3 py-1 text-xs font-semibold text-brand"
                              >
                                Apple Maps walk
                              </a>
                            </span>
                          );
                        })()}
                      </li>
                    ),
                  )}
                </ol>
              </article>
          )}
        </div>
      ) : null}
    </div>
  );
}
