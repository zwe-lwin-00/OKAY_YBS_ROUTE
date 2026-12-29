"use client";

import { useEffect, useMemo } from "react";
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import type { collectTripPath } from "@/lib/trip-estimate";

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
type MapProps = Props & { currentLocation?: [number, number] };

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

export function TripMapInner({ ridePaths, transfers, walks, start, end, currentLocation }: MapProps) {
  const allPoints = useMemo(() => {
    const pts: [number, number][] = [];
    for (const ride of ridePaths) {
      for (const p of ride.points) pts.push([p.latitude, p.longitude]);
    }
    for (const w of walks) for (const point of w.points)
      pts.push([point.latitude, point.longitude]);
    if (currentLocation) pts.push(currentLocation);
    return pts;
  }, [ridePaths, walks, currentLocation]);

  const center = allPoints[Math.floor(allPoints.length / 2)] ?? [16.8, 96.15];

  return (
    <MapContainer
      center={center}
      zoom={12}
      zoomAnimation={false}
      scrollWheelZoom={false}
      className="h-full w-full"
      style={{ minHeight: 260 }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={allPoints} />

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
