const CACHE_NAME = "studyhub-v1";

const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./firebase.js",
  "./config.js",
  "./manifest.json",
  "./icon.svg"
];

const FIREBASE_SDK_FILES = [
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(APP_FILES);

      // Best-effort cache for Firebase SDK modules so offline reload works
      await Promise.allSettled(
        FIREBASE_SDK_FILES.map(async (url) => {
          const response = await fetch(url, { mode: "cors" });
          if (response.ok) {
            await cache.put(url, response);
          }
        })
      );
    })()
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  const scopePrefix = new URL("./", self.location.href).pathname;
  const isAppAsset =
    url.origin === self.location.origin &&
    url.pathname.startsWith(scopePrefix);
  const isFirebaseSdk =
    url.hostname === "www.gstatic.com" &&
    url.pathname.startsWith("/firebasejs/");

  if (!isAppAsset && !isFirebaseSdk) {
    return;
  }

  // Versioned Firebase SDK files: cache-first
  if (isFirebaseSdk) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached) return cached;

        const response = await fetch(request);
        if (response.ok && (response.type === "basic" || response.type === "cors")) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, response.clone());
        }
        return response;
      })()
    );
    return;
  }

  // App files: network-first (so updates appear quickly), fallback to cache offline
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok && response.type === "basic") {
          cache.put(request, response.clone());
        }
        return response;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;

        if (request.mode === "navigate") {
          return (
            (await cache.match("./index.html")) ||
            (await cache.match("./")) ||
            Response.error()
          );
        }

        return Response.error();
      }
    })()
  );
});
