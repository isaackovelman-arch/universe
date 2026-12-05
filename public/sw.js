// Universe service worker (Scramjet 2.x).
// The controller's SW half forwards proxied requests (under /~/sj/) to the
// page-side controller, which rewrites them. Everything else hits the network,
// including the server-side /proxy/ fallback route.
importScripts("/controller/controller.sw.js");

self.addEventListener("fetch", (event) => {
  if ($scramjetController.shouldRoute(event)) {
    event.respondWith($scramjetController.route(event));
  }
});
