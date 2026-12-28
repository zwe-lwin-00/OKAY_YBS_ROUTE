import type { RecentTrip, StopPlace } from "./types";

const STORAGE_KEY = "ybs-finder-recent-trips-v1";
const MAX_ITEMS = 8;

export function isStoredStop(stop: Partial<StopPlace> | null | undefined): stop is StopPlace {
  return typeof stop?.id === "string" && Boolean(stop.id) &&
    (stop.short_id === undefined || typeof stop.short_id === "string") &&
    typeof stop.name_en === "string" && typeof stop.name_mm === "string" &&
    typeof stop.road === "string" && Number.isFinite(stop.latitude) &&
    Number.isFinite(stop.longitude) && Number.isInteger(stop.route_count);
}

export function loadRecentTrips(): RecentTrip[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new SyntaxError("Invalid trip list");
    const trips = parsed.filter((t) => isStoredStop(t?.from) && isStoredStop(t.to) && Number.isFinite(t.savedAt));
    if (trips.length !== parsed.length) console.warn("Ignoring invalid recent trips");
    return trips.slice(0, MAX_ITEMS);
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof DOMException)) throw error;
    console.warn("Could not load recent trips", error);
    return [];
  }
}

export function saveRecentTrip(from: StopPlace, to: StopPlace): RecentTrip[] {
  if (typeof window === "undefined") return [];
  const next: RecentTrip = { from, to, savedAt: Date.now() };
  const existing = loadRecentTrips().filter(
    (t) => !(t.from.id === from.id && t.to.id === to.id),
  );
  const list = [next, ...existing].slice(0, MAX_ITEMS);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  return list;
}
