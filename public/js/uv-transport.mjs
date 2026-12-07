// Ultraviolet's transport, loaded by bare-mux in its worker. Wraps the real
// Epoxy or libcurl transport so every request asks for a fresh connection:
// the transports reuse idle connections the site has already closed, and the
// next request on one hangs forever. Same fix as makeTransport() in app.js.
const which = new URL(import.meta.url).searchParams.get("t") === "libcurl" ? "/uv-libcurl/index.mjs" : "/uv-epoxy/index.mjs";
const Base = (await import(which)).default;

export default class FreshConnectionTransport extends Base {
  async request(remote, method, body, headers, signal) {
    let h;
    if (Array.isArray(headers)) { h = headers.filter(([k]) => String(k).toLowerCase() !== "connection"); h.push(["Connection", "close"]); }
    else { h = {}; for (const k in headers || {}) if (k.toLowerCase() !== "connection") h[k] = headers[k]; h["Connection"] = "close"; }
    return super.request(remote, method, body, h, signal);
  }
}
