/* Service worker propio, sin Workbox.
   - Precache de los assets del build (lista inyectada en __WB_MANIFEST).
   - Cache-first para assets; navegacion network-first con fallback a cache.
   - El nombre de la cache se deriva del manifiesto: cada deploy nuevo
     crea cache nueva y la activacion borra las viejas. */
const manifest = self.__WB_MANIFEST || [];
function hashStr(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
const CACHE = "maldito-elon-" + hashStr(JSON.stringify(manifest));

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // allSettled: que un archivo falle no tumba todo el precache.
      await Promise.allSettled(
        manifest.map((entry) => cache.add(entry.url.startsWith("/") ? entry.url : "/" + entry.url)),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          if (fresh.ok) {
            const cache = await caches.open(CACHE);
            cache.put("/index.html", fresh.clone());
          }
          return fresh;
        } catch (err) {
          const cache = await caches.open(CACHE);
          return (await cache.match(req)) || (await cache.match("/index.html"));
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const fresh = await fetch(req);
      if (fresh.ok) cache.put(req, fresh.clone());
      return fresh;
    })(),
  );
});
