import type { TransitRoute } from "./transit-engine";

const CACHE = "ybs-offline-v1";
const POINTER_CACHE = "ybs-offline-pointer";
const POINTER = "/offline-active-cache";
const DATA = "/api/offline";
const MANIFEST = "/offline-assets.json";

export type OfflinePack = { version: 1; savedAt: number; routeCount: number; routes: TransitRoute[] };
export type OfflineDownload = OfflinePack & { removedAssets?: number };

export function validatePack(pack: OfflinePack) {
  if (pack?.version !== 1 || !Number.isFinite(pack.savedAt) ||
      !Array.isArray(pack.routes) || !pack.routes.length || pack.routes.length !== pack.routeCount ||
      pack.routes.some((route) => {
        if (!route) return true;
        const { summary, data } = route;
        const meta = data?.direction_meta;
        return typeof summary?.slug !== "string" || !summary.slug ||
        typeof summary.bus_line !== "string" || typeof summary.line_name !== "string" ||
        typeof summary.agency !== "string" || typeof summary.route_name !== "string" ||
        typeof summary.route_type !== "string" || typeof summary.qr_payment !== "string" ||
        typeof summary.qrSupported !== "boolean" ||
        !Array.isArray(data?.stops) || !data.stops.length || data.stops.length !== summary.total_stops ||
        (meta !== undefined && meta?.pattern !== "one_way" &&
          (meta?.pattern !== "out_and_back" || !Number.isInteger(meta.apex_index) ||
           !meta.apex_index || meta.apex_index <= 1 || meta.apex_index >= data.stops.length)) ||
        data.stops.some((stop, i) =>
          stop?.index !== String(i + 1) || typeof stop.stop_name_en !== "string" ||
          typeof stop.stop_name_mm !== "string" || typeof stop.road !== "string" ||
          !Number.isFinite(stop.latitude) || !Number.isFinite(stop.longitude) ||
          Math.abs(stop.latitude) > 90 || Math.abs(stop.longitude) > 180 ||
          (stop.latitude === 0 && stop.longitude === 0));
      }) ||
      new Set(pack.routes.map(({ summary }) => summary.slug)).size !== pack.routeCount) {
    throw new Error("Invalid offline data");
  }
  return pack;
}

export async function readPack() {
  const pointer = await caches.match(POINTER, { cacheName: POINTER_CACHE });
  const activeName = pointer ? await pointer.text() : CACHE;
  const cached = await caches.match(DATA, { cacheName: activeName });
  return cached ? validatePack(await cached.json()) : null;
}

export async function offlineAssetKeys() {
  const pointer = await caches.match(POINTER, { cacheName: POINTER_CACHE });
  const cache = await caches.open(pointer ? await pointer.text() : CACHE);
  return (await cache.keys()).map((request) => request.url);
}

export async function downloadPack() {
  if (!("serviceWorker" in navigator) || !("caches" in window)) throw new Error("Offline storage unavailable");
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  if (!registration.active) throw new Error("Offline worker unavailable");
  const shell = await fetch("/offline", { cache: "no-store" });
  if (!shell.ok || !shell.headers.get("content-type")?.includes("text/html")) throw new Error("Missing offline shell");
  const html = new DOMParser().parseFromString(await shell.clone().text(), "text/html");
  const assets = new Set<string>();
  for (const el of html.querySelectorAll("script[src], link[href]")) {
    const url = new URL(el.getAttribute("src") ?? el.getAttribute("href")!, location.origin);
    if (url.origin === location.origin && (url.pathname.startsWith("/_next/static/") ||
        url.pathname === "/favicon.ico")) assets.add(url.href);
  }
  if (![...assets].some((url) => url.includes(".js"))) throw new Error("Missing offline scripts");
  const response = await fetch(DATA, { cache: "no-store" });
  if (!response.ok) throw new Error(`Offline download failed (${response.status})`);
  const pack = validatePack(await response.clone().json());
  const generation = `ybs-offline-gen-${pack.savedAt}`;
  await caches.delete(generation);
  const cache = await caches.open(generation);
  // Install immutable assets first so a failed refresh leaves the previous shell usable.
  await cache.addAll([...assets, "/icon.svg", "/manifest.webmanifest"]);
  // Next preloads only some font subsets. Include the others used by Myanmar and Latin text.
  const fonts = new Set<string>();
  for (const asset of assets) {
    if (!new URL(asset).pathname.endsWith(".css")) continue;
    const sheet = await cache.match(asset);
    if (!sheet) throw new Error("Missing offline stylesheet");
    for (const match of (await sheet.text()).matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)) {
      const font = new URL(match[1], asset);
      if (font.origin === location.origin && font.pathname.startsWith("/_next/static/") &&
          !assets.has(font.href)) fonts.add(font.href);
    }
  }
  await cache.addAll([...fonts]);
  await cache.put("/offline", shell);
  const assetsToKeep = new Set([...assets, ...fonts].map((url) => new URL(url, location.origin).href));
  await cache.put(MANIFEST, Response.json({ savedAt: pack.savedAt, assets: [...assetsToKeep] }));
  await cache.put(DATA, response);

  const pointerCache = await caches.open(POINTER_CACHE);
  await pointerCache.put(POINTER, new Response(generation, {
    headers: { "Cache-Control": "no-store" },
  }));
  const oldCaches = (await caches.keys())
    .filter((name) => (name === CACHE || name.startsWith("ybs-offline-gen-")) && name !== generation);
  let removedAssets = 0;
  for (const name of oldCaches) {
    if (await caches.delete(name)) removedAssets++;
  }
  return { ...pack, removedAssets };
}
