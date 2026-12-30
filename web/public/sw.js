const CACHE = "ybs-offline-v1";
const POINTER_CACHE = "ybs-offline-pointer";
const POINTER = "/offline-active-cache";
const PUBLIC_PAGE = /^\/(?:offline|plan|nearby|favorites|stops|routes(?:\/[^/]+)?)?\/?$/;

async function activeOfflineCache() {
  const pointer = await caches.match(POINTER, { cacheName: POINTER_CACHE });
  return pointer ? pointer.text() : CACHE;
}

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.delete("ybs-finder-v2"),
    self.clients.claim(),
  ]));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && PUBLIC_PAGE.test(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => {
      const cached = await caches.match("/offline", { cacheName: await activeOfflineCache(), ignoreVary: true });
      if (cached) return cached;
      return new Response(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>YBS Finder</title><h1>YBS Finder</h1><p>Reconnect to download routes for offline use.</p><p lang="my">အင်တာနက်ပြန်ချိတ်ပြီး ကားလိုင်းများကို အရင်ဒေါင်းလုဒ်လုပ်ပါ။</p><a href="/offline">Offline mode</a>',
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
      );
    }));
  } else if (url.pathname.startsWith("/_next/static/") || url.pathname === "/favicon.ico" || url.pathname === "/icon.svg" ||
             url.pathname === "/manifest.webmanifest") {
    event.respondWith(activeOfflineCache().then((name) =>
      caches.match(request, { cacheName: name }).then((hit) => hit || fetch(request))));
  }
});
