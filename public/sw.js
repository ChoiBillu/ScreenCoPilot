// Minimal PWA Service Worker so Chrome allows installing ScreenCo-Pilot as a floating window
const CACHE_NAME = "screencopilot-v1";
const ASSETS = ["/", "/index.html", "/manifest.json", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.url.includes("/api/")) return; // Always hit live Firebase backend for agent calls
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
