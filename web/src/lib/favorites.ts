"use client";

import { useMemo } from "react";
import type { RouteSummary, StopPlace } from "./types";
import { useDeviceValue } from "./use-device-value";
import { isStoredStop } from "./recent-trips";

function useFavorites<T extends RouteSummary | StopPlace>(key: string, identify: (item: T) => string) {
  const [raw, save, failed] = useDeviceValue(key, false);
  const items = useMemo<T[]>(() => {
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((item: T) => item && typeof identify(item) === "string" &&
          ("slug" in item ? typeof item.bus_line === "string" && typeof item.line_name === "string" &&
            typeof item.agency === "string" && Number.isInteger(item.total_stops) &&
            !("id" in item) : isStoredStop(item)));
        if (valid.length !== parsed.length) console.warn("Ignoring invalid favorites", key);
        return valid;
      }
      console.warn("Invalid favorites list", key);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      console.warn("Invalid stored favorites", key, error);
    }
    return [];
  }, [raw, key, identify]);

  function toggle(item: T) {
    const rest = items.filter((saved) => identify(saved) !== identify(item));
    save(JSON.stringify(rest.length === items.length ? [item, ...rest].slice(0, 40) : rest));
  }

  return { items, toggle, failed };
}

const routeKey = (route: RouteSummary) => route.slug;
const stopKey = (stop: StopPlace) => stop.id;

export function useFavoriteRoutes() {
  return useFavorites("ybs-finder-fav-routes-v1", routeKey);
}

export function useFavoriteStops() {
  return useFavorites("ybs-finder-fav-stops-v1", stopKey);
}
