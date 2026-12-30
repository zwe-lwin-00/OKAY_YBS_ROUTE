"use client";

import { useEffect, useMemo } from "react";
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import type { collectTripPath } from "@/lib/trip-estimate";
import type { MapStop, StopPlace } from "@/lib/types";
import { useState } from "react";
import { useLocale } from "@/lib/i18n";

const COLORS = ["#0b6b52", "#c47a00", "#1d4f91", "#8a2f5b"];

const transferIcon = L.divIcon({
  className: "",
  html: `<span style="display:block;width:16px;height:16px;border-radius:999px;background:#f0a202;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35)"></span>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

const startIcon = L.divIcon({
  className: "",
  html: `<span style="display:grid;place-items:center;width:18px;height:18px;border-radius:999px;background:#0b6b52;color:#fff;font:700 10px/1 sans-serif;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35)">A</span>`,
  iconSize: [44, 44],
  iconAnchor: [22, 22],
});

const endIcon = L.divIcon({
  className: "",
  html: `<span style="display:grid;place-items:center;width:18px;height:18px;border-radius:999px;background:#10241a;color:#fff;font:700 10px/1 sans-serif;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35)">B</span>`,
  iconSize: [44, 44],
  iconAnchor: [22, 22],
});

type Props = ReturnType<typeof collectTripPath>;
type MapProps = Props & {
  currentLocation?: [number, number];
  allStops: MapStop[];
  from?: StopPlace | null;
  to?: StopPlace | null;
  onSelectStop?: (stop: StopPlace, role: "from" | "to") => void;
  initialShowAllStops: boolean;
  initialSelectionRole: "from" | "to";
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;",
  })[char] ?? char);
}

function stopIcon(name: string, index: string, showLabel: boolean) {
  return L.divIcon({
    className: showLabel ? "trip-stop-label" : "trip-stop-point",
    html: `<span class="trip-stop-dot">${escapeHtml(index)}</span>${showLabel
      ? `<span class="trip-stop-name">${escapeHtml(name)}</span>` : ""}`,
    iconSize: showLabel ? [120, 28] : [28, 28],
    iconAnchor: [14, 14],
  });
}

function groupIcon(count: number) {
  return L.divIcon({
    className: "trip-stop-cluster",
    html: `<span>${count}</span>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

function TrackZoom({ onChange }: { onChange: (zoom: number) => void }) {
  useMapEvents({
    zoomend(event) {
      onChange(event.target.getZoom());
    },
  });
  return null;
}

const locationIcon = L.divIcon({
  className: "",
  html: '<span class="trip-user-location"></span>',
  iconSize: [44, 44],
  iconAnchor: [22, 22],
});

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length < 2) return;
    const frame = requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
      map.fitBounds(L.latLngBounds(points), { padding: [130, 90], animate: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [map, points]);
  return null;
}

export function TripMapInner({ ridePaths, transfers, walks, start, end, currentLocation, allStops, onSelectStop, initialShowAllStops, initialSelectionRole }: MapProps) {
  const { t } = useLocale();
  const [showAllStops, setShowAllStops] = useState(initialShowAllStops);
  const [selectionRole, setSelectionRole] = useState<"from" | "to">(initialSelectionRole);
  const [zoom, setZoom] = useState(12);
  const [stopQuery, setStopQuery] = useState("");
  const visibleMapStops = useMemo(() => {
    const query = stopQuery.trim().toLowerCase();
    if (!query) return allStops;
    return allStops.filter((stop) =>
      `${stop.name_en} ${stop.name_mm} ${stop.road}`.toLowerCase().includes(query),
    );
  }, [allStops, stopQuery]);
  const stopGroups = useMemo(() => {
    const grouped = new Map<string, { latitude: number; longitude: number; stops: MapStop[] }>();
    const precision = zoom >= 16 ? 4 : zoom >= 14 ? 3 : zoom >= 12 ? 2 : 0;
    for (const stop of visibleMapStops) {
      const key = `${stop.latitude.toFixed(precision)},${stop.longitude.toFixed(precision)}`;
      const group = grouped.get(key);
      if (group) group.stops.push(stop);
      else grouped.set(key, { latitude: stop.latitude, longitude: stop.longitude, stops: [stop] });
    }
    return [...grouped.values()];
  }, [visibleMapStops, zoom]);
  const allPoints = useMemo(() => {
    const pts: [number, number][] = [];
    for (const ride of ridePaths) {
      for (const p of ride.points) pts.push([p.latitude, p.longitude]);
    }
    for (const w of walks) for (const point of w.points)
      pts.push([point.latitude, point.longitude]);
    if (currentLocation) pts.push(currentLocation);
    if (showAllStops) for (const stop of visibleMapStops)
      pts.push([stop.latitude, stop.longitude]);
    return pts;
  }, [ridePaths, walks, currentLocation, visibleMapStops, showAllStops]);

  const center = allPoints[Math.floor(allPoints.length / 2)] ?? [16.8, 96.15];

  return (
    <MapContainer
      center={center}
      zoom={12}
      zoomAnimation={false}
      touchZoom
      doubleClickZoom
      scrollWheelZoom={false}
      className="h-full w-full"
      style={{ minHeight: 260 }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={allPoints} />
      <TrackZoom onChange={setZoom} />
      <div className="map-toolbox" role="group" aria-label="Trip map tools">
        <button type="button" aria-pressed={showAllStops}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setShowAllStops(!showAllStops);
          }}>
          {t(showAllStops ? "map_selected_stops" : "map_all_stops")}
        </button>
        {showAllStops && <input type="search" value={stopQuery}
          aria-label={t("map_search_stops")} placeholder={t("map_search_stops")}
          onChange={(event) => setStopQuery(event.target.value)} />}
        {onSelectStop && <>
          <span>{t("map_choose")}</span>
          <button type="button" aria-pressed={selectionRole === "from"}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setSelectionRole("from");
            }}>{t("origin")}</button>
          <button type="button" aria-pressed={selectionRole === "to"}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setSelectionRole("to");
            }}>{t("destination")}</button>
        </>}
        {showAllStops && stopQuery.trim() && visibleMapStops.length > 0 && (
          <div className="map-stop-results" aria-label={t("map_search_stops")}>
            {visibleMapStops.slice(0, 8).map((stop) => (
              onSelectStop ? <button key={stop.id} type="button"
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelectStop(stop, selectionRole);
                }}>
                <span>{stop.name_en}</span>
                <small>{stop.name_mm}</small>
                <em>{stop.routes.slice(0, 6).map((route) => route.bus_line).join(" · ")}</em>
              </button> : <a key={stop.id} className="map-stop-result"
                href={`/stops?id=${encodeURIComponent(stop.short_id ?? stop.id)}`}>
                <span>{stop.name_en}</span>
                <small>{stop.name_mm}</small>
                <em>{stop.routes.slice(0, 6).map((route) => route.bus_line).join(" · ")}</em>
              </a>
            ))}
          </div>
        )}
      </div>

      {ridePaths.map((ride, i) => (
        <Polyline
          key={`ride-${ride.bus_line}-${i}`}
          positions={ride.points.map(
            (p) => [p.latitude, p.longitude] as [number, number],
          )}
          pathOptions={{
            color: COLORS[i % COLORS.length],
            weight: 5,
            opacity: 0.9,
          }}
        >
          <Popup>
            Line {ride.bus_line} ({ride.direction})
          </Popup>
        </Polyline>
      ))}
      {ridePaths.flatMap((ride) => ride.stops.map((stop) => (
        <Marker key={`${ride.bus_line}-${stop.index}`} position={[stop.latitude, stop.longitude]}
          icon={stopIcon(stop.name, stop.index, stop.showLabel)}
          title={`${stop.index}. ${stop.name}`} alt={`${stop.index}. ${stop.name}`}
          interactive={false} keyboard={false} />
      )))}
      {showAllStops && stopGroups.map((group) => (
        <Marker key={`all-${group.latitude}-${group.longitude}`} position={[group.latitude, group.longitude]}
          icon={groupIcon(group.stops.length)}
          title={group.stops.map((stop) => stop.name_en).join(", ")}
          alt={`Bus stops ${group.stops.map((stop) => stop.name_en).join(", ")}`}>
          <Popup>
            <div className="map-stop-cluster-list">
              {group.stops.map((stop) => <div key={stop.id} className="map-stop-choice">
                <strong>{stop.name_en}</strong><br />
                <span>{stop.name_mm}</span>
                <div className="map-stop-routes">
                  {stop.routes.map((route) => <span key={route.slug}> {route.bus_line}</span>)}
                </div>
                {onSelectStop && <button className="map-use-stop" type="button"
                  onClick={() => onSelectStop(stop, selectionRole)}>
                  {t(selectionRole === "from" ? "map_use_from" : "map_use_to")} · {stop.name_en}
                </button>}
              </div>)}
            </div>
          </Popup>
        </Marker>
      ))}

      {walks.map((w, i) => (
        <Polyline
          key={`walk-${i}`}
          positions={w.points.map((point) =>
            [point.latitude, point.longitude] as [number, number])}
          pathOptions={{
            color: "#666",
            weight: w.routing === "foot" ? 4 : 3,
            opacity: 0.85,
            dashArray: "6 8",
          }}
        />
      ))}

      {transfers.map((t, i) => (
        <Marker
          key={`xfer-${i}-${t.latitude}`}
          position={[t.latitude, t.longitude]}
          icon={transferIcon}
          alt={`Transfer at ${t.label}`} interactive={false} keyboard={false} />
      ))}

      {start ? (
        <Marker position={start} icon={startIcon} alt="Trip start" interactive={false} keyboard={false} />
      ) : null}
      {end ? (
        <Marker position={end} icon={endIcon} alt="Trip end" interactive={false} keyboard={false} />
      ) : null}
      {currentLocation ? (
        <Marker position={currentLocation} icon={locationIcon} title="Your current location"
          alt="Your current location" interactive={false} keyboard={false} zIndexOffset={1000} />
      ) : null}
    </MapContainer>
  );
}
