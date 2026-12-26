const CACHE_NAME = "studyhub-os-v2";

const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./hub.css",
  "./app.js",
  "./os-state.js",
  "./firebase.js",
  "./config.js",
  "./manifest.json",
  "./icon.svg",
  "./hub.js",
  "./store.js",
  "./progress.js",
  "./bridge.js",
  "./codec.js",
  "./offline.js",
  "./backup-data.js",
  "./backup.js",
  "./transfer.js",
  "./trash.js",
  "./backup-ui.js",
  "./settings.js",
  "./organize.js"
];

const FIREBASE_SDK_FILES = [
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js"
];

const SLOW_MS = 3000;
let useSaved = false;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(APP_FILES.map((url) => new Request(url, { cache: "reload" })));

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

  if (!isAppAsset && !isFirebaseSdk) return;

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

  // Network-first with 3-second weak-internet timeout fallback to cached shell
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const isPage = request.mode === "navigate";
      if (isPage) useSaved = false;

      let saved = await cache.match(request);
      if (!saved && isPage) {
        saved = (await cache.match("./index.html")) || (await cache.match("./"));
      }
      if (saved && useSaved && !isPage) return saved;

      const network = fetch(request, { cache: "no-cache" }).then(async (response) => {
        if (response.ok && response.type === "basic" && !useSaved) {
          await cache.put(request, response.clone());
        }
        return response;
      });

      if (!saved) return network.catch(() => Response.error());

      let timer;
      const slow = new Promise((_, reject) => {
        timer = setTimeout(reject, SLOW_MS);
      });
      try {
        return await Promise.race([network, slow]);
      } catch {
        if (isPage) useSaved = true;
        network.catch(() => {});
        return saved;
      } finally {
        clearTimeout(timer);
      }
    })()
  );
});
