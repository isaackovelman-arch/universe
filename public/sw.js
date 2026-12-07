// Universe service worker: serves both SW-based engines.
//  - Scramjet 2: the controller's SW half handles requests under /~/sj/
//  - Ultraviolet: handles requests under /~/uv/
// Rammerhead is server-side and the /proxy/ fallback is a normal route, so
// everything else simply goes to the network. The ad blocker runs here for
// Scramjet and UV, and in server.js for Rammerhead and /proxy/.
importScripts("/controller/controller.sw.js");
importScripts("/uv/uv.bundle.js", "/uv/uv.config.js", "/uv/uv.sw.js");

const uv = new UVServiceWorker();

/* ── Ad blocker ── */
// The page tells us whether it is on and which extra hosts to block. The
// state is kept in Cache Storage because the browser can stop and restart a
// service worker at any time, which wipes its memory.
const AB_CACHE = "universe-adblock", AB_KEY = "/__adblock_state";
let abState = null;   // { on, extra:[] }
let abHosts = null;   // Set of blocked domains

async function loadAdblock() {
  if (!abState) {
    try {
      const r = await (await caches.open(AB_CACHE)).match(AB_KEY);
      abState = r ? await r.json() : { on: true, extra: [] };
    } catch { abState = { on: true, extra: [] }; }
  }
  if (!abHosts) {
    try { abHosts = new Set(await (await fetch("/adblock/hosts.json")).json()); }
    catch { abHosts = new Set(); }
  }
}

function hostBlocked(host) {
  host = host.toLowerCase().replace(/\.$/, "");
  const extra = abState.extra || [];
  for (let h = host; h; h = h.includes(".") ? h.slice(h.indexOf(".") + 1) : "") {
    if (abHosts.has(h) || extra.includes(h)) return true;
  }
  return false;
}

// The real address a proxied request is for, or null.
function targetHost(request) {
  const u = new URL(request.url);
  try {
    if (u.pathname.startsWith(__uv$config.prefix)) {
      return new URL(__uv$config.decodeUrl(u.pathname.slice(__uv$config.prefix.length))).hostname;
    }
    if (u.pathname.startsWith("/~/sj/")) {
      const m = decodeURIComponent(u.pathname.slice(6) + u.search).match(/^[^:]*?(https?|wss?):\/\/([^/?#:]+)/i);
      return m ? m[2] : null;
    }
  } catch {}
  return null;
}

function blockedResponse(request) {
  if (request.mode === "navigate" || request.destination === "iframe" || request.destination === "document") {
    return new Response(
      '<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;font:13px system-ui;color:#888;background:transparent">Blocked by Universe ad blocker</body>',
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  }
  return new Response(null, { status: 204 });
}

async function routeWithAdblock(event, handler) {
  await loadAdblock();
  if (abState.on) {
    const host = targetHost(event.request);
    if (host && hostBlocked(host)) return blockedResponse(event.request);
  }
  return handler();
}

self.addEventListener("message", (event) => {
  const d = event.data;
  if (!d || d.type !== "adblock") return;
  abState = { on: !!d.on, extra: Array.isArray(d.extra) ? d.extra.map(String) : [] };
  event.waitUntil(caches.open(AB_CACHE).then((c) =>
    c.put(AB_KEY, new Response(JSON.stringify(abState), { headers: { "content-type": "application/json" } }))));
});

// A Scramjet address this worker can't route: the page's Scramjet connection
// belongs to an older or stopped copy of this worker. Instead of letting it
// fall through to the server ("Cannot GET /~/sj/..."), ask Universe to
// reconnect and reload the tab.
function sjLostResponse() {
  return new Response(
    '<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;font:13px system-ui;color:#888">Reconnecting\u2026' +
    '<script>try{parent.postMessage({universe:"sj-lost"},location.origin)}catch(e){}<\/script></body>',
    { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

self.addEventListener("fetch", (event) => {
  if ($scramjetController.shouldRoute(event)) {
    event.respondWith(routeWithAdblock(event, () => $scramjetController.route(event)));
  } else if (uv.route(event)) {
    event.respondWith(routeWithAdblock(event, () => uv.fetch(event)));
  } else if (new URL(event.request.url).pathname.startsWith("/~/sj/")) {
    if (event.request.mode === "navigate" || event.request.destination === "iframe") event.respondWith(sjLostResponse());
    else event.respondWith(new Response(null, { status: 503 }));
  }
});
