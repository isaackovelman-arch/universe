// Ultraviolet's transport, loaded by bare-mux in its worker. Wraps the real
// Epoxy or libcurl transport: they reuse idle connections the site has already
// closed, and the next request on one hangs forever. After a pause, rebuild the
// client (init() makes a fresh one) before the next request. Same idea as
// makeTransport() in app.js. Requests themselves are passed through unchanged.
const which = new URL(import.meta.url).searchParams.get("t") === "libcurl" ? "/uv-libcurl/index.mjs" : "/uv-epoxy/index.mjs";
const Base = (await import(which)).default;
const IDLE_MS = 4000;

export default class FreshAfterIdleTransport extends Base {
  async request(...args) {
    if (this._swapping) await this._swapping;
    else if (!this._active && this._lastDone && Date.now() - this._lastDone > IDLE_MS) {
      this._swapping = super.init().catch(e => console.warn("Transport refresh failed:", e)).finally(() => { this._swapping = null; });
      await this._swapping;
    }
    this._active = (this._active || 0) + 1;
    try { return await super.request(...args); }
    finally { this._active--; this._lastDone = Date.now(); }
  }
}
