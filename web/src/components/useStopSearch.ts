"use client";

import { useEffect, useState } from "react";
import type { StopPlace } from "@/lib/types";
import { searchStopMatches } from "@/lib/transit-engine";
import { useOfflineIndex } from "./OfflineContext";

type SearchResult = { query: string; stops: StopPlace[]; routes: Set<string>; failed: boolean };

export function useStopSearch(query: string | null) {
  const offline = useOfflineIndex();
  const [result, setResult] = useState<SearchResult | null>(null);
  const q = query?.trim();
  useEffect(() => {
    if (q === undefined) return;
    const controller = new AbortController();
    const handle = window.setTimeout(async () => {
      try {
        if (offline) {
          const { stops, route_slugs } = searchStopMatches(offline, q);
          setResult({ query: q, stops, routes: new Set(route_slugs), failed: false });
          return;
        }
        const res = await fetch(`/api/stops/search?q=${encodeURIComponent(q)}&limit=12`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Stop search failed (${res.status})`);
        const data = await res.json() as { stops: StopPlace[]; route_slugs: string[] };
        if (!Array.isArray(data.stops) || !Array.isArray(data.route_slugs)) {
          throw new Error("Invalid stop search response");
        }
        if (!controller.signal.aborted) {
          setResult({ query: q, stops: data.stops, routes: new Set(data.route_slugs), failed: false });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Stop search failed", error);
        setResult({ query: q, stops: [], routes: new Set(), failed: true });
      }
    }, 220);
    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [q, offline]);
  return result?.query === q ? result : null;
}
