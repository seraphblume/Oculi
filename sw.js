// Network first, cache as offline fallback, so a deployed update is picked up on the next load.
const CACHE = "oculi-goshenite-2";
const ASSETS = [
  "./",
  "./index.html",
  "./css/app.css",
  "./js/vertex.js",
  "./js/config.js",
  "./js/algorithm.js",
  "./js/config-v03.js",
  "./js/engine-v03.js",
  "./js/config-v10.js",
  "./js/engine-v10.js",
  "./js/config-beryl-v11.js",
  "./js/engine-beryl-v11.js",
  "./js/config-heliodor-v10.js",
  "./js/engine-heliodor-v10.js",
  "./js/goshenite-research.js",
  "./js/engines.js",
  "./js/ticket-scan.js",
  "./js/rx-fields.js",
  "./js/ui.js",
  "./js/zl-linalg.js",
  "./js/zl-learning.js",
  "./js/zl-confidence.js",
  "./js/goshenite.js",
  "./js/cases.js",
  "./js/optical-calculators.js",
  "./js/pdf-lite.js",
  "./js/zl-retina.js",
  "./js/zl-perception.js",
  "./js/zl-retina-worker.js",
  "./js/vision-compare.js",
  "./js/genius.js",
  "./js/zl-thickness.js",
  "./js/lens-studio.js",
  "./js/showcase.js",
  "./js/zl-field.js",
  "./js/studio.js",
  "./css/zl-tokens.css",
  "./css/coat.css",
  "./assets/fonts/ibm-plex-sans-latin-400-normal.woff2",
  "./assets/fonts/ibm-plex-sans-latin-500-normal.woff2",
  "./assets/fonts/ibm-plex-mono-latin-500-normal.woff2",
  "./js/workspace.js",
  "./manifest.webmanifest",
  "./assets/clarity-distance.jpg",
  "./assets/clarity-night.jpg",
  "./assets/clarity-night-lights.json",
  "./assets/icon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response.ok && new URL(event.request.url).origin === self.location.origin) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then(hit => hit || caches.match("./index.html")))
  );
});
