const CACHE_NAME = "swole-goal-v8";
const NAV_TIMEOUT_MS = 3000;
const SHELL_ASSETS = [
  "/",
  "/lift",
  "/plans",
  "/progress",
  "/sobriety",
  "/coach",
  "/settings",
  "/manifest.json",
  "/icon.svg",
  "/apple-touch-icon.png",
  "/icon-192.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(SHELL_ASSETS.map((asset) => cache.add(asset)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Immutable Next.js build assets: cache-first for reliable offline Safari cold reloads.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {})
            );
          }
          return response;
        });
      })
    );
    return;
  }

  const isNavigate = request.mode === "navigate";
  const networkPromise = isNavigate ? fetchWithTimeout(request, NAV_TIMEOUT_MS) : fetch(request);

  event.respondWith(
    networkPromise
      .then((response) => {
        const isRsc = request.headers.has("RSC") || url.searchParams.has("_rsc");
        if (response.ok && !isRsc) {
          const clone = response.clone();
          event.waitUntil(
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {})
          );
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (isNavigate) {
          return (await caches.match("/")) || Response.error();
        }
        return Response.error();
      })
  );
});
