"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

export function useDeviceValue(key: string, temporaryFallback = true) {
  const [temporary, setTemporary] = useState<string | null>(null);
  const saved = useSyncExternalStore(subscribe, () => {
    try {
      return localStorage.getItem(key) ?? "";
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      return "";
    }
  }, () => "");

  const save = useCallback((value: string) => {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      setTemporary(null);
      window.dispatchEvent(new Event("storage"));
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      setTemporary(value);
    }
  }, [key]);
  return [temporaryFallback ? temporary ?? saved : saved, save, temporary !== null] as const;
}
