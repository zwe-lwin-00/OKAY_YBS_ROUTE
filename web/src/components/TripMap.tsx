"use client";

import { useEffect, useMemo, useState } from "react";
import type { TripPlan } from "@/lib/types";
import { collectTripPath } from "@/lib/trip-estimate";
import { useLocale } from "@/lib/i18n";

type TripMapProps = {
  plan: TripPlan;
  className?: string;
  showLocation?: boolean;
};

export function TripMap({ plan, className = "", showLocation = false }: TripMapProps) {
  const { t } = useLocale();
  const [MapView, setMapView] = useState<React.ComponentType<
    ReturnType<typeof collectTripPath> & { currentLocation?: [number, number] }
  > | null>(null);
  const [currentLocation, setCurrentLocation] = useState<[number, number]>();
  const [locationReady, setLocationReady] = useState(false);

  const geometry = useMemo(() => collectTripPath(plan.legs), [plan.legs]);

  useEffect(() => {
    if (!showLocation || !navigator.geolocation) return;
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
  }, [showLocation]);

  useEffect(() => {
    let cancelled = false;
    void import("./TripMapInner").then((mod) => {
      if (!cancelled) setMapView(() => mod.TripMapInner);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!geometry.ridePaths.length && !geometry.walks.length) {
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
      <MapView {...geometry} currentLocation={currentLocation} />
      {showLocation && <p className="sr-only" role="status">
        {t(locationReady ? "map_location_on" : "map_location_off")}
      </p>}
    </div>
  );
}
