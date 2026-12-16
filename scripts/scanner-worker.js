/* global BUILD */
const prefix = "sentinel-scanner-shell-";
const name = prefix + BUILD.version;
const paths = new Set(BUILD.assets);

// Check all responses before replacing any cached files. A "200 OK" login
// page or SPA fallback in place of a missing chunk isn't an offline copy.
async function populate(cache) {
  const options = { credentials: "omit", redirect: "error", cache: "no-store" };
  const root = await fetch("/", { ...options, headers: { Accept: "text/html" } });
  const html = await root.clone().text();
  if (
    !root.ok ||
    !root.headers.get("content-type")?.includes("text/html") ||
    !html.includes('name="scanner-shell"') ||
    !BUILD.assets.some(
      (path) => path.startsWith("/assets/index-") && path.endsWith(".js") && html.includes(path),
    )
  )
    throw new Error("Scanner shell does not match this build");

  const responses = await Promise.all(
    BUILD.assets.map(async (path) => {
      const response = await fetch(path, options);
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
        throw new Error("Missing scanner file " + path);
      }
      return response;
    }),
  );
  await Promise.all(responses.map((response, i) => cache.put(BUILD.assets[i], response)));
  await cache.put("/", root);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await populate(await caches.open(name));
      } catch (error) {
        await caches.delete(name);
        throw error;
      }
    })(),
  );
});

// Let tabs using the previous bundle close normally before replacing it.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== name) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data !== "scanner-shell-status" || !event.ports[0]) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name);
      const saved = new Set((await cache.keys()).map((request) => new URL(request.url).pathname));
      if (!["/", ...BUILD.assets].every((path) => saved.has(path))) {
        // The same worker won't reinstall after partial storage eviction.
        try {
          await populate(cache);
        } catch {
          event.ports[0].postMessage(false);
          return;
        }
      }
      event.ports[0].postMessage(true);
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.search) return;
  if (url.pathname === "/" ? request.mode !== "navigate" : !paths.has(url.pathname)) return;
  // Only serve this build's allowlist. Never cache arbitrary runtime requests.
  event.respondWith(
    (async () => {
      const cache = await caches.open(name);
      return (await cache.match(url.pathname)) ?? fetch(request);
    })(),
  );
});
