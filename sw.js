const CACHE_NAME = "studyhub-v10";
const SHARE_CACHE = "studyhub-shared"; // files shared into the app wait here

const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./study.css",
  "./app.js",
  "./firebase.js",
  "./config.js",
  "./manifest.json",
  "./icon.svg",
  "./hub.js",
  "./store.js",
  "./ui.js",
  "./explorer.js",
  "./progress.js",
  "./bridge.js",
  "./offline.js",
  "./backup-data.js",
  "./backup.js",
  "./transfer.js",
  "./trash.js",
  "./backup-ui.js",
  "./settings.js",
  "./organize.js",
  "./syllabus.js",
  "./syllabus-data.js",
  "./study-data.js",
  "./study.js",
  "./topic.js",
  "./session.js",
  "./revise.js",
  "./planner.js",
  "./today.js",
  "./insights.js",
  "./extras.js",
  "./fonts/hind-siliguri-latin-400-normal.woff2",
  "./fonts/hind-siliguri-latin-600-normal.woff2",
  "./fonts/hind-siliguri-bengali-400-normal.woff2",
  "./fonts/hind-siliguri-bengali-600-normal.woff2"
];

const FIREBASE_SDK_FILES = [
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js"
];

const SLOW_MS = 3000;
let useSaved = false; // true while a page was opened from the saved copy

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // "reload" skips the browser's old copies, so new versions are saved
      await cache.addAll(APP_FILES.map((url) => new Request(url, { cache: "reload" })));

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
          .filter((key) => key !== CACHE_NAME && key !== SHARE_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

// "Share" from WhatsApp or Files sends the file here; the app picks it up next.
async function keepShared(request) {
  try {
    const form = await request.formData();
    const cache = await caches.open(SHARE_CACHE);
    let n = 0;
    for (const file of form.getAll("files")) {
      if (!(file instanceof File)) continue;
      n += 1;
      await cache.put("./shared-" + Date.now() + "-" + n, new Response(file, {
        headers: { "content-type": file.type || "text/html", "x-name": encodeURIComponent(file.name) }
      }));
    }
  } catch {
    // Nothing usable was sent; just open the app.
  }
  return Response.redirect("./", 303);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method === "POST" && new URL(request.url).pathname.endsWith("/share-target")) {
    event.respondWith(keepShared(request));
    return;
  }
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

  // App files: network-first (so updates appear quickly). If the internet is
  // off or does not answer in 3 seconds, use the saved copy.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const isPage = request.mode === "navigate";
      if (isPage) useSaved = false;

      let saved = await cache.match(request);
      if (!saved && isPage) {
        saved = (await cache.match("./index.html")) || (await cache.match("./"));
      }
      // A slow page takes all its files from the saved copy, so they match.
      if (saved && useSaved && !isPage) return saved;

      const network = fetch(request, { cache: "no-cache" }).then(async (response) => {
        // A late answer is not stored, so old and new files are never mixed.
        if (response.ok && response.type === "basic" && !useSaved) {
          await cache.put(request, response.clone());
        }
        return response;
      });

      if (!saved) return network.catch(() => Response.error());

      let timer;
      const slow = new Promise((resolve, reject) => {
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
// END OF FILE: sw.js
