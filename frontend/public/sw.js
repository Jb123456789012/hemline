// Keeps the app shell available when the PC is briefly unreachable. Wardrobe data and
// photos always come from the server, so nothing personal is cached here.
const CACHE = "wardrobe-shell-v3";
const PAGES = ["/", "/plan", "/create", "/closet", "/scan", "/settings"];
// The Home Screen icon, for a phone that adds the app while the PC is restarting.
const ICONS = ["/icons/apple-touch-icon.png?v=3", "/icons/icon-192.png?v=3", "/icons/icon-512.png?v=3", "/icons/maskable-512.png?v=3"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([...PAGES, ...ICONS])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

async function save(request, response) {
  if (response.ok) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/storage/")) return;

  // Built files have a content hash in their name, so a cached copy is always right.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((response) => save(request, response))),
    );
    return;
  }

  if (url.pathname.startsWith("/icons/")) {
    event.respondWith(fetch(request).catch(async () => (await caches.match(request)) || Response.error()));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => save(request, response))
        .catch(async () => (await caches.match(request, { ignoreSearch: true })) || (await caches.match("/")) || Response.error()),
    );
  }
});
