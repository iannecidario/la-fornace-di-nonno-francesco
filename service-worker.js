const CACHE_NAME = "fornace-reader-v4";
const CHAPTERS = Array.from({ length: 39 }, (_, index) => `data/chapter-${index + 1}.json`);
const CORE = [
  "./",
  "index.html",
  "src/styles.css",
  "src/app.js",
  "manifest.webmanifest",
  "favicon.svg",
  "assets/icon.svg",
  "assets/cover.jpeg",
  "data/app-data.js",
  "data/book.json",
  "data/toc.json",
  "data/search-index.json",
  ...CHAPTERS,
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const requestUrl = new URL(event.request.url);
  const isLocalAsset = requestUrl.origin === self.location.origin;
  const prefersFresh =
    event.request.mode === "navigate" ||
    /\.(?:html|js|css|json|webmanifest)$/i.test(requestUrl.pathname);

  event.respondWith(
    caches.open(CACHE_NAME).then(cache => {
      const network = fetch(event.request).then(response => {
        const copy = response.clone();
        if (isLocalAsset && response.ok) cache.put(event.request, copy);
        return response;
      });

      if (prefersFresh) {
        return network.catch(() => caches.match(event.request));
      }

      return caches.match(event.request).then(cached => cached || network);
    })
  );
});
