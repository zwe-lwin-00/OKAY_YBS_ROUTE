import type { TransitRoute } from "./transit-engine";

const CACHE = "ybs-offline-v1";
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
  const cached = await caches.match(DATA, { cacheName: CACHE });
  return cached ? validatePack(await cached.json()) : null;
}

export async function offlineAssetKeys() {
  const cache = await caches.open(CACHE);
  return (await cache.keys()).map((request) => request.url);
}

async function pruneAssets(cache: Cache, keep: Set<string>) {
  const keepRequests = new Set([...keep].map((url) => new Request(url, { cache: "no-store" }).url));
  const requests = await cache.keys();
  const stale = requests.filter((request) => {
    const url = new URL(request.url);
    return url.pathname.startsWith("/_next/static/") && !keepRequests.has(request.url);
  });
  await Promise.all(stale.map((request) => cache.delete(request)));
  return stale.length;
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
  const cache = await caches.open(CACHE);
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
  await cache.put(DATA, response);
  const assetsToKeep = new Set([...assets, ...fonts].map((url) => new URL(url, location.origin).href));
  await cache.put(MANIFEST, Response.json({ savedAt: pack.savedAt, assets: [...assetsToKeep] }));
  const removedAssets = await pruneAssets(cache, assetsToKeep);
  return { ...pack, removedAssets };
}
