const EARTH_RADIUS_M = 6371000;
export const BOARDING_RADIUS_METERS = 1200;
export const AT_DESTINATION_METERS = 20;

export function requestLocation(
  success: PositionCallback,
  failure: PositionErrorCallback,
  signal: AbortSignal,
) {
  // getCurrentPosition has no native cancellation when the requesting page is left.
  navigator.geolocation.getCurrentPosition((position) => {
    if (!signal.aborted) success(position);
  }, (error) => {
    if (!signal.aborted) failure(error);
  }, {
    enableHighAccuracy: true, timeout: 12000, maximumAge: 30000,
  });
}

function toRad(deg: number) {
  return (deg * Math.PI) / 180;
}

/** Great-circle distance in meters between two WGS84 points. */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}
