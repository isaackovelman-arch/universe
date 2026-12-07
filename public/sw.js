// Universe service worker: serves both SW-based engines.
//  - Scramjet 2: the controller's SW half handles requests under /~/sj/
//  - Ultraviolet: handles requests under /~/uv/
// Rammerhead is server-side and the /proxy/ fallback is a normal route, so
// everything else simply goes to the network.
importScripts("/controller/controller.sw.js");
importScripts("/uv/uv.bundle.js", "/uv/uv.config.js", "/uv/uv.sw.js");

const uv = new UVServiceWorker();

self.addEventListener("fetch", (event) => {
  if ($scramjetController.shouldRoute(event)) {
    event.respondWith($scramjetController.route(event));
  } else if (uv.route(event)) {
    event.respondWith(uv.fetch(event));
  }
});
