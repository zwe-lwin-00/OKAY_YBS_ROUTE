"use client";

import { createContext, useContext } from "react";
import { getPlaceById, type TransitIndex } from "@/lib/transit-engine";
import type { StopPlace } from "@/lib/types";

export const OfflineContext = createContext<TransitIndex | null>(null);
export function useOfflineIndex() {
  return useContext(OfflineContext);
}

export async function resolveStop(id: string, offline: TransitIndex | null): Promise<StopPlace | null> {
  if (offline) return getPlaceById(offline, id);
  const response = await fetch(`/api/stops/by-id?id=${encodeURIComponent(id)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Stop lookup failed (${response.status})`);
  const { stop }: { stop: StopPlace } = await response.json();
  if (!stop?.id) throw new Error("Invalid stop response");
  return stop;
}
