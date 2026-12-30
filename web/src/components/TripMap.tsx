"use client";

import { useEffect, useMemo, useState } from "react";
import type { MapStop, StopPlace, TripPlan } from "@/lib/types";
import { collectTripPath } from "@/lib/trip-estimate";
import { useLocale } from "@/lib/i18n";
import { mapStops } from "@/lib/transit-engine";
import { useOfflineIndex } from "./OfflineContext";
import { requestLocation } from "@/lib/geo";

type TripMapProps = {
  plan?: TripPlan;
  className?: string;
  showLocation?: boolean;
  from?: StopPlace | null;
  to?: StopPlace | null;
  onSelectStop?: (stop: StopPlace, role: "from" | "to") => void;
  initialShowAllStops?: boolean;
  initialSelectionRole?: "from" | "to";
};

export function TripMap({ plan, className = "", showLocation = false, from, to, onSelectStop, initialShowAllStops = false, initialSelectionRole = "to" }: TripMapProps) {
  const { t } = useLocale();
  const offline = useOfflineIndex();
  const [MapView, setMapView] = useState<React.ComponentType<
    ReturnType<typeof collectTripPath> & {
      currentLocation?: [number, number];
      allStops: MapStop[];
      from?: StopPlace | null;
      to?: StopPlace | null;
      onSelectStop?: (stop: StopPlace, role: "from" | "to") => void;
      initialShowAllStops: boolean;
      initialSelectionRole: "from" | "to";
    }
  > | null>(null);
  const [currentLocation, setCurrentLocation] = useState<[number, number]>();
  const [locationReady, setLocationReady] = useState(false);
  const [tracking, setTracking] = useState(false);
  const [allStops, setAllStops] = useState<MapStop[]>([]);

  const geometry = useMemo(() => collectTripPath(plan?.legs ?? []), [plan]);

  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    fetch("/api/stops/map", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Stop map failed (${response.status})`);
        const data = await response.json() as { stops: MapStop[] };
        if (!controller.signal.aborted) setAllStops(data.stops);
      })
      .catch((error) => {
        if (!controller.signal.aborted) console.error("Could not load map stops", error);
      });
    return () => controller.abort();
  }, [offline]);
  const availableStops = offline ? mapStops(offline) : allStops;

  useEffect(() => {
    if (!tracking || !showLocation || !navigator.geolocation) return;
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setCurrentLocation([coords.latitude, coords.longitude]);
        setLocationReady(true);
      },
      () => {
        setCurrentLocation(undefined);
        setLocationReady(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [showLocation, tracking]);

  function locateOnce() {
    if (!navigator.geolocation) return;
    const controller = new AbortController();
    requestLocation(({ coords }) => {
      setCurrentLocation([coords.latitude, coords.longitude]);
      setLocationReady(true);
    }, () => {
      setLocationReady(false);
    }, controller.signal);
  }

  useEffect(() => {
    let cancelled = false;
    void import("./TripMapInner").then((mod) => {
      if (!cancelled) setMapView(() => mod.TripMapInner);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!geometry.ridePaths.length && !geometry.walks.length && !allStops.length) {
    return (
      <div
        className={`grid place-items-center rounded-2xl border border-line bg-white/60 text-sm text-ink-soft ${className}`}
      >
        No map geometry for this trip
      </div>
    );
  }

  if (!MapView) {
    return (
      <div
        className={`grid place-items-center rounded-2xl border border-line bg-white/60 text-sm text-ink-soft ${className}`}
      >
        Loading map…
      </div>
    );
  }

  return (
    <div className={`overflow-hidden rounded-2xl border border-line ${className}`}>
      {showLocation && <div className="map-location-actions">
        <button type="button" className="btn-secondary" onClick={locateOnce}>{t("gps_refresh")}</button>
        <button type="button" className="btn-secondary" aria-pressed={tracking}
          onClick={() => setTracking(!tracking)}>
          {t(tracking ? "map_location_stop" : "map_location_track")}
        </button>
      </div>}
      <MapView {...geometry} currentLocation={currentLocation} allStops={availableStops}
        from={from} to={to} onSelectStop={onSelectStop}
        initialShowAllStops={initialShowAllStops} initialSelectionRole={initialSelectionRole} />
      {showLocation && <p className="sr-only" role="status">
        {t(locationReady ? "map_location_on" : "map_location_off")}
      </p>}
    </div>
  );
}
