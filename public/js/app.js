document.addEventListener("DOMContentLoaded", () => {
"use strict";

const THEMES  = ["aurora","daylight","obsidian","rose"];
const ACCENTS = [["#8a7cff","#ff8acd"],["#5bc8ff","#7dffb0"],["#ff8a5c","#ffd166"],["#ff6bdc","#8a7cff"],["#5cffc2","#5bc8ff"],["#ffd166","#ff6bdc"]];

const $   = s => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2,9);
const esc = s => String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---- STATE ---- */
const S = { tabs:[], activeId:null, bookmarks:[], files:[], activeFileId:null,
  workspaces:[{id:"ws1",name:"Personal",color:"#8a7cff"}], activeWs:"ws1", wsActive:{}, split:null,
  settings:{theme:"aurora",accent:"#8a7cff",accent2:"#ff8acd",style:"full",glass:60,wisp:"",publicWisp:false,publicWispUrl:"",search:"google",engine:"auto",adblock:true,adblockExtra:"",autofill:true,pwNever:[],tabLayout:"horizontal",treeTabs:true,transport:"epoxy",homepage:"",logLimit:200} };

// Search engines for the omnibox / new-tab search. The query is appended to each URL.
const SEARCH_ENGINES = {
  google:     ["Google",          "https://www.google.com/search?q="],
  bing:       ["Microsoft Bing",  "https://www.bing.com/search?q="],
  yahoo:      ["Yahoo! Search",   "https://search.yahoo.com/search?p="],
  yandex:     ["Yandex",          "https://yandex.com/search/?text="],
  duckduckgo: ["DuckDuckGo",      "https://duckduckgo.com/?q="],
  baidu:      ["Baidu",           "https://www.baidu.com/s?wd="],
  naver:      ["Naver",           "https://search.naver.com/search.naver?query="],
  ecosia:     ["Ecosia",          "https://www.ecosia.org/search?q="],
  seznam:     ["Seznam",          "https://search.seznam.cz/?q="],
  ask:        ["Ask.com",         "https://www.ask.com/web?q="],
  brave:      ["Brave Search",    "https://search.brave.com/search?q="],
};
const engine = () => SEARCH_ENGINES[S.settings.search] || SEARCH_ENGINES.google;

// Each person's tabs, bookmarks, settings and code files live in their own
// browser (localStorage), so everyone using this Universe server has separate data.
const STATE_KEY = "universe-state";
let _st;
function save() {
  clearTimeout(_st); _st = setTimeout(async () => {
    try { localStorage.setItem(STATE_KEY, JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,title:t.title,url:t.url,kind:t.kind,ws:t.ws,parentId:t.parentId||null,collapsed:!!t.collapsed})),
        activeId:S.activeId,bookmarks:S.bookmarks,files:S.files,activeFileId:S.activeFileId,settings:S.settings,
        workspaces:S.workspaces,activeWs:S.activeWs,wsActive:S.wsActive,split:S.split})); }catch(e){ console.warn("Couldn't save Universe data:", e); }
  }, 350);
}

function defaultFiles() {
  return [
    { id: uid(), name: "index.html", content: `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
</head>
<body>
  <h1>Hello, Universe 🌌</h1>
  <button id="btn">Click me</button>
</body>
</html>` },
    { id: uid(), name: "style.css", content: `body {
  font-family: system-ui, sans-serif;
  display: grid; place-items: center;
  height: 100vh; margin: 0;
  background: #0e0f14; color: #f0f0f0;
}
button {
  margin-top: 16px; padding: 10px 20px;
  border: none; border-radius: 10px;
  background: #8a7cff; color: #fff;
  font-size: 15px; cursor: pointer;
}` },
    { id: uid(), name: "script.js", content: `console.log("Ready!");
document.getElementById("btn").addEventListener("click", () => {
  console.log("Clicked at", new Date().toLocaleTimeString());
  document.querySelector("h1").textContent = "You clicked! ✨";
});` },
  ];
}

async function bootApp() {
  initScramjet();
  try {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(STATE_KEY)); } catch {}
    if (!d) {
      // One-time move of the old shared server data, offered only to the
      // server's owner (the server answers this only on the computer it runs on).
      try { const r = await fetch("/api/state"); if (r.ok) d = await r.json(); } catch {}
      d = d || {};
    }
    if (d.settings) Object.assign(S.settings, d.settings);
    if (d.bookmarks) S.bookmarks = d.bookmarks;
    if (d.files?.length) S.files = d.files;
    if (d.workspaces?.length) { S.workspaces = d.workspaces; S.activeWs = d.activeWs; S.wsActive = d.wsActive || {}; }
    if (d.split) S.split = d.split;
    applyTheme(); updatePlaceholders();
    if (d.tabs?.length) {
      d.tabs.forEach(t => mkTab(t.url,{title:t.title,id:t.id,ws:t.ws,parentId:t.parentId,collapsed:t.collapsed,silent:true}));
      S.activeId = (d.activeId && S.tabs.find(t=>t.id===d.activeId)) ? d.activeId : S.tabs[0]?.id;
    } else { mkTab("",{silent:true}); S.activeId=S.tabs[0].id; }
    if (!S.files.length) S.files=defaultFiles();
    S.activeFileId = (d.activeFileId && S.files.find(f=>f.id===d.activeFileId)) ? d.activeFileId : S.files[0].id;
  } catch {
    applyTheme(); mkTab("",{silent:true}); S.activeId=S.tabs[0].id;
    S.files=defaultFiles();
    S.activeFileId=S.files[0].id;
  }
  ensureWs();
  if (!wsTabs().length) { mkTab("",{silent:true}); S.activeId=wsTabs()[0].id; }
  if (!wsTabs().some(t=>t.id===S.activeId)) S.activeId=wsTabs()[0].id;
  syncAdblock();
  renderAll();
}

/* ---- PROXY (Scramjet 2.x controller when available, server /proxy fallback) ---- */
const HEALTH_URL = "https://example.com/";
let controller = null, scramjetReady = false, activeWisp = "", _swReg = null;

function rawTransport(wisp) {
  if (S.settings.transport === "libcurl") return new window.LibcurlTransport.LibcurlClient({ wisp });
  const E = window.EpoxyTransport; return new (E.EpoxyClient || E.default)({ wisp });
}

function makeTransport(wisp) {
  // The transports keep idle connections to reuse but don't notice when the
  // site closes one (most do after 5-60s idle), and the next request on it
  // hangs forever. So after a pause, start a fresh client before the next
  // request instead of reusing the old pool. Requests themselves are unchanged.
  const create = () => {
    if (S.settings.transport === "libcurl") return new window.LibcurlTransport.LibcurlClient({ wisp });
    const E = window.EpoxyTransport; return new (E.EpoxyClient || E.default)({ wisp });
  };
  const IDLE_MS = 4000;
  let inner = create(), lastDone = 0, active = 0, swapping = null;
  const refresh = () => swapping || (swapping = (async () => {
    try { const n = create(); await n.init(); inner = n; } catch (e) { console.warn("Transport refresh failed:", e); }
    finally { swapping = null; }
  })());
  return {
    get ready() { return inner.ready; },
    init: () => inner.init(),
    meta: () => inner.meta && inner.meta(),
    async request(...args) {
      if (swapping) await swapping;
      else if (!active && lastDone && Date.now() - lastDone > IDLE_MS) await refresh();
      active++;
      try { return await inner.request(...args); }
      finally { active--; lastDone = Date.now(); }
    },
    connect: (...args) => inner.connect(...args),
  };
}

// Fetch a page through a transport directly. Returns "" if the wisp server can
// reach the web, otherwise the reason it can't. Tries a few sites so one
// being down or blocked on this network doesn't take the engines with it.
const HEALTH_URLS = [HEALTH_URL, "https://www.google.com/generate_204", "https://cloudflare.com/cdn-cgi/trace"];
async function wispHealthCheck(transport) {
  let why = "no reply";
  try { if (!transport.ready) await withTimeout(transport.init(), 10000); }
  catch (e) { return "wisp connect failed (" + (e && e.message || e) + ")"; }
  for (const u of HEALTH_URLS) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await transport.request(new URL(u), "GET", null, [], ctrl.signal);
      if (r.status > 0 && r.status < 500) return "";
      why = new URL(u).host + " answered " + r.status;
    } catch (e) { why = new URL(u).host + ": " + (ctrl.signal.aborted ? "timed out" : (e && e.message || e)); }
    finally { clearTimeout(to); }
  }
  return why;
}

async function registerSw() {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  syncAdblock();
  return reg.active || navigator.serviceWorker.controller;
}

/* ---- ENGINES: Scramjet 2, Ultraviolet, Rammerhead (+ /proxy last resort) ----
 * detectEngines() works out which engines can run here; pickEngine() applies
 * the user's choice from Settings, or the best available one in Auto mode. */
const ENGINE_NAMES = { auto:"Auto (recommended)", scramjet:"Scramjet", uv:"Ultraviolet", rammerhead:"Rammerhead" };
const ENGINE_LABEL = { scramjet:"scramjet 2", uv:"ultraviolet", rammerhead:"rammerhead", fallback:"fallback" };
let avail = { scramjet:false, uv:false, rammerhead:false }, engineWhy = {}, engineNow = "fallback", engineNote = "", _bareMux = null;

async function withTimeout(promise, ms) {
  let t; const to = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("timeout")), ms); });
  try { return await Promise.race([promise, to]); } finally { clearTimeout(t); }
}

async function detectEngines() {
  avail = { scramjet:false, uv:false, rammerhead:false }; engineWhy = {}; activeWisp = "";
  const ei=$("#engineInfo"); if(ei) ei.textContent="engine: connecting…";
  const ws=$("#wispStatus2"); if(ws){ ws.classList.remove("ok"); ws.textContent="Detecting engines…"; }
  const errMsg = e => String(e && e.message || e || "error").slice(0, 120);

  // Rammerhead runs on the server: it only needs this server to answer. One retry
  // covers the server still starting up.
  const rhTry = () => fetch("/newsession", { cache:"no-store" }).then(r => r.ok).catch(() => false);
  const rhCheck = rhTry().then(ok => ok || new Promise(r => setTimeout(r, 1500)).then(rhTry));

  const swOK = window.isSecureContext && "serviceWorker" in navigator;
  if (!swOK) engineWhy.scramjet = engineWhy.uv = window.isSecureContext ? "service workers unavailable in this browser" : "page isn't https or localhost";
  else {
    // Scramjet and Ultraviolet both need a wisp server that can reach the web.
    const selfHosted = (location.protocol === "https:" ? "wss" : "ws") + "://" + location.host + "/wisp/";
    const candidates = [...new Set([
      S.settings.wisp && S.settings.wisp.trim(),
      selfHosted,
      S.settings.publicWisp && S.settings.publicWispUrl ? S.settings.publicWispUrl.trim() : null,
    ].filter(Boolean))];
    const fails = [];
    for (const wisp of candidates) {
      // Check on a plain client: the idle wrapper is only for long-lived use.
      const why = await wispHealthCheck(rawTransport(wisp));
      if (!why) { activeWisp = wisp; break; }
      fails.push(wisp.replace(/^wss?:\/\//, "") + ": " + why);
      console.warn("Wisp check failed:", wisp, why);
    }
    if (!activeWisp) engineWhy.scramjet = engineWhy.uv = "no wisp server reached the web (" + fails.join("; ") + ")";
    else {
      try { if (!_swReg) _swReg = await withTimeout(registerSw(), 15000); }
      catch (e) { console.warn("Service worker failed:", e); engineWhy.scramjet = engineWhy.uv = "service worker failed: " + errMsg(e); }
    }
    if (activeWisp && _swReg) {
      // Scramjet 2: try the idle-refreshing transport, then a plain one.
      try {
        if (!window.$scramjetController) throw new Error("scramjet files didn't load");
        const { Controller, config } = window.$scramjetController;
        config.scramjetPath = "/scram/scramjet.js";
        config.wasmPath = "/scram/scramjet.wasm";
        config.injectPath = "/controller/controller.inject.js";
        let lastErr = null;
        for (const mk of [makeTransport, rawTransport]) {
          try {
            const transport = mk(activeWisp);
            if (!controller) {
              const c = new Controller({ serviceworker: _swReg, transport });
              await withTimeout(c.wait(), 15000);
              controller = c;
            } else controller.setTransport(transport);
            lastErr = null; break;
          } catch (e) { lastErr = e; console.warn("Scramjet attempt failed:", e); }
        }
        if (lastErr) throw lastErr;
        avail.scramjet = true;
      } catch (e) { console.warn("Scramjet unavailable:", e); engineWhy.scramjet = errMsg(e); }
      // Ultraviolet (bare-mux transport over the same wisp server). Try the
      // idle-refreshing wrapper first, then the stock transport.
      try {
        if (!window.BareMux || !window.__uv$config) throw new Error("ultraviolet files didn't load");
        _bareMux = _bareMux || new BareMux.BareMuxConnection("/baremux/worker.js");
        const lib = S.settings.transport === "libcurl" ? "libcurl" : "epoxy";
        let lastErr = null;
        const other = lib === "libcurl" ? "epoxy" : "libcurl";
        const fails = [];
        // Stock transport first, then the idle-refresh wrapper, then the other library.
        for (const [name, tpath] of [[lib, "/uv-" + lib + "/index.mjs"], [lib + "+refresh", "/js/uv-transport.mjs?t=" + lib], [other, "/uv-" + other + "/index.mjs"]]) {
          let step = "connect";
          try {
            await withTimeout(_bareMux.setTransport(tpath, [{ wisp: activeWisp }]), 10000);
            step = "test page";
            for (const u of HEALTH_URLS) {
              try {
                const r = await withTimeout(fetch(location.origin + __uv$config.prefix + __uv$config.encodeUrl(u), { cache:"no-store" }), 12000);
                if (r.status > 0 && r.status < 500) { avail.uv = true; break; }
              } catch {}
            }
            if (avail.uv) { console.log("Ultraviolet using", name); break; }
            throw new Error("timeout");
          } catch (e) { fails.push(name + " " + step + " " + errMsg(e)); console.warn("UV attempt failed:", tpath, step, e); }
        }
        lastErr = new Error(fails.join("; "));
        if (!avail.uv) throw lastErr || new Error("unknown");
      } catch (e) { console.warn("Ultraviolet unavailable:", e); engineWhy.uv = errMsg(e); }
    }
  }
  avail.rammerhead = await rhCheck;
  if (!avail.rammerhead) engineWhy.rammerhead = "server didn't answer /newsession";
  console.log("Engines available:", avail, activeWisp ? "via " + activeWisp : "", engineWhy);
  pickEngine();
}

function pickEngine() {
  const order = ["scramjet", "uv", "rammerhead"];
  const want = S.settings.engine || "auto";
  const prev = engineNow;
  engineNote = "";
  if (want !== "auto" && avail[want]) engineNow = want;
  else {
    engineNow = order.find(e => avail[e]) || "fallback";
    if (want !== "auto") engineNote = ENGINE_NAMES[want] + " isn't working here, switched to " + (ENGINE_NAMES[engineNow] || "the /proxy fallback");
  }
  scramjetReady = engineNow === "scramjet";
  updateWispStatus();
  // Reload open pages that are on a different engine than the active one.
  S.tabs.forEach(t => { if (t.url && t.frame && t.eng !== engineNow) loadUrl(t, t.url); });
}
// Keep Scramjet talking to the live service worker. When an updated worker
// takes over (or a stopped one restarts), Scramjet's connection still points
// at the old one and every page would fail; reconnect and reload those tabs.
let _sjRelink = 0;
function relinkScramjet(reloadTabs){
  const w = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (w) _swReg = w;
  syncAdblock();
  if (!controller || !w) return;
  try { controller.serviceWorkerController = w; controller.setupMessagePort(); }
  catch (e) { console.warn("Scramjet reconnect failed:", e); return; }
  if (reloadTabs && Date.now() - _sjRelink > 3000) {
    _sjRelink = Date.now();
    setTimeout(() => S.tabs.forEach(t => { if (t.url && t.frame && t.eng === "scramjet") loadUrl(t, t.url); }), 300);
  }
}
if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("controllerchange", () => relinkScramjet(true));
window.addEventListener("message", e => {
  if (e.origin === location.origin && e.data && e.data.universe === "sj-lost") relinkScramjet(true);
});
const initScramjet = detectEngines; // old name, used by "Apply & reconnect"

/* Rammerhead links: /<session>/<url shuffled with the session's dictionary> */
const RH_BASE = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz~-";
function rhShuffle(str, dict) {
  if (!dict) return str;
  const mod = (n, m) => ((n % m) + m) % m;
  let out = "";
  for (let i = 0; i < str.length; i++) {
    const c = str[i], idx = RH_BASE.indexOf(c);
    if (c === "%" && str.length - i >= 3) { out += c + str[++i] + str[++i]; }
    else if (idx === -1) out += c;
    else out += dict[mod(idx + i, RH_BASE.length)];
  }
  return "_rhs" + out;
}
let _rhSession = null;
async function rhUrl(url) {
  if (!_rhSession) {
    let id = localStorage.getItem("universe-rh-session");
    const exists = id && (await (await fetch("/sessionexists?id=" + encodeURIComponent(id))).text()) === "exists";
    if (!exists) { id = await (await fetch("/newsession")).text(); localStorage.setItem("universe-rh-session", id); }
    let dict = null;
    try { dict = await (await fetch("/api/shuffleDict?id=" + encodeURIComponent(id))).json(); } catch {}
    _rhSession = { id, dict };
  }
  return location.origin + "/" + _rhSession.id + "/" + rhShuffle(url, _rhSession.dict);
}

// Request inspector: a Scramjet plugin that taps each frame's fetch hooks.
let _reqSeq = 0;
function inspectorPlugin(frame) {
  const P = window.$scramjet && window.$scramjet.Plugin;
  if (!P) return;
  const plug = new P("universe-inspector");
  const hdrs = h => { const o = {}; try { (h || []).forEach(([k, v]) => o[k] = v); } catch {} return o; };
  const pending = new WeakMap();
  plug.tap(frame.hooks.fetch.request, (ctx, props) => {
    try {
      const id = ++_reqSeq; pending.set(ctx.request, id);
      pushReqMsg({ kind: "req", id, url: String(props.url), method: props.init?.method || ctx.request.method,
        destination: ctx.request.rawDestination, reqHeaders: hdrs(props.init?.headers), ts: Date.now() });
    } catch {}
  });
  plug.tap(frame.hooks.fetch.preresponse, (ctx, props) => {
    try {
      const r = props.response, headers = hdrs(r.rawHeaders);
      pushReqMsg({ kind: "res", id: pending.get(ctx.request) ?? null, url: r.url, status: r.status, statusText: r.statusText,
        headers, contentType: headers["content-type"] || headers["Content-Type"] || "", ts: Date.now() });
    } catch {}
  });
}

function serverProxy(url) {
  try {
    const b = btoa(unescape(encodeURIComponent(url))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=/g,"");
    return location.origin + "/proxy/" + b;
  } catch { return url; }
}

function resolve(v) {
  const t=(v||"").trim(); if(!t) return null;
  if(/^https?:\/\//i.test(t)) return t;
  if(/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(t)&&!t.includes(" ")) return "https://"+t;
  return engine()[1]+encodeURIComponent(t);
}

/* ---- TABS ---- */
function mkTab(url,o={}) {
  let host=""; try{ host=url?new URL(url).hostname.replace(/^www\./,""):""; }catch{}
  const id=o.id||uid(), tab={id,title:o.title||host||"New Tab",url:url||"",kind:url?"proxy":"newtab",frame:null,
    ws:o.ws||S.activeWs, parentId:o.parentId||null, collapsed:!!o.collapsed};
  // A child tab goes right after its parent's last descendant.
  const pi=tab.parentId?S.tabs.findIndex(t=>t.id===tab.parentId):-1;
  if(pi>=0){ let j=pi+1; const under=id=>{ for(let t=S.tabs.find(x=>x.id===id);t&&t.parentId;t=S.tabs.find(x=>x.id===t.parentId)) if(t.parentId===tab.parentId) return true; return false; };
    while(j<S.tabs.length && under(S.tabs[j].id)) j++; S.tabs.splice(j,0,tab); }
  else S.tabs.push(tab);
  if (url) { mkFrame(tab); loadUrl(tab,url); }
  if (!o.silent) { S.activeId=id; renderAll(); save(); }
  return tab;
}
/* ad blocker: the lists live in the service worker (Scramjet, UV) and the
   server (Rammerhead, /proxy/). Here we hand them the setting and lock pop-ups. */
function adblockOn(){ return S.settings.adblock!==false; }
function adblockExtra(){
  return String(S.settings.adblockExtra||"").split(/[\s,]+/).map(h=>h.trim().toLowerCase().replace(/^https?:\/\//,"").replace(/[\/:].*$/,"")).filter(h=>/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h));
}
function frameSandbox(){
  // With the blocker on, sites can't open pop-up windows and can only send the
  // whole page somewhere else when you click.
  return adblockOn() ? "allow-scripts allow-same-origin allow-forms allow-top-navigation-by-user-activation"
                     : "allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation";
}
async function syncAdblock(){
  const on=adblockOn(), extra=adblockExtra();
  const ck="; path=/; max-age=31536000; SameSite=Lax";
  document.cookie="ub_ab="+(on?1:0)+ck;
  document.cookie="ub_abx="+encodeURIComponent(extra.join(","))+ck;
  for (const t of S.tabs) if (t.frame) t.frame.setAttribute("sandbox",frameSandbox());
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg=await navigator.serviceWorker.getRegistration("/");
    const w=(reg&&(reg.active||reg.waiting||reg.installing))||navigator.serviceWorker.controller;
    if (w) w.postMessage({type:"adblock",on,extra});
  } catch {}
}
function mkFrame(tab) {
  if (tab.frame) return;
  const f=document.createElement("iframe"); f.className="view-frame";
  f.setAttribute("allow","fullscreen; clipboard-write");
  f.setAttribute("sandbox",frameSandbox());
  f.addEventListener("load",()=>onFrameLoad(tab));
  $("#viewport").appendChild(f); tab.frame=f;
}
async function loadUrl(tab,url) {
  if(!tab.frame) mkFrame(tab);
  const eng = engineNow;
  tab.eng = eng;
  try {
    if (eng === "scramjet" && controller) {
      if (!tab.sj) { tab.sj = controller.createFrame(tab.frame); inspectorPlugin(tab.sj); }
      tab.sj.go(url); return;
    }
    if (eng === "uv") { tab.frame.src = location.origin + __uv$config.prefix + __uv$config.encodeUrl(url); return; }
    if (eng === "rammerhead") { tab.frame.src = await rhUrl(url); return; }
  } catch (e) { console.warn(eng + " navigation failed, using /proxy:", e); tab.eng = "fallback"; }
  tab.frame.src = serverProxy(url);
}
function navTab(tab,url) {
  tab.url=url; tab.kind="proxy";
  try { tab.title=new URL(url).hostname.replace(/^www\./,""); } catch { tab.title=url.slice(0,28)||"Tab"; }
  loadUrl(tab,url);
  if(S.activeId===tab.id){ $("#omnibox").value=url; star(); }
  renderTabsList(); save();
}
function closeTab(id) {
  const i=S.tabs.findIndex(t=>t.id===id); if(i<0) return;
  const gone=S.tabs[i];
  S.tabs.forEach(t=>{ if(t.parentId===id) t.parentId=gone.parentId||null; });   // children move up a level
  gone.frame?.remove(); S.tabs.splice(i,1);
  if(S.split){ S.split.ids=S.split.ids.filter(x=>x!==id); if(S.split.ids.length<2) S.split=null; else S.split.sizes=S.split.ids.map(()=>1/S.split.ids.length); }
  if(S.activeId===id){
    const list=wsTabs(), after=S.tabs.slice(i).find(t=>t.ws===gone.ws), before=S.tabs.slice(0,i).reverse().find(t=>t.ws===gone.ws);
    S.activeId=(after||before)?.id??null;
    if(!list.length){ mkTab("",{silent:true}); S.activeId=wsTabs()[0].id; }
  }
  renderAll(); save();
}
function switchTab(id){ S.activeId=id; renderAll(); updateKeyBtn(); }
const curTab = () => S.tabs.find(t=>t.id===S.activeId);

/* ---- RENDER ---- */
function renderAll(){ renderTabsList(); renderViewport(); renderBookmarks(); renderFileList(); renderFileTabs(); renderEditor(); }

function renderTabsList(){
  const el=$("#tabsList"); el.innerHTML="";
  renderWs();
  const tree = S.settings.tabLayout==="vertical" && S.settings.treeTabs!==false;
  const rows = tree ? treeOrder(wsTabs()) : wsTabs().map(t=>({t,depth:0,kids:0}));
  const inSplit = id => S.split && S.split.ids.includes(id);
  rows.forEach(({t,depth,kids})=>{
    const d=document.createElement("div"); d.className="tab-item"+(t.id===S.activeId?" active":"")+(inSplit(t.id)?" in-split":"");
    d.dataset.id=t.id;
    if(depth) d.style.paddingLeft=(8+depth*16)+"px";
    d.innerHTML=`<span class="tab-fav">${t.kind==="newtab"?'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>':`<img src="${esc(favicon(t.url))}" alt="" onerror="this.remove()">`}</span><span class="tab-title">${esc(t.title)}</span><span class="tab-close"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></span>`;
    if(tree && kids){ const tw=document.createElement("span"); tw.className="tab-twisty"+(t.collapsed?" shut":""); tw.title=t.collapsed?"Show child tabs":"Hide child tabs";
      tw.innerHTML='<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>'+(t.collapsed?`<b>${kids}</b>`:"");
      tw.onclick=e=>{ e.stopPropagation(); t.collapsed=!t.collapsed; renderTabsList(); save(); }; d.prepend(tw); }
    d.onclick=()=>switchTab(t.id);
    d.onauxclick=e=>{ if(e.button===1){ e.preventDefault(); closeTab(t.id); } };
    d.oncontextmenu=e=>{ e.preventDefault(); tabMenu(t,e.clientX,e.clientY); };
    d.querySelector(".tab-close").onclick=e=>{ e.stopPropagation(); closeTab(t.id); };
    el.appendChild(d);
  });
}

function renderViewport(){
  document.querySelectorAll(".newtab,.split-gutter").forEach(e=>e.remove());
  const t=curTab();
  const sp=splitShown();
  const shown=sp?sp.ids:(t?[t.id]:[]);
  S.tabs.forEach(x=>{ if(!x.frame) return;
    const on=shown.includes(x.id)&&x.kind!=="newtab";
    x.frame.classList.toggle("active",on); x.frame.classList.toggle("pane-focus",!!sp&&x.id===S.activeId);
    if(!on||!sp){ x.frame.style.left=""; x.frame.style.width=""; } });
  $("#splitBtn").classList.toggle("on",!!sp);
  if(!t) return;
  $("#omnibox").value=t.url||""; star();
  if(sp){
    let x=0;
    sp.ids.forEach((id,i)=>{
      const tab=S.tabs.find(q=>q.id===id), w=sp.sizes[i];
      const el = tab.kind==="newtab" ? mkNewTab(tab) : tab.frame;
      if(el){ el.style.left=`calc(${x*100}% + ${i?3:0}px)`; el.style.width=`calc(${w*100}% - ${(i?3:0)+(i<sp.ids.length-1?3:0)}px)`;
        el.classList.toggle("pane-focus",id===S.activeId); }
      x+=w;
      if(i<sp.ids.length-1) addGutter(i,x);
    });
  } else if(t.kind==="newtab") mkNewTab(t);
}

const SHORTCUTS=[
  ["YouTube","https://www.youtube.com"],["TikTok","https://www.tiktok.com"],["GeForce NOW","https://play.geforcenow.com"],
  ["Roblox","https://www.roblox.com"],["Twitch","https://www.twitch.tv"],["Spotify","https://open.spotify.com"],
  ["Instagram","https://www.instagram.com"],["Reddit","https://www.reddit.com"],["Discord","https://discord.com/app"],
];
// Favicons go through the server-side /proxy route so they still load on filtered networks.
const favicon=u=>{ try{ return serverProxy("https://www.google.com/s2/favicons?sz=64&domain="+new URL(u).hostname); }catch{ return ""; } };
function tileHtml(title,url){
  return `<button class="tile" data-url="${esc(url)}" title="${esc(url)}"><span class="tile-icon"><img src="${esc(favicon(url))}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('b'),{textContent:${esc(JSON.stringify((title||'?')[0].toUpperCase()))}}))"></span><span class="tile-label">${esc(title)}</span></button>`;
}
function mkNewTab(tab){
  const pg=document.createElement("div"); pg.className="newtab active";
  pg.addEventListener("pointerdown",()=>{ if(tab && S.activeId!==tab.id){ S.activeId=tab.id; renderTabsList(); markFocus(); $("#omnibox").value=""; star(); } },true);
  const marks=S.bookmarks.filter(b=>!SHORTCUTS.some(([,u])=>u===b.url)).slice(0,6);
  pg.innerHTML=`<div class="sky"><div class="stars s1"></div><div class="stars s2"></div><div class="moon"></div><div class="shooting"></div></div>
    <svg class="hills" viewBox="0 0 1440 220" preserveAspectRatio="none"><path class="h1" d="M0 120 C240 60 420 150 720 100 S1200 40 1440 110 V220 H0Z"/><path class="h2" d="M0 170 C300 120 520 200 860 150 S1260 120 1440 160 V220 H0Z"/></svg>
    <div class="nt-center">
      <div class="nt-logo">Universe</div>
      <div class="nt-sub">browse anything, from anywhere</div>
      <form class="nt-search" id="_ntf">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="_nti" placeholder="Search ${esc(engine()[0])} or enter URL" autocomplete="off" spellcheck="false" />
      </form>
      <div class="tiles">${SHORTCUTS.map(([t,u])=>tileHtml(t,u)).join("")}${marks.map(b=>tileHtml(b.title||b.url,b.url)).join("")}</div>
    </div>`;
  $("#viewport").appendChild(pg);
  pg.querySelector("#_ntf").onsubmit=e=>{ e.preventDefault(); go(pg.querySelector("#_nti").value); };
  pg.querySelectorAll(".tile").forEach(s=>s.onclick=()=>go(s.dataset.url));
  if(!tab||tab.id===S.activeId) setTimeout(()=>pg.querySelector("#_nti")?.focus(),80);
  return pg;
}

function renderBookmarks(){
  const el=$("#bookmarksList"); el.innerHTML="";
  $("#sidebar").classList.toggle("empty",!S.bookmarks.length);
  S.bookmarks.forEach(b=>{ const d=document.createElement("div"); d.className="bookmark-item";
    d.innerHTML=`<svg viewBox="0 0 24 24"><path d="m12 2 3.1 6.3 7 1-5 5 1.2 6.9L12 18l-6.3 3.2L7 14.3l-5-5 7-1z"/></svg><span>${esc(b.title||b.url)}</span>`;
    d.onclick=()=>go(b.url);
    d.onauxclick=e=>{ if(e.button===1){ e.preventDefault(); mkTab(b.url); } };
    d.oncontextmenu=e=>{ e.preventDefault(); bookmarkMenu(b,e.clientX,e.clientY); };
    el.appendChild(d); });
}

function star(){ const t=curTab(); $("#starBtn").classList.toggle("starred",!!(t&&S.bookmarks.some(b=>b.url===t.url))); updateKeyBtn(); }

/* ---- NAV ---- */
function go(input) {
  const url=resolve(input); if(!url) return;
  let t=curTab();
  if(!t||t.kind==="newtab"){
    if(!t){ t=mkTab("",{silent:true}); S.activeId=t.id; }
    navTab(t,url); renderViewport();
  } else { navTab(t,url); renderViewport(); }
}

/* ---- TOOLBAR ---- */
$("#omniboxForm").onsubmit=e=>{ e.preventDefault(); go($("#omnibox").value); $("#omnibox").blur(); };
$("#newTabBtn").onclick=()=>mkTab(S.settings.homepage||"");
$("#backBtn").onclick=()=>{ try{ curTab()?.frame?.contentWindow?.history.back(); }catch{} };
$("#fwdBtn").onclick=()=>{ try{ curTab()?.frame?.contentWindow?.history.forward(); }catch{} };
$("#reloadBtn").onclick=()=>{ const t=curTab(); if(!t?.frame) return; if(t.sj&&t.eng==="scramjet"){ try{ t.sj.reload(); return; }catch{} } try{ t.frame.contentWindow.location.reload(); }catch{ t.frame.src=t.frame.src; } };
$("#starBtn").onclick=()=>{
  const t=curTab(); if(!t?.url) return;
  const i=S.bookmarks.findIndex(b=>b.url===t.url);
  if(i>=0) S.bookmarks.splice(i,1); else S.bookmarks.unshift({url:t.url,title:t.title});
  star(); renderBookmarks(); save();
};
$("#sidebarToggle").onclick=()=>toggleDevtools();
const toggleCode=()=>{
  const p=$("#codePanel"), opening=p.classList.contains("hidden");
  p.classList.toggle("hidden");
  if(opening){ if(!_feRan) runCode(); setTimeout(()=>$("#feEditor").focus(),60); }
};
$("#codePanelToggle").onclick=toggleCode;
$("#closeCodePanel").onclick=toggleCode;

$("#settingsBtn").onclick=()=>{ const d=$("#devtools"); if(d.classList.contains("hidden")) d.classList.remove("hidden"); setDtTab("settings"); };
$("#fullscreenBtn").onclick=()=>{ if(document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); };
async function pingLoop(){
  const t0=performance.now();
  try{ await fetch("/api/ping",{cache:"no-store"}); $("#pingInfo").textContent="ping: "+Math.round(performance.now()-t0)+"ms"; }
  catch{ $("#pingInfo").textContent="ping: offline"; }
}
pingLoop(); setInterval(pingLoop,5000);

/* ---- CLOAKERS ---- */
const bHtml=url=>`<!DOCTYPE html><html><head><title></title><style>*{margin:0;padding:0}html,body,iframe{width:100%;height:100%;border:none;overflow:hidden}</style></head><body><iframe src="${url}" allow="fullscreen"></iframe></body></html>`;
$("#cloakerBtn").onclick=()=>{ $("#cloakerPanel").classList.remove("hidden"); const li=$("#launcherUrl"); if(li&&!li.value) li.value=location.origin+"/"; };
// Launcher: one HTML file that frames the hosted Universe full-screen. It can't
// contain the proxy itself (service workers and Wisp need a real server).
const launcherHtml=url=>`<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Universe</title>
<style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:100%;height:100%;overflow:hidden;background:#070a1c;font-family:system-ui,sans-serif}
iframe{position:fixed;inset:0;width:100%;height:100%;border:none}
#msg{position:fixed;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;gap:12px;color:#c9cfe8;text-align:center;padding:24px}
#msg b{font-size:28px;background:linear-gradient(135deg,#8a7cff,#ff8acd);-webkit-background-clip:text;background-clip:text;color:transparent}
#msg a{color:#ff8acd}</style></head>
<body><iframe id="u" src="${url}" allow="fullscreen; clipboard-read; clipboard-write; autoplay"></iframe>
<div id="msg"><b>Universe</b><div>Couldn't reach <span id="h"></span>. The server may be asleep or offline.</div><div><a href="${url}" target="_blank" rel="noopener">Open it directly</a></div></div>
<script>
// If the server doesn't answer within 60s (free hosts sleep), show a help message.
var ok=false;document.getElementById("u").onload=function(){ok=true;};
document.getElementById("h").textContent=${JSON.stringify(url)};
setTimeout(function(){if(!ok){document.getElementById("u").style.display="none";document.getElementById("msg").style.display="flex";}},60000);
<\/script></body></html>`;
$("#downloadLauncher").onclick=()=>{
  let u=($("#launcherUrl").value||"").trim()||location.origin+"/";
  if(!/^https?:\/\//i.test(u)) u="https://"+u;
  try{ u=new URL(u).href; }catch{ uiAlert("That isn't a valid address"); return; }
  dlFile(launcherHtml(u),"universe.html","text/html");
};
$("#closeCloakerPanel").onclick=()=>$("#cloakerPanel").classList.add("hidden");
$("#launchBlank").onclick=()=>{ const u=resolve($("#cloakUrl1").value); if(!u) return; const w=window.open("about:blank","_blank"); if(!w){uiAlert("Allow popups");return;} w.document.open(); w.document.write(bHtml(u)); w.document.close(); };
$("#downloadBlank").onclick=()=>{ const u=resolve($("#cloakUrl1").value)||"https://google.com"; const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([bHtml(u)],{type:"text/html"})); a.download="blank-cloak.html"; a.click(); URL.revokeObjectURL(a.href); };
$("#launchBlob").onclick=()=>{ const u=resolve($("#cloakUrl2").value); if(!u) return; window.open(URL.createObjectURL(new Blob([bHtml(u)],{type:"text/html"})),"_blank"); };
$("#downloadBlob").onclick=()=>{ const u=resolve($("#cloakUrl2").value)||"https://google.com"; const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([bHtml(u)],{type:"text/html"})); a.download="blob-cloak.html"; a.click(); URL.revokeObjectURL(a.href); };

/* ---- PALETTE ---- */
const cmds=()=>[
  {l:"New tab",k:"Ctrl+T",r:()=>mkTab("")},{l:"Close tab",k:"Ctrl+W",r:()=>{ const t=curTab(); if(t) closeTab(t.id); }},
  {l:"Toggle bookmarks bar",k:"Ctrl+B",r:()=>$("#sidebar").classList.toggle("collapsed")},
  {l:"Toggle code panel",k:"Ctrl+E",r:toggleCode},{l:"Cloakers",k:"",r:()=>$("#cloakerBtn").click()},
  {l:"Customize",k:"Ctrl+,",r:openTheme},{l:"Bookmark page",k:"Ctrl+D",r:()=>$("#starBtn").click()},
  {l:"Bookmarks manager",k:"",r:openBookmarks},{l:"Passwords",k:"",r:openPasswords},
  {l:"Split view",k:"",r:()=>$("#splitBtn").click()},{l:"Toggle vertical tabs",k:"",r:()=>$("#layoutBtn").click()},
  {l:"Inspect elements",k:"",r:()=>openDevtools("elements")},{l:"Console",k:"",r:()=>openDevtools("console")},
  {l:"New workspace",k:"",r:()=>newWorkspace()},
  ...S.workspaces.filter(w=>w.id!==S.activeWs).map(w=>({l:"Workspace: "+w.name,k:"",r:()=>switchWs(w.id)})),
  ...wsTabs().map(t=>({l:"Switch: "+t.title,k:"",r:()=>switchTab(t.id)})),
  ...S.bookmarks.map(b=>({l:"Open: "+(b.title||b.url),k:"",r:()=>go(b.url)})),
];
function openPal(){ $("#commandPalette").classList.remove("hidden"); $("#commandInput").value=""; renderCmds(""); setTimeout(()=>$("#commandInput").focus(),10); }
function closePal(){ $("#commandPalette").classList.add("hidden"); }
function renderCmds(q){
  const res=cmds().filter(c=>c.l.toLowerCase().includes(q.toLowerCase())).slice(0,30);
  const box=$("#commandResults"); box.innerHTML="";
  res.forEach((c,i)=>{ const d=document.createElement("div"); d.className="p-result"+(i===0?" sel":"");
    d.innerHTML=`<span>${esc(c.l)}</span>${c.k?`<kbd>${c.k}</kbd>`:""}`;
    d.onclick=()=>{ c.r(); closePal(); }; box.appendChild(d); });
}
$("#commandInput").oninput=e=>renderCmds(e.target.value);
$("#commandInput").onkeydown=e=>{
  if(e.key==="Enter"){ $("#commandResults .p-result.sel")?.click(); }
  if(e.key==="Escape") closePal();
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){
    const items=[...$("#commandResults").querySelectorAll(".p-result")];
    const cur=items.findIndex(el=>el.classList.contains("sel")); items[cur]?.classList.remove("sel");
    items[(e.key==="ArrowDown"?(cur+1):(cur-1+items.length))%items.length]?.classList.add("sel"); e.preventDefault();
  }
};
$("#commandPalette").onclick=e=>{ if(e.target.id==="commandPalette") closePal(); };
$("#commandPaletteBtn").onclick=openPal;

/* ---- THEME ---- */
function applyTheme(){
  document.documentElement.setAttribute("data-theme",S.settings.theme);
  document.documentElement.style.setProperty("--accent",S.settings.accent);
  document.documentElement.style.setProperty("--accent2",S.settings.accent2);
  document.documentElement.style.setProperty("--glass",S.settings.glass);
  document.body.classList.toggle("compact",S.settings.style==="compact");
  document.body.classList.toggle("vtabs",S.settings.tabLayout==="vertical");
  const lb=$("#layoutBtn"); if(lb) lb.title=S.settings.tabLayout==="vertical"?"Switch to tabs on top":"Switch to vertical tabs";
}
function openTheme(){
  $("#themePanel").classList.remove("hidden");
  const ts=$("#themeSwatches"); ts.innerHTML="";
  THEMES.forEach(t=>{ const d=document.createElement("div"); d.className="swatch"+(S.settings.theme===t?" active":"");
    d.style.background=({aurora:"#111118",daylight:"#eeeaf8",obsidian:"#08080c",rose:"#130e11"})[t]; d.title=t;
    d.onclick=()=>{ S.settings.theme=t; applyTheme(); openTheme(); save(); }; ts.appendChild(d); });
  const as=$("#accentSwatches"); as.innerHTML="";
  ACCENTS.forEach(([a,b])=>{ const d=document.createElement("div"); d.className="swatch"+(S.settings.accent===a?" active":"");
    d.style.background=`linear-gradient(135deg,${a},${b})`;
    d.onclick=()=>{ S.settings.accent=a; S.settings.accent2=b; applyTheme(); openTheme(); save(); }; as.appendChild(d); });
  $("#tabStyleSeg").querySelectorAll("button").forEach(btn=>{
    btn.classList.toggle("active",btn.dataset.val===S.settings.style);
    btn.onclick=()=>{ S.settings.style=btn.dataset.val; applyTheme(); openTheme(); save(); };
  });
  $("#tabLayoutSeg").querySelectorAll("button").forEach(btn=>{
    btn.classList.toggle("active",btn.dataset.val===(S.settings.tabLayout||"horizontal"));
    btn.onclick=()=>{ setLayout(btn.dataset.val); openTheme(); };
  });
  $("#treeTabs").checked=S.settings.treeTabs!==false;
  $("#treeTabs").onchange=e=>{ S.settings.treeTabs=e.target.checked; renderTabsList(); save(); };
  $("#glassRange").value=S.settings.glass;
  $("#glassRange").oninput=e=>{ S.settings.glass=+e.target.value; applyTheme(); save(); };
}
function updateWispStatus(){
  const ok = engineNow !== "fallback";
  const el=$("#wispStatus2");
  if(el){
    el.classList.toggle("ok",ok);
    const tick=k=>(avail[k]?"✓ ":"✕ ")+ENGINE_NAMES[k];
    el.innerHTML=esc(ok?("Using "+ENGINE_NAMES[engineNow]+(activeWisp&&engineNow!=="rammerhead"?" via "+activeWisp:"")):"Using the basic /proxy fallback (no engine available)")+
      "<br>"+esc([tick("scramjet"),tick("uv"),tick("rammerhead")].join("   "))+(engineNote?"<br>"+esc(engineNote):"")+
      ["scramjet","uv","rammerhead"].filter(k=>!avail[k]&&engineWhy[k]).map(k=>"<br><small>"+esc(ENGINE_NAMES[k]+": "+engineWhy[k])+"</small>").join("");
  }
  const fe=$("#engineInfo"); if(fe) fe.textContent="engine: "+ENGINE_LABEL[engineNow]+((S.settings.engine||"auto")==="auto"?" (auto)":"");
}
$("#themeBtn").onclick=openTheme;
$("#closeThemePanel").onclick=()=>$("#themePanel").classList.add("hidden");

/* ---- DEVTOOLS: Requests + Settings (Scramjet-style) ---- */
let reqLog=[], dtTab="requests", selReqId=null;

function toggleDevtools(){
  const d=$("#devtools"), opening=d.classList.contains("hidden");
  d.classList.toggle("hidden");
  if(opening) setDtTab(dtTab);
}
function setDtTab(t){
  dtTab=t;
  document.querySelectorAll(".dt-tab[data-dt]").forEach(b=>b.classList.toggle("active",b.dataset.dt===t));
  $("#dtRequests").classList.toggle("hidden",t!=="requests");
  $("#dtSettings").classList.toggle("hidden",t!=="settings");
  $("#dtElements").classList.toggle("hidden",t!=="elements");
  $("#dtConsole").classList.toggle("hidden",t!=="console");
  if(t!=="elements") stopPick();
  if(t==="elements") renderElTree();
  if(t==="console") renderConsole();
  if(t==="requests") renderReqList();
  if(t==="settings") fillSettings();
}
document.querySelectorAll(".dt-tab[data-dt]").forEach(b=>b.onclick=()=>setDtTab(b.dataset.dt));
$("#dtClose").onclick=()=>{ $("#devtools").classList.add("hidden"); stopPick(); clearHighlight(); };

/* request capture (messages from the Scramjet service worker) */
function pushReqMsg(m){
  if(m.kind==="req"){
    reqLog.push({id:m.id,url:m.url,method:m.method,destination:m.destination,reqHeaders:m.reqHeaders,ts:m.ts,status:null});
    const lim=+S.settings.logLimit||200; if(reqLog.length>lim) reqLog=reqLog.slice(-lim);
  } else if(m.kind==="res"){
    const r = m.id!=null ? reqLog.find(x=>x.id===m.id)
                         : [...reqLog].reverse().find(x=>x.url===m.url && x.status==null);
    if(r){ r.status=m.status; r.statusText=m.statusText; r.resHeaders=m.headers; r.contentType=m.contentType; r.dur=Math.max(0,m.ts-r.ts); }
  }
  const c=$("#reqCount"); if(c) c.textContent=reqLog.length?("("+reqLog.length+")"):"";
  if(!$("#devtools").classList.contains("hidden") && dtTab==="requests"){
    renderReqList();
    if(selReqId!=null){ const r=reqLog.find(x=>x.id===selReqId); if(r) renderReqDetail(r); }
  }
}

const _mClass=m=>"m-"+String(m||"GET").toLowerCase();
const _sClass=s=> s==null?"s-pending":(s<300?"s-ok":(s<400?"s-redir":"s-err"));
function _reqFiltered(){ const q=($("#reqSearch").value||"").toLowerCase().trim(); return q?reqLog.filter(r=>r.url.toLowerCase().includes(q)):reqLog; }
function renderReqList(){
  const list=$("#reqList"); if(!list) return;
  const items=_reqFiltered().slice().reverse();
  if(!items.length){ list.innerHTML='<div class="dt-empty" style="padding:14px">No requests yet — browse a site through Scramjet.</div>'; return; }
  list.innerHTML="";
  items.forEach(r=>{
    const d=document.createElement("div"); d.className="req-row"+(r.id===selReqId?" active":"");
    const short=r.url.replace(/^https?:\/\//,"");
    d.innerHTML=`<div class="req-line1"><span class="req-method ${_mClass(r.method)}">${esc(r.method||"GET")}</span><span class="req-url">${esc(short)}</span></div>`+
      `<div class="req-line2"><span class="req-status ${_sClass(r.status)}">${r.status==null?"…":r.status}</span>`+
      `${r.dur!=null?`<span class="req-dur">${r.dur}ms</span>`:""}`+
      `${r.contentType?`<span class="req-ct">${esc(r.contentType.split(";")[0])}</span>`:""}</div>`;
    d.onclick=()=>{ selReqId=r.id; renderReqList(); renderReqDetail(r); };
    list.appendChild(d);
  });
}
function _kv(obj){
  if(!obj||!Object.keys(obj).length) return '<div class="dt-empty">none</div>';
  return '<div class="kv">'+Object.entries(obj).map(([k,v])=>`<div class="kv-k">${esc(k)}</div><div class="kv-v break">${esc(String(v))}</div>`).join("")+'</div>';
}
function renderReqDetail(r){
  const el=$("#reqDetail"); if(!el) return;
  el.innerHTML=
    `<div class="dt-sec-title">General</div>`+
    `<div class="kv">`+
    `<div class="kv-k">Request URL</div><div class="kv-v break">${esc(r.url)}</div>`+
    `<div class="kv-k">Method</div><div class="kv-v">${esc(r.method||"GET")}</div>`+
    `<div class="kv-k">Status</div><div class="kv-v">${r.status==null?"pending":esc(r.status+" "+(r.statusText||""))}</div>`+
    `<div class="kv-k">Duration</div><div class="kv-v">${r.dur!=null?r.dur+"ms":"—"}</div>`+
    `<div class="kv-k">Destination</div><div class="kv-v">${esc(r.destination||"unknown")}</div>`+
    `<div class="kv-k">Content Type</div><div class="kv-v">${esc(r.contentType||"—")}</div>`+
    `</div>`+
    `<div class="dt-sec-title">Response Headers</div>${_kv(r.resHeaders)}`+
    `<div class="dt-sec-title">Request Headers</div>${_kv(r.reqHeaders)}`;
}
$("#reqSearch").oninput=renderReqList;
$("#reqClear").onclick=()=>{ reqLog=[]; selReqId=null; $("#reqCount").textContent=""; renderReqList(); $("#reqDetail").innerHTML='<div class="dt-empty">Select a request to see details.</div>'; };

/* settings page */
$("#setEngine").innerHTML=Object.entries(ENGINE_NAMES).map(([k,n])=>`<option value="${k}">${esc(n)}</option>`).join("");
$("#setEngine").onchange=e=>{ S.settings.engine=e.target.value; save(); pickEngine(); };
$("#setAutofill").onchange=e=>{ S.settings.autofill=e.target.checked; save(); };
$("#setAdblock").onchange=e=>{ S.settings.adblock=e.target.checked; save(); syncAdblock(); };
$("#setAdblockExtra").onchange=e=>{ S.settings.adblockExtra=e.target.value.trim(); save(); syncAdblock(); };
$("#setSearch").innerHTML=Object.entries(SEARCH_ENGINES).map(([k,[n]])=>`<option value="${k}">${esc(n)}</option>`).join("");
$("#setSearch").onchange=e=>{ S.settings.search=e.target.value; updatePlaceholders(); save(); };
/* fancy dropdowns: a styled button + menu over each hidden <select> */
const CHEV='<svg class="fsel-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
const TICK='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
function fancySelect(sel){
  if (sel._fs) return;
  const w=document.createElement("div"); w.className="fsel"; sel.before(w); w.appendChild(sel);
  const btn=document.createElement("button"); btn.type="button"; btn.className="fsel-btn";
  btn.setAttribute("aria-haspopup","listbox"); btn.setAttribute("aria-expanded","false");
  const menu=document.createElement("div"); menu.className="fsel-menu"; menu.setAttribute("role","listbox");
  w.append(btn,menu);
  let hl=-1;
  const opts=()=>[...sel.options];
  const refresh=()=>{
    const cur=sel.options[sel.selectedIndex];
    btn.innerHTML=`<span>${esc(cur?cur.text:"")}</span>${CHEV}`;
    menu.innerHTML=opts().map((o,i)=>`<div class="fsel-opt${i===hl?" hl":""}" role="option" data-i="${i}" aria-selected="${o.selected}"><span>${esc(o.text)}</span>${TICK}</div>`).join("");
  };
  const open=()=>{
    document.querySelectorAll(".fsel.open").forEach(x=>x!==w&&x._close());
    hl=sel.selectedIndex; refresh();
    const r=btn.getBoundingClientRect();
    w.classList.toggle("up", window.innerHeight-r.bottom < Math.min(290, 40+opts().length*36) && r.top > window.innerHeight-r.bottom);
    w.classList.add("open"); btn.setAttribute("aria-expanded","true");
  };
  const close=()=>{ w.classList.remove("open"); btn.setAttribute("aria-expanded","false"); };
  const choose=i=>{
    if (i<0||i>=sel.options.length) return;
    const changed=sel.selectedIndex!==i;
    sel.selectedIndex=i; close(); refresh(); btn.focus();
    if (changed) sel.dispatchEvent(new Event("change",{bubbles:true}));
  };
  btn.onclick=()=>w.classList.contains("open")?close():open();
  menu.onmousedown=e=>e.preventDefault();
  menu.onclick=e=>{ const o=e.target.closest(".fsel-opt"); if(o) choose(+o.dataset.i); };
  btn.onkeydown=e=>{
    const isOpen=w.classList.contains("open"), n=sel.options.length;
    if (e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault(); if(!isOpen){ open(); return; }
      hl=(hl+(e.key==="ArrowDown"?1:-1)+n)%n; refresh();
      menu.children[hl]?.scrollIntoView({block:"nearest"});
    } else if ((e.key==="Enter"||e.key===" ")&&isOpen){ e.preventDefault(); choose(hl); }
    else if (e.key==="Escape"&&isOpen){ e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key==="Tab") close();
  };
  w._close=close; sel._fs=refresh; refresh();
}
function refreshSelects(){ document.querySelectorAll("select.lang-select2").forEach(s=>s._fs?s._fs():fancySelect(s)); }
document.addEventListener("mousedown",e=>{ document.querySelectorAll(".fsel.open").forEach(w=>{ if(!w.contains(e.target)) w._close(); }); });
function updatePlaceholders(){
  const ph="Search "+engine()[0]+" or enter URL";
  $("#omnibox").placeholder=ph; const n=$("#_nti"); if(n) n.placeholder=ph;
}
function fillSettings(){
  $("#setWisp").value=S.settings.wisp||"";
  $("#setTransport").value=S.settings.transport||"epoxy";
  $("#setPublicWisp").checked=!!S.settings.publicWisp;
  $("#setPublicWispUrl").value=S.settings.publicWispUrl||"";
  $("#setSearch").value=S.settings.search||"google";
  $("#setEngine").value=S.settings.engine||"auto";
  $("#setAdblock").checked=adblockOn();
  $("#setAutofill").checked=S.settings.autofill!==false;
  $("#setAdblockExtra").value=S.settings.adblockExtra||"";
  $("#setHome").value=S.settings.homepage||"";
  $("#setLogLimit").value=+S.settings.logLimit||200;
  refreshSelects();
  updateWispStatus();
}
$("#setApply").onclick=async()=>{
  S.settings.wisp=$("#setWisp").value.trim();
  S.settings.transport=$("#setTransport").value;
  S.settings.publicWisp=$("#setPublicWisp").checked;
  S.settings.publicWispUrl=$("#setPublicWispUrl").value.trim();
  S.settings.search=$("#setSearch").value; updatePlaceholders();
  S.settings.homepage=$("#setHome").value.trim();
  S.settings.logLimit=Math.max(10,Math.min(1000,+$("#setLogLimit").value||200));
  save();
  $("#wispStatus2").textContent="Reconnecting…"; $("#wispStatus2").classList.remove("ok");
  await initScramjet();
};
$("#setReset").onclick=()=>{ Object.assign(S.settings,{wisp:"",transport:"epoxy",publicWisp:false,publicWispUrl:"",search:"google",engine:"auto",adblock:true,adblockExtra:"",homepage:"",logLimit:200}); save(); syncAdblock(); fillSettings(); updatePlaceholders(); pickEngine(); };

/* ---- CODE EDITOR (DevSpace-style) ---- */
const FE_COLORS={html:"#e34c26",htm:"#e34c26",css:"#264de4",js:"#f7df1e",mjs:"#f7df1e",json:"#6ee7b7",ts:"#3178c6",jsx:"#61dafb",tsx:"#3178c6",py:"#3572a5",md:"#88aa99",svg:"#ff9800",txt:"#9aa"};
const feExt=n=>{ const p=String(n).split("."); return p.length>1?p[p.length-1].toLowerCase():"txt"; };
const feColor=n=>FE_COLORS[feExt(n)]||"#9aa";
const curFile=()=>S.files.find(f=>f.id===S.activeFileId);
let _feErr=0, _feAuto, _feRan=false;

function renderFileList(){
  const list=$("#feFileList"); if(!list) return; list.innerHTML="";
  S.files.forEach(f=>{
    const d=document.createElement("div"); d.className="fe-file"+(f.id===S.activeFileId?" active":"");
    d.innerHTML=`<span class="fe-file-dot" style="background:${feColor(f.name)}"></span><span class="fe-file-name">${esc(f.name)}</span><span class="fe-file-del"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></span>`;
    d.onclick=()=>openFile(f.id);
    d.querySelector(".fe-file-del").onclick=e=>{ e.stopPropagation(); delFile(f.id); };
    list.appendChild(d);
  });
}
function renderFileTabs(){
  const bar=$("#feTabs"); if(!bar) return; bar.innerHTML="";
  S.files.forEach(f=>{
    const d=document.createElement("div"); d.className="fe-tab"+(f.id===S.activeFileId?" active":"");
    d.innerHTML=`<span class="fe-tab-dot" style="background:${feColor(f.name)}"></span><span>${esc(f.name)}</span>`;
    d.onclick=()=>openFile(f.id);
    bar.appendChild(d);
  });
}
function renderEditor(){ const f=curFile(); if(!f) return; $("#feEditor").value=f.content||""; updateLines(); }
function stashCurrent(){ const f=curFile(), ta=$("#feEditor"); if(f&&ta) f.content=ta.value; }
function openFile(id){ stashCurrent(); S.activeFileId=id; renderFileList(); renderFileTabs(); renderEditor(); save(); if($("#autorunToggle").checked) runCode(); }
function delFile(id){ if(S.files.length<=1) return; const i=S.files.findIndex(f=>f.id===id); S.files.splice(i,1); if(S.activeFileId===id) S.activeFileId=S.files[Math.max(0,i-1)].id; renderFileList(); renderFileTabs(); renderEditor(); save(); }

function updateLines(){
  const ta=$("#feEditor"), ln=$("#feLines"); if(!ta||!ln) return;
  const n=(ta.value.match(/\n/g)||[]).length+1; let h="";
  for(let i=1;i<=n;i++) h+="<span>"+i+"</span>"; ln.innerHTML=h; ln.scrollTop=ta.scrollTop;
}
$("#feEditor").onscroll=()=>{ $("#feLines").scrollTop=$("#feEditor").scrollTop; };
$("#feEditor").oninput=()=>{ stashCurrent(); updateLines(); save(); if($("#autorunToggle").checked){ clearTimeout(_feAuto); _feAuto=setTimeout(runCode,600); } };
$("#feEditor").onkeydown=e=>{
  if(e.key==="Tab"){ e.preventDefault(); const ta=e.target;
    // execCommand keeps Ctrl+Z working; fall back to a manual insert.
    if(!document.execCommand("insertText",false,"  ")){ const s=ta.selectionStart; ta.value=ta.value.slice(0,s)+"  "+ta.value.slice(ta.selectionEnd); ta.selectionStart=ta.selectionEnd=s+2; ta.dispatchEvent(new Event("input")); } }
  if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){ e.preventDefault(); runCode(); }
};

/* new file */
function showNew(){ $("#feNewRow").classList.remove("hidden"); const i=$("#feNewInp"); i.value=""; i.focus(); }
function hideNew(){ $("#feNewRow").classList.add("hidden"); }
function createFile(){ const inp=$("#feNewInp"), name=inp.value.trim(); if(!name) return;
  if(S.files.some(f=>f.name===name)){ inp.classList.add("shake"); setTimeout(()=>inp.classList.remove("shake"),400); return; }
  const f={id:uid(),name,content:""}; S.files.push(f); hideNew(); S.activeFileId=f.id; renderFileList(); renderFileTabs(); renderEditor(); save(); }
$("#feAddBtn").onclick=showNew;
$("#feCreateBtn").onclick=createFile;
$("#feCancelBtn").onclick=hideNew;
$("#feNewInp").onkeydown=e=>{ if(e.key==="Enter") createFile(); if(e.key==="Escape") hideNew(); };

/* build a combined runnable document from html/css/js files */
// Every .css file is inlined in order and every .js file runs in order, each as
// its own script so error line numbers point at the right line of that file.
function buildDoc(withConsole){
  stashCurrent();
  const hf=S.files.find(f=>["html","htm"].includes(feExt(f.name)));
  const css=S.files.filter(f=>feExt(f.name)==="css").map(f=>f.content||"").join("\n");
  const jsFiles=S.files.filter(f=>["js","mjs"].includes(feExt(f.name)));
  const h=hf?hf.content:"";
  const fix='<style>html,body{height:auto!important;overflow:auto!important}</style>';
  const cap=withConsole?'<scr'+'ipt>(function(){'+
    'function send(m,a){try{parent.postMessage({type:"fe-console",method:m,message:a},"*");}catch(e){}}'+
    'function fmt(x){try{if(x instanceof Error)return x.name+": "+x.message;return typeof x==="object"?JSON.stringify(x,null,2):String(x);}catch(e){return String(x);}}'+
    '["log","warn","error","info","debug"].forEach(function(m){var o=console[m].bind(console);console[m]=function(){send(m,[].slice.call(arguments).map(fmt).join(" "));o.apply(console,arguments);};});'+
    'window.addEventListener("error",function(e){send("error",(e.message||"Error")+(e.filename&&e.filename.indexOf("fe:")===0?" ("+e.filename.slice(3)+":"+e.lineno+")":(e.lineno?" (line "+e.lineno+")":"")));});'+
    'window.addEventListener("unhandledrejection",function(e){send("error","Uncaught (in promise) "+fmt(e.reason));});'+
    '})();</scr'+'ipt>':"";
  // Run each JS file through an indirect eval tagged with its name, so the
  // reported line is relative to that file instead of the combined document.
  const run=jsFiles.map(f=>'<scr'+'ipt>(0,eval)('+JSON.stringify((f.content||"")+"\n//# sourceURL=fe:"+f.name).replace(/<\//g,"<\\/")+');</scr'+'ipt>').join("");
  const head=fix+cap+"<style>"+css+"</style>";
  let doc;
  if(/<html|<!doctype/i.test(h)){
    doc=h;
    doc=/<\/head>/i.test(doc)?doc.replace(/<\/head>/i,head+"</head>"):head+doc;
    doc=/<\/body>/i.test(doc)?doc.replace(/<\/body>/i,run+"</body>"):doc+run;
  } else {
    doc='<!DOCTYPE html><html><head><meta charset="UTF-8">'+head+"</head><body>"+h+run+"</body></html>";
  }
  return doc;
}
function runCode(){
  _feRan=true;
  clearConsole();
  const blob=new Blob([buildDoc(true)],{type:"text/html"}), u=URL.createObjectURL(blob);
  const fr=$("#fePreview"); fr.onload=()=>URL.revokeObjectURL(u); fr.src=u;
}
window.addEventListener("message",e=>{ if(e.source!==$("#fePreview").contentWindow) return; if(e.data&&e.data.type==="fe-console") addConsole(String(e.data.method),String(e.data.message)); });
function addConsole(m,msg){
  const out=$("#feConsole"); const em=out.querySelector(".c-empty"); if(em) em.remove();
  const icons={log:"›",warn:"!",error:"✕",info:"i",debug:"•"};
  const el=document.createElement("div"); el.className="c-line "+(["warn","error","info"].includes(m)?m:"log");
  el.innerHTML=`<span class="c-icon">${icons[m]||"›"}</span><span>${esc(msg)}</span>`;
  out.appendChild(el); out.scrollTop=out.scrollHeight;
  if(m==="error"){ _feErr++; const b=$("#feErrBadge"); b.textContent=_feErr; b.classList.add("show"); }
}
function clearConsole(){ _feErr=0; const b=$("#feErrBadge"); b.classList.remove("show"); b.textContent=""; $("#feConsole").innerHTML='<div class="c-empty">Console output will appear here…</div>'; }
$("#runBtn").onclick=runCode;
$("#feClearConsole").onclick=clearConsole;
$("#autorunToggle").onchange=e=>{ if(e.target.checked) runCode(); };

/* download / save / cloak */
function dlFile(content,name,mime){ const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([content],{type:mime||"text/plain"})); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),120); }
$("#dlBtn").onclick=()=>{ stashCurrent(); const map={html:"text/html",css:"text/css",js:"application/javascript",json:"application/json"};
  S.files.forEach((f,i)=>setTimeout(()=>dlFile(f.content||"",f.name.split("/").pop(),map[feExt(f.name)]||"text/plain"),i*250)); };
$("#saveAppBtn").onclick=()=>dlFile(buildDoc(false),"project.html","text/html");
$("#cloakCodeBtn").onclick=()=>{ const w=window.open("about:blank","_blank"); if(!w){ uiAlert("Allow popups"); return; } w.document.open(); w.document.write(buildDoc(false)); w.document.close(); };


/* In-page dialogs. Native alert/prompt/confirm freeze the page, which breaks
   Scramjet's link to its service worker, so Universe never uses them. */
function uiDialog({title,msg,value,placeholder,ok="OK",cancel="Cancel",danger=false,input=false}){
  return new Promise(res=>{
    const o=document.createElement("div"); o.className="overlay ui-dialog";
    o.innerHTML=`<div class="theme-box" style="width:min(380px,92vw)"><div class="theme-box-head"><h3>${esc(title||"")}</h3></div>
      ${msg?`<div class="cloak-desc" style="margin-bottom:12px">${esc(msg)}</div>`:""}
      ${input?`<input class="modal-input" style="margin-bottom:12px" spellcheck="false" autocomplete="off">`:""}
      <div class="modal-btns" style="justify-content:flex-end">${cancel?`<button class="ghost-btn" data-a="no">${esc(cancel)}</button>`:""}<button class="run-btn${danger?" danger":""}" data-a="ok">${esc(ok)}</button></div></div>`;
    document.body.appendChild(o);
    const inp=o.querySelector("input"); if(inp){ inp.value=value||""; inp.placeholder=placeholder||""; }
    const done=v=>{ o.remove(); res(v); };
    o.querySelector('[data-a=ok]').onclick=()=>done(inp?inp.value:true);
    const no=o.querySelector('[data-a=no]'); if(no) no.onclick=()=>done(null);
    o.onclick=e=>{ if(e.target===o) done(null); };
    o.onkeydown=e=>{ e.stopPropagation(); if(e.key==="Escape") done(null); if(e.key==="Enter") done(inp?inp.value:true); };
    setTimeout(()=>{ if(inp){ inp.focus(); inp.select(); } else o.querySelector('[data-a=ok]').focus(); },20);
  });
}
const uiPrompt=(title,value,placeholder)=>uiDialog({title,value,placeholder,input:true,ok:"Save"});
const uiConfirm=(title,msg,ok="Delete")=>uiDialog({title,msg,ok,danger:true});
const uiAlert=(title,msg)=>uiDialog({title,msg,cancel:null});
/* ================================================================
   WORKSPACES · TREE TABS · SPLIT VIEW · BOOKMARKS · PASSWORDS · INSPECT
   ================================================================ */
const WS_COLORS=["#8a7cff","#5bc8ff","#7dffb0","#ffd166","#ff8a5c","#ff6bdc"];
function ensureWs(){
  if(!Array.isArray(S.workspaces)||!S.workspaces.length) S.workspaces=[{id:"ws1",name:"Personal",color:WS_COLORS[0]}];
  if(!S.workspaces.some(w=>w.id===S.activeWs)) S.activeWs=S.workspaces[0].id;
  S.wsActive=S.wsActive||{};
  S.tabs.forEach(t=>{ if(!S.workspaces.some(w=>w.id===t.ws)) t.ws=S.activeWs; });
  if(S.split && !(Array.isArray(S.split.ids) && S.split.ids.length>=2 && S.split.ids.every(id=>S.tabs.some(t=>t.id===id)))) S.split=null;
}
function wsTabs(ws){ ws=ws||S.activeWs; return S.tabs.filter(t=>t.ws===ws); }
const curWs=()=>S.workspaces.find(w=>w.id===S.activeWs)||S.workspaces[0];
function switchWs(id){
  if(id===S.activeWs||!S.workspaces.some(w=>w.id===id)) return;
  S.wsActive[S.activeWs]=S.activeId; S.activeWs=id;
  if(S.split && !S.split.ids.every(x=>S.tabs.find(t=>t.id===x)?.ws===id)) S.split=null;
  const L=wsTabs(); S.activeId=(L.find(t=>t.id===S.wsActive[id])||L[0])?.id;
  if(!S.activeId){ const t=mkTab(S.settings.homepage||"",{silent:true}); S.activeId=t.id; }
  closeCtx(); renderAll(); save(); updateKeyBtn();
}
function newWorkspace(name){
  name=(name||"").trim()||"Workspace "+(S.workspaces.length+1);
  const w={id:"ws"+uid(),name:name.slice(0,30),color:WS_COLORS[S.workspaces.length%WS_COLORS.length]};
  S.workspaces.push(w); switchWs(w.id); return w;
}
function deleteWorkspace(id){
  if(S.workspaces.length<2) return;
  wsTabs(id).forEach(t=>t.frame?.remove());
  S.tabs=S.tabs.filter(t=>t.ws!==id);
  S.workspaces=S.workspaces.filter(w=>w.id!==id); delete S.wsActive[id];
  if(S.activeWs===id){ S.activeWs=null; switchWs(S.workspaces[0].id); } else { renderAll(); save(); }
}
function renderWs(){
  const b=$("#wsSwitch"); if(!b) return;
  const w=curWs();
  b.innerHTML=`<span class="ws-dot" style="background:${esc(w.color)}"></span><span class="ws-name">${esc(w.name)}</span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>`;
}
$("#wsSwitch").onclick=e=>{
  e.stopPropagation();
  const r=$("#wsSwitch").getBoundingClientRect();
  const items=S.workspaces.map(w=>({html:`<span class="ws-dot" style="background:${esc(w.color)}"></span><span>${esc(w.name)}</span><small>${wsTabs(w.id).length}</small>${w.id===S.activeWs?'<em>✓</em>':""}`,
    r:()=>switchWs(w.id),
    tools:[{t:"Rename",i:"✎",r:async()=>{ const n=await uiPrompt("Rename workspace",w.name); if(n&&n.trim()){ w.name=n.trim().slice(0,30); renderWs(); save(); } }},
           ...(S.workspaces.length>1?[{t:"Delete workspace and its tabs",i:"✕",r:async()=>{ if(await uiConfirm(`Delete "${w.name}"?`,`This closes its ${wsTabs(w.id).length} tab(s).`)) deleteWorkspace(w.id); }}]:[])]}));
  items.push("-",{l:"+ New workspace",r:async()=>{ const n=await uiPrompt("New workspace","Workspace "+(S.workspaces.length+1),"Name"); if(n!==null) newWorkspace(n); }});
  ctxMenu(r.left,r.bottom+4,items,"ws-menu");
};

/* tree-style tabs: [{t, depth, kids}] in display order, skipping collapsed branches */
function treeOrder(list){
  const ids=new Set(list.map(t=>t.id)), kids={}, roots=[];
  list.forEach(t=>{ const p=t.parentId&&ids.has(t.parentId)&&t.parentId!==t.id?t.parentId:null; (p?(kids[p]=kids[p]||[]):roots).push(t); });
  const out=[], seen=new Set();
  const walk=(t,d,hidden)=>{ if(seen.has(t.id)) return; seen.add(t.id); const k=kids[t.id]||[];
    if(!hidden) out.push({t,depth:Math.min(d,6),kids:k.length}); k.forEach(c=>walk(c,d+1,hidden||t.collapsed)); };
  roots.forEach(t=>walk(t,0,false));
  list.forEach(t=>{ if(!seen.has(t.id)) out.push({t,depth:0,kids:0}); });   // safety for broken parent links
  return out;
}
function setLayout(v){ S.settings.tabLayout=v==="vertical"?"vertical":"horizontal"; applyTheme(); renderTabsList(); save(); }
$("#layoutBtn").onclick=()=>setLayout(S.settings.tabLayout==="vertical"?"horizontal":"vertical");

/* context menus */
let _ctx=null;
function closeCtx(){ if(_ctx){ _ctx.remove(); _ctx=null; } }
function ctxMenu(x,y,items,cls){
  closeCtx();
  const m=document.createElement("div"); m.className="ctx-menu"+(cls?" "+cls:"");
  items.forEach(it=>{
    if(it==="-"){ m.appendChild(Object.assign(document.createElement("div"),{className:"ctx-sep"})); return; }
    const d=document.createElement("div"); d.className="ctx-item"+(it.danger?" danger":"")+(it.disabled?" disabled":"");
    d.innerHTML=it.html||esc(it.l);
    (it.tools||[]).forEach(tl=>{ const b=document.createElement("button"); b.className="ctx-tool"; b.title=tl.t; b.textContent=tl.i;
      b.onclick=e=>{ e.stopPropagation(); closeCtx(); tl.r(); }; d.appendChild(b); });
    if(!it.disabled) d.onclick=()=>{ closeCtx(); it.r(); };
    m.appendChild(d);
  });
  document.body.appendChild(m); _ctx=m;
  const r=m.getBoundingClientRect();
  m.style.left=Math.max(6,Math.min(x,innerWidth-r.width-6))+"px";
  m.style.top=Math.max(6,(y+r.height>innerHeight-6)?y-r.height:y)+"px";
}
document.addEventListener("mousedown",e=>{ if(_ctx&&!_ctx.contains(e.target)) closeCtx(); });
window.addEventListener("blur",()=>closeCtx());

function tabMenu(t,x,y){
  const others=S.workspaces.filter(w=>w.id!==t.ws);
  const cur=curTab();
  ctxMenu(x,y,[
    {l:"New tab",r:()=>mkTab(S.settings.homepage||"")},
    {l:"New child tab",r:()=>{ const c=mkTab("",{parentId:t.id}); }},
    {l:"Duplicate",disabled:!t.url,r:()=>mkTab(t.url,{parentId:t.id})},
    {l:"Reload",disabled:!t.url,r:()=>{ switchTab(t.id); $("#reloadBtn").click(); }},
    "-",
    ...(S.split&&S.split.ids.includes(t.id)?[{l:"Remove from split view",r:()=>unsplitTab(t.id)}]
      :[{l:cur&&cur.id!==t.id?"Open in split view with current tab":"Open in split view",r:()=>splitWith(t.id)}]),
    ...others.map(w=>({html:`Move to <span class="ws-dot" style="background:${esc(w.color)}"></span> ${esc(w.name)}`,r:()=>moveTabToWs(t.id,w.id)})),
    {l:"Move to new workspace",r:async()=>{ const n=await uiPrompt("New workspace","Workspace "+(S.workspaces.length+1),"Name"); if(n===null) return;
      const w={id:"ws"+uid(),name:(n.trim()||"Workspace").slice(0,30),color:WS_COLORS[S.workspaces.length%WS_COLORS.length]}; S.workspaces.push(w); moveTabToWs(t.id,w.id); switchWs(w.id); }},
    "-",
    {l:"Close other tabs",disabled:wsTabs().length<2,r:()=>wsTabs().filter(o=>o.id!==t.id).forEach(o=>closeTab(o.id))},
    {l:"Close tab",danger:true,r:()=>closeTab(t.id)},
  ]);
}
function moveTabToWs(id,ws){
  const t=S.tabs.find(x=>x.id===id); if(!t) return;
  S.tabs.forEach(c=>{ if(c.parentId===id) c.parentId=t.parentId||null; });
  t.parentId=null; t.ws=ws;
  if(S.split&&S.split.ids.includes(id)) unsplitTab(id,true);
  if(S.activeId===id){ const L=wsTabs(); if(L.length) S.activeId=L[0].id; else { const n=mkTab("",{silent:true}); S.activeId=n.id; } }
  renderAll(); save();
}

/* split view: S.split = { ids:[tab ids], sizes:[fractions] } */
function splitShown(){ const sp=S.split; return sp && sp.ids.includes(S.activeId) && sp.ids.length>=2 ? sp : null; }
function splitWith(id){
  const cur=curTab(); if(!cur) return;
  let ids=S.split&&S.split.ids.includes(cur.id)?[...S.split.ids]:[cur.id];
  if(id===cur.id){ const n=mkTab("",{silent:true}); id=n.id; }
  if(ids.includes(id)) return;
  if(ids.length>=4){ uiAlert("Split view holds up to 4 pages."); return; }
  ids.push(id); S.split={ids,sizes:ids.map(()=>1/ids.length)}; S.activeId=id;
  renderAll(); save();
}
function unsplitTab(id,quiet){
  if(!S.split) return;
  const i=S.split.ids.indexOf(id); if(i<0) return;
  S.split.ids.splice(i,1); S.split.sizes.splice(i,1);
  if(S.split.ids.length<2) S.split=null; else { const tot=S.split.sizes.reduce((a,b)=>a+b,0); S.split.sizes=S.split.sizes.map(s=>s/tot); }
  if(!quiet){ renderAll(); save(); }
}
$("#splitBtn").onclick=e=>{
  const r=$("#splitBtn").getBoundingClientRect(), sp=splitShown(), cur=curTab();
  const others=wsTabs().filter(t=>t.id!==S.activeId&&!(sp&&sp.ids.includes(t.id)));
  ctxMenu(r.left-150,r.bottom+4,[
    {l:sp?"Add a new tab pane":"Split with a new tab",disabled:!!sp&&sp.ids.length>=4,r:()=>splitWith(cur.id)},
    ...others.slice(0,8).map(t=>({l:(sp?"Add: ":"Split with: ")+t.title,disabled:!!sp&&sp.ids.length>=4,r:()=>splitWith(t.id)})),
    ...(sp?["-",{l:"Equal sizes",r:()=>{ sp.sizes=sp.ids.map(()=>1/sp.ids.length); renderViewport(); save(); }},
             {l:"Remove this page from split",r:()=>unsplitTab(S.activeId)},
             {l:"Exit split view",danger:true,r:()=>{ S.split=null; renderAll(); save(); }}]:[]),
  ]);
};
function addGutter(i,x){
  const g=document.createElement("div"); g.className="split-gutter"; g.style.left=`calc(${x*100}% - 3px)`;
  g.onpointerdown=e=>{
    e.preventDefault(); const sp=S.split, vp=$("#viewport"), box=vp.getBoundingClientRect();
    const shield=document.createElement("div"); shield.className="split-shield"; vp.appendChild(shield);
    const start=sp.sizes.slice(0,i).reduce((a,b)=>a+b,0), pair=sp.sizes[i]+sp.sizes[i+1];
    const move=ev=>{ const f=(ev.clientX-box.left)/box.width; const a=Math.max(.12,Math.min(pair-.12,f-start)); sp.sizes[i]=a; sp.sizes[i+1]=pair-a; renderViewport(); };
    const up=()=>{ removeEventListener("pointermove",move); removeEventListener("pointerup",up); shield.remove(); save(); };
    addEventListener("pointermove",move); addEventListener("pointerup",up);
  };
  $("#viewport").appendChild(g);
}
function markFocus(){
  document.querySelectorAll(".pane-focus").forEach(e=>e.classList.remove("pane-focus"));
  if(!splitShown()) return;
  const t=curTab(); if(t?.frame&&t.kind!=="newtab") t.frame.classList.add("pane-focus");
}
// Clicking into a split pane's page moves focus to it (the iframe takes focus, the window blurs).
window.addEventListener("blur",()=>setTimeout(()=>{
  const a=document.activeElement; if(!a||a.tagName!=="IFRAME") return;
  const t=S.tabs.find(x=>x.frame===a);
  if(t&&splitShown()&&S.split.ids.includes(t.id)&&S.activeId!==t.id){ S.activeId=t.id; renderTabsList(); markFocus(); $("#omnibox").value=t.url||""; star(); }
},0));

/* real address of proxied pages */
function rhUnshuffle(str){
  const dict=_rhSession&&_rhSession.dict;
  if(!str.startsWith("_rhs")) return str; if(!dict) return null;
  str=str.slice(4); const mod=(n,m)=>((n%m)+m)%m; let out="";
  for(let i=0;i<str.length;i++){ const c=str[i], idx=dict.indexOf(c);
    if(c==="%"&&str.length-i>=3){ out+=c+str[++i]+str[++i]; } else if(idx===-1) out+=c; else out+=RH_BASE[mod(idx-i,RH_BASE.length)]; }
  return out;
}
function decodeProxied(href){
  let u; try{ u=new URL(href,location.href); }catch{ return null; }
  if(u.origin!==location.origin) return /^https?:$/.test(u.protocol)?u.href:null;
  const p=u.pathname+u.search+u.hash;
  try{
    let m=p.match(/^\/~\/sj\/[^/]+\/[^/]+\/(.+)$/); if(m) return decodeURIComponent(m[1]);
    if(window.__uv$config&&u.pathname.startsWith(__uv$config.prefix)) return __uv$config.decodeUrl(u.pathname.slice(__uv$config.prefix.length));
    m=p.match(/^\/proxy\/([^/?#]+)/); if(m) return decodeURIComponent(escape(atob(m[1].replace(/-/g,"+").replace(/_/g,"/"))));
    m=p.match(/^\/([a-z0-9]{32})[^/]*\/(.+)$/i); if(m) return rhUnshuffle(m[2]);
  }catch{}
  return null;
}
const hostOf=u=>{ try{ return new URL(u).hostname.toLowerCase().replace(/^www\./,""); }catch{ return ""; } };

function onFrameLoad(tab){
  let doc=null; try{ doc=tab.frame.contentDocument; }catch{}
  if(!doc) return;
  let u=null; try{ u=decodeProxied(tab.frame.contentWindow.location.href); }catch{}
  if(u&&/^https?:/.test(u)) tab.url=u;
  try{ const ti=(doc.title||"").trim(); if(ti) tab.title=ti.slice(0,80); }catch{}
  hookFrame(tab,doc);
  if(tab.id===S.activeId){ $("#omnibox").value=tab.url||""; star(); }
  renderTabsList(); save();
  if(!$("#devtools").classList.contains("hidden")&&tab.id===S.activeId&&dtTab==="elements") setTimeout(renderElTree,300);
  autofillTab(tab);
}
function hookFrame(tab,doc){
  if(doc.__universeHooked) return; doc.__universeHooked=true;
  const win=doc.defaultView;
  // Tree tabs: Ctrl/middle-click and target=_blank links open as child tabs.
  const linkOpen=e=>{
    const a=e.target&&e.target.closest&&e.target.closest("a[href]"); if(!a) return;
    const wantsNew=e.button===1||e.ctrlKey||e.metaKey||(a.target&&a.target!=="_self"&&a.target!=="_top"&&a.target!=="_parent");
    if(!wantsNew||(e.type==="click"&&e.button!==0)) return;
    const url=decodeProxied(a.href)||a.href; if(!/^https?:/i.test(url)) return;
    e.preventDefault(); e.stopPropagation();
    const c=mkTab(url,{parentId:tab.id,silent:true}); if(!(e.ctrlKey||e.metaKey||e.button===1)) S.activeId=c.id;
    renderAll(); save();
  };
  doc.addEventListener("click",linkOpen,true);
  doc.addEventListener("auxclick",linkOpen,true);
  // Password capture
  const grab=()=>{ try{ captureLogin(tab,doc); }catch{} };
  doc.addEventListener("submit",grab,true);
  doc.addEventListener("keydown",e=>{ if(e.key==="Enter"&&e.target&&e.target.type==="password") grab(); },true);
  doc.addEventListener("click",e=>{ const b=e.target&&e.target.closest&&e.target.closest('button,input[type=submit],[role=button]'); if(b&&doc.querySelector("input[type=password]")) grab(); },true);
  // Console capture
  try{
    ["log","info","warn","error","debug"].forEach(k=>{ const orig=win.console[k];
      win.console[k]=function(...a){ conPush(tab,k,a); return orig.apply(this,a); }; });
    win.addEventListener("error",e=>conPush(tab,"error",[e.message+(e.filename?"  ("+e.filename.split("/").pop()+":"+e.lineno+")":"")]));
    win.addEventListener("unhandledrejection",e=>conPush(tab,"error",["Uncaught (in promise) "+(e.reason&&e.reason.message||e.reason)]));
  }catch{}
}

/* ---- BOOKMARKS ---- */
function bookmarkMenu(b,x,y){
  ctxMenu(x,y,[
    {l:"Open",r:()=>go(b.url)},{l:"Open in new tab",r:()=>mkTab(b.url)},
    {l:"Open in split view",r:()=>{ const t=mkTab(b.url,{silent:true}); splitWith(t.id); }},
    "-",{l:"Edit…",r:()=>{ openBookmarks(); editBookmark(b); }},
    {l:"Delete",danger:true,r:()=>{ S.bookmarks=S.bookmarks.filter(x=>x!==b); renderBookmarks(); star(); save(); }},
  ]);
}
let _bmEdit=null, _bmDrag=null;
function openBookmarks(){ $("#bmPanel").classList.remove("hidden"); $("#bmSearch").value=""; _bmEdit=null; renderBmList(); setTimeout(()=>$("#bmSearch").focus(),30); }
function editBookmark(b){ _bmEdit=b; renderBmList(); }
function renderBmList(){
  const q=$("#bmSearch").value.toLowerCase().trim(), box=$("#bmList");
  const list=S.bookmarks.filter(b=>!q||(b.title||"").toLowerCase().includes(q)||b.url.toLowerCase().includes(q));
  if(!list.length){ box.innerHTML=`<div class="dt-empty" style="padding:18px">${S.bookmarks.length?"No matches.":"No bookmarks yet. Press the ☆ in the address bar or “Add this page”."}</div>`; return; }
  box.innerHTML="";
  list.forEach(b=>{
    const row=document.createElement("div"); row.className="pm-row";
    if(b===_bmEdit){
      row.classList.add("editing");
      row.innerHTML=`<input class="modal-input" data-f="title" placeholder="Name"><input class="modal-input" data-f="url" placeholder="https://"><div class="pm-acts"><button class="run-btn" data-a="ok">Save</button><button class="ghost-btn" data-a="no">Cancel</button></div>`;
      row.querySelector('[data-f=title]').value=b.title||""; row.querySelector('[data-f=url]').value=b.url;
      const ok=()=>{ const u=resolve(row.querySelector('[data-f=url]').value); if(!u) return; b.url=u; b.title=row.querySelector('[data-f=title]').value.trim()||hostOf(u); _bmEdit=null; renderBmList(); renderBookmarks(); star(); save(); };
      row.querySelector('[data-a=ok]').onclick=ok; row.querySelector('[data-a=no]').onclick=()=>{ _bmEdit=null; renderBmList(); };
      row.querySelectorAll("input").forEach(i=>i.onkeydown=e=>{ if(e.key==="Enter") ok(); });
      box.appendChild(row); setTimeout(()=>row.querySelector("input").focus(),10); return;
    }
    row.draggable=!q;
    row.innerHTML=`<span class="pm-fav"><img src="${esc(favicon(b.url))}" alt="" onerror="this.remove()"></span><div class="pm-main"><div class="pm-t">${esc(b.title||b.url)}</div><div class="pm-s">${esc(b.url)}</div></div>
      <div class="pm-acts"><button class="pm-btn" data-a="new" title="Open in new tab">↗</button><button class="pm-btn" data-a="edit" title="Edit">✎</button><button class="pm-btn danger" data-a="del" title="Delete">✕</button></div>`;
    row.querySelector(".pm-main").onclick=()=>{ $("#bmPanel").classList.add("hidden"); go(b.url); };
    row.querySelector('[data-a=new]').onclick=()=>{ $("#bmPanel").classList.add("hidden"); mkTab(b.url); };
    row.querySelector('[data-a=edit]').onclick=()=>editBookmark(b);
    row.querySelector('[data-a=del]').onclick=()=>{ S.bookmarks=S.bookmarks.filter(x=>x!==b); renderBmList(); renderBookmarks(); star(); save(); };
    row.ondragstart=()=>{ _bmDrag=b; row.classList.add("dragging"); };
    row.ondragend=()=>{ _bmDrag=null; renderBmList(); renderBookmarks(); save(); };
    row.ondragover=e=>{ e.preventDefault(); if(!_bmDrag||_bmDrag===b) return;
      const from=S.bookmarks.indexOf(_bmDrag), to=S.bookmarks.indexOf(b); S.bookmarks.splice(from,1); S.bookmarks.splice(to,0,_bmDrag);
      const rows=[...box.children], dr=rows.find(r=>r.classList.contains("dragging")); if(dr) (from<to?row.after(dr):row.before(dr)); };
    box.appendChild(row);
  });
}
$("#bmSearch").oninput=renderBmList;
$("#bmAddCur").onclick=()=>{ const t=curTab(); if(!t?.url) return; if(!S.bookmarks.some(b=>b.url===t.url)) S.bookmarks.unshift({url:t.url,title:t.title}); renderBmList(); renderBookmarks(); star(); save(); };
$("#bookmarksBtn").onclick=openBookmarks;
$("#closeBmPanel").onclick=()=>$("#bmPanel").classList.add("hidden");
$("#bmPanel").onclick=e=>{ if(e.target.id==="bmPanel") $("#bmPanel").classList.add("hidden"); };

/* ---- PASSWORDS ----
   Logins are encrypted in this browser (localStorage) with AES-GCM, using a key
   derived from your master password (PBKDF2, 310k rounds). They are never sent
   to the Universe server, and there is no way to recover them without it. */
const VAULT_KEY="universe-vault";
const PW={key:null,items:null,show:new Set(),edit:null,q:"",pending:null};
const b64e=buf=>btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64d=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const vaultMeta=()=>{ try{ return JSON.parse(localStorage.getItem(VAULT_KEY)); }catch{ return null; } };
const pwUnlocked=()=>!!PW.key;
async function pwDerive(pass,salt){
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(pass),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:310000,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function pwPersist(){
  const v=vaultMeta(); const iv=crypto.getRandomValues(new Uint8Array(12));
  const ct=await crypto.subtle.encrypt({name:"AES-GCM",iv},PW.key,new TextEncoder().encode(JSON.stringify(PW.items)));
  v.iv=b64e(iv); v.data=b64e(ct); localStorage.setItem(VAULT_KEY,JSON.stringify(v));
}
async function pwCreate(pass){
  const salt=crypto.getRandomValues(new Uint8Array(16));
  localStorage.setItem(VAULT_KEY,JSON.stringify({v:1,salt:b64e(salt)}));
  PW.key=await pwDerive(pass,salt); PW.items=[]; await pwPersist();
}
async function pwUnlock(pass){
  const v=vaultMeta(); const key=await pwDerive(pass,b64d(v.salt));
  const pt=await crypto.subtle.decrypt({name:"AES-GCM",iv:b64d(v.iv)},key,b64d(v.data));   // throws on a wrong password
  PW.key=key; PW.items=JSON.parse(new TextDecoder().decode(pt));
}
function pwLock(){ PW.key=null; PW.items=null; PW.show.clear(); PW.edit=null; renderPw(); updateKeyBtn(); }
let _pwIdle; function pwTouch(){ clearTimeout(_pwIdle); _pwIdle=setTimeout(()=>{ if(pwUnlocked()) pwLock(); },30*60*1000); }   // auto-lock after 30 min
function genPassword(len=20,o={upper:true,lower:true,digits:true,symbols:true}){
  const sets=[o.lower&&"abcdefghijkmnopqrstuvwxyz",o.upper&&"ABCDEFGHJKLMNPQRSTUVWXYZ",o.digits&&"23456789",o.symbols&&"!@#$%^&*-_=+?"].filter(Boolean);
  if(!sets.length) sets.push("abcdefghijkmnopqrstuvwxyz");
  const all=sets.join("");
  const rnd=n=>{ const lim=Math.floor(4294967296/n)*n, a=new Uint32Array(1); do crypto.getRandomValues(a); while(a[0]>=lim); return a[0]%n; };
  const out=sets.map(s=>s[rnd(s.length)]);                   // at least one of each kind
  while(out.length<len) out.push(all[rnd(all.length)]);
  for(let i=out.length-1;i>0;i--){ const j=rnd(i+1); [out[i],out[j]]=[out[j],out[i]]; }
  return out.join("");
}
function pwStrength(p){ let s=0; if(p.length>=12) s++; if(p.length>=16) s++; if(/[a-z]/.test(p)&&/[A-Z]/.test(p)) s++; if(/\d/.test(p)) s++; if(/[^A-Za-z0-9]/.test(p)) s++; return ["Very weak","Weak","Okay","Good","Strong","Very strong"][s]; }
const siteMatch=(saved,host)=>{ saved=saved.toLowerCase().replace(/^www\./,""); return !!host&&(host===saved||host.endsWith("."+saved)||saved.endsWith("."+host)); };
const loginsFor=host=>pwUnlocked()?PW.items.filter(i=>siteMatch(i.site,host)):[];
async function copyText(s,btn){ try{ await navigator.clipboard.writeText(s); }catch{ const ta=document.createElement("textarea"); ta.value=s; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
  if(btn){ const o=btn.textContent; btn.textContent="✓"; setTimeout(()=>btn.textContent=o,900); } }

const GEN={len:20,upper:true,lower:true,digits:true,symbols:true,val:""};
function openPasswords(prefill){ $("#pwPanel").classList.remove("hidden"); if(prefill) PW.edit=prefill; renderPw(); }
function renderPw(){
  const body=$("#pwBody"); if(!body) return;
  $("#pwLock").classList.toggle("hidden",!pwUnlocked());
  if(!window.isSecureContext||!crypto.subtle){ body.innerHTML=`<div class="cloak-desc">The password manager needs a secure page (https:// or localhost). Open Universe through your tunnel's https link.</div>`; return; }
  const meta=vaultMeta();
  if(!meta||!meta.data){
    body.innerHTML=`<div class="cloak-section"><div class="cloak-title">Create a master password</div>
      <div class="cloak-desc">It encrypts your saved logins in this browser. They never go to the server. <b>If you forget it, the saved passwords can't be recovered.</b></div>
      <input id="pwNew1" type="password" class="modal-input" placeholder="Master password (at least 8 characters)" autocomplete="new-password">
      <input id="pwNew2" type="password" class="modal-input" placeholder="Type it again" autocomplete="new-password">
      <div class="pw-err" id="pwErr"></div><div class="modal-btns"><button id="pwCreateBtn" class="run-btn">Create vault</button></div></div>`;
    const go=async()=>{ const a=$("#pwNew1").value,b=$("#pwNew2").value;
      if(a.length<8) return $("#pwErr").textContent="Use at least 8 characters."; if(a!==b) return $("#pwErr").textContent="The two passwords don't match.";
      $("#pwCreateBtn").disabled=true; await pwCreate(a); pwTouch(); await pwSavePending(); renderPw(); updateKeyBtn(); };
    $("#pwCreateBtn").onclick=go; $("#pwNew2").onkeydown=e=>{ if(e.key==="Enter") go(); };
    setTimeout(()=>$("#pwNew1")?.focus(),30); return;
  }
  if(!pwUnlocked()){
    body.innerHTML=`<div class="cloak-section"><div class="cloak-title">Vault locked</div>
      <input id="pwMaster" type="password" class="modal-input" placeholder="Master password" autocomplete="current-password">
      <div class="pw-err" id="pwErr"></div><div class="modal-btns"><button id="pwUnlockBtn" class="run-btn">Unlock</button>
      <button id="pwReset" class="ghost-btn" style="margin-left:auto">Forgot it? Erase vault</button></div></div>`;
    const go=async()=>{ $("#pwUnlockBtn").disabled=true; try{ await pwUnlock($("#pwMaster").value); pwTouch(); await pwSavePending(); renderPw(); updateKeyBtn(); const t=curTab(); if(t) autofillTab(t,true); }
      catch{ $("#pwErr").textContent="Wrong master password."; $("#pwUnlockBtn").disabled=false; $("#pwMaster").select(); } };
    $("#pwUnlockBtn").onclick=go; $("#pwMaster").onkeydown=e=>{ if(e.key==="Enter") go(); };
    $("#pwReset").onclick=async()=>{ if(await uiConfirm("Erase the password vault?","Every saved password is deleted. This can't be undone.","Erase")){ localStorage.removeItem(VAULT_KEY); renderPw(); updateKeyBtn(); } };
    setTimeout(()=>$("#pwMaster")?.focus(),30); return;
  }
  pwTouch();
  const host=hostOf(curTab()?.url||"");
  const q=PW.q.toLowerCase();
  const list=PW.items.filter(i=>!q||i.site.includes(q)||(i.username||"").toLowerCase().includes(q)).sort((a,b)=>a.site.localeCompare(b.site));
  const ed=PW.edit;
  body.innerHTML=`
    <div class="pm-bar"><input id="pwSearch" class="modal-input" placeholder="Search ${PW.items.length} saved login${PW.items.length===1?"":"s"}" autocomplete="off" spellcheck="false"><button id="pwAdd" class="run-btn">+ Add</button></div>
    ${ed?`<div class="cloak-section pw-form">
      <div class="cloak-title">${ed.id?"Edit login":"Add login"}</div>
      <input id="pwSite" class="modal-input" placeholder="Site, e.g. accounts.google.com" spellcheck="false" autocomplete="off">
      <input id="pwUser" class="modal-input" placeholder="Username or email" spellcheck="false" autocomplete="off">
      <div class="pw-passrow"><input id="pwPass" class="modal-input mono" placeholder="Password" spellcheck="false" autocomplete="off"><button id="pwGenFill" class="ghost-btn" title="Generate a strong password">Generate</button></div>
      <div class="dt-hint" id="pwPassStr"></div>
      <div class="modal-btns"><button id="pwSaveBtn" class="run-btn">Save</button><button id="pwCancel" class="ghost-btn">Cancel</button></div></div>`:""}
    <div class="pm-list" id="pwList">${list.length?"":`<div class="dt-empty" style="padding:18px">${PW.items.length?"No matches.":"No saved logins yet. Log in to a site and Universe will offer to save it, or press + Add."}</div>`}</div>
    <div class="cloak-section pw-gen">
      <div class="cloak-title">Password generator</div>
      <div class="pw-passrow"><input id="genOut" class="modal-input mono" readonly><button id="genCopy" class="ghost-btn">Copy</button><button id="genNew" class="ghost-btn" title="New password">↻</button></div>
      <div class="gen-opts"><label>Length <b id="genLenV">${GEN.len}</b><input type="range" id="genLen" min="8" max="64" value="${GEN.len}"></label>
        ${["upper","lower","digits","symbols"].map(k=>`<label class="dt-check"><input type="checkbox" data-g="${k}" ${GEN[k]?"checked":""}> ${({upper:"A-Z",lower:"a-z",digits:"0-9",symbols:"!@#"})[k]}</label>`).join("")}</div>
    </div>`;
  const s=$("#pwSearch"); s.value=PW.q; s.oninput=()=>{ PW.q=s.value; const c=s.selectionStart; renderPw(); const n=$("#pwSearch"); n.focus(); n.setSelectionRange(c,c); };
  $("#pwAdd").onclick=()=>{ PW.edit={site:host,username:"",password:""}; renderPw(); };
  if(ed){
    $("#pwSite").value=ed.site||""; $("#pwUser").value=ed.username||""; $("#pwPass").value=ed.password||"";
    const str=()=>$("#pwPassStr").textContent=$("#pwPass").value?"Strength: "+pwStrength($("#pwPass").value):""; str();
    $("#pwPass").oninput=str;
    $("#pwGenFill").onclick=()=>{ $("#pwPass").value=genPassword(GEN.len,GEN); str(); };
    $("#pwCancel").onclick=()=>{ PW.edit=null; renderPw(); };
    $("#pwSaveBtn").onclick=async()=>{
      const site=hostOf(/^https?:/.test($("#pwSite").value)?$("#pwSite").value:"https://"+$("#pwSite").value.trim()), user=$("#pwUser").value.trim(), pass=$("#pwPass").value;
      if(!site||!pass){ $("#pwPassStr").textContent="Site and password are required."; return; }
      const now=Date.now();
      if(ed.id){ Object.assign(PW.items.find(i=>i.id===ed.id)||{},{site,username:user,password:pass,updated:now}); }
      else PW.items.push({id:uid(),site,username:user,password:pass,created:now,updated:now});
      await pwPersist(); PW.edit=null; renderPw(); updateKeyBtn();
    };
    setTimeout(()=>(ed.site?$("#pwUser"):$("#pwSite")).focus(),30);
  }
  const box=$("#pwList");
  list.forEach(i=>{
    const row=document.createElement("div"); row.className="pm-row";
    const shown=PW.show.has(i.id);
    row.innerHTML=`<span class="pm-fav"><img src="${esc(favicon("https://"+i.site))}" alt="" onerror="this.remove()"></span>
      <div class="pm-main"><div class="pm-t">${esc(i.site)}</div><div class="pm-s">${esc(i.username||"(no username)")} · <span class="mono">${shown?esc(i.password):"••••••••••"}</span></div></div>
      <div class="pm-acts"><button class="pm-btn" data-a="eye" title="${shown?"Hide":"Show"} password">${shown?"◎":"👁"}</button>
      <button class="pm-btn" data-a="cu" title="Copy username">👤</button><button class="pm-btn" data-a="cp" title="Copy password">⧉</button>
      <button class="pm-btn" data-a="edit" title="Edit">✎</button><button class="pm-btn danger" data-a="del" title="Delete">✕</button></div>`;
    row.querySelector('[data-a=eye]').onclick=()=>{ shown?PW.show.delete(i.id):PW.show.add(i.id); renderPw(); };
    row.querySelector('[data-a=cu]').onclick=e=>copyText(i.username||"",e.currentTarget);
    row.querySelector('[data-a=cp]').onclick=e=>copyText(i.password,e.currentTarget);
    row.querySelector('[data-a=edit]').onclick=()=>{ PW.edit={...i}; renderPw(); };
    row.querySelector('[data-a=del]').onclick=async()=>{ if(!await uiConfirm("Delete this login?",`${i.username||"(no username)"} on ${i.site}`)) return; PW.items=PW.items.filter(x=>x.id!==i.id); await pwPersist(); renderPw(); updateKeyBtn(); };
    box.appendChild(row);
  });
  const regen=()=>{ GEN.val=genPassword(GEN.len,GEN); $("#genOut").value=GEN.val; };
  regen();
  $("#genNew").onclick=regen; $("#genCopy").onclick=e=>copyText($("#genOut").value,e.currentTarget);
  $("#genLen").oninput=e=>{ GEN.len=+e.target.value; $("#genLenV").textContent=GEN.len; regen(); };
  body.querySelectorAll("[data-g]").forEach(c=>c.onchange=()=>{ GEN[c.dataset.g]=c.checked; regen(); });
}
$("#passwordsBtn").onclick=()=>openPasswords();
$("#closePwPanel").onclick=()=>$("#pwPanel").classList.add("hidden");
$("#pwPanel").onclick=e=>{ if(e.target.id==="pwPanel") $("#pwPanel").classList.add("hidden"); };
$("#pwLock").onclick=pwLock;

/* autofill */
function loginFields(doc){
  const vis=el=>{ const r=el.getBoundingClientRect(); const cs=doc.defaultView.getComputedStyle(el); return r.width>0&&r.height>0&&cs.visibility!=="hidden"&&cs.display!=="none"&&!el.disabled; };
  const pw=[...doc.querySelectorAll("input[type=password]")].filter(vis)[0]||null;
  const scope=(pw&&pw.form)||doc;
  const texts=[...scope.querySelectorAll('input:not([type]),input[type=text],input[type=email],input[type=tel]')].filter(vis);
  let user=texts.find(i=>/user|email|login|account|identifier/i.test((i.autocomplete||"")+" "+(i.name||"")+" "+(i.id||"")+" "+(i.type||"")));
  if(!user&&pw) user=texts.filter(i=>i.compareDocumentPosition(pw)&4).pop();   // last text field before the password
  if(!user) user=texts[0]||null;
  return {pw,user};
}
function setField(el,val){
  const w=el.ownerDocument.defaultView;
  const setter=Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,"value").set;
  el.focus(); setter.call(el,val);
  el.dispatchEvent(new w.Event("input",{bubbles:true})); el.dispatchEvent(new w.Event("change",{bubbles:true}));
}
function fillLogin(tab,item){
  let doc; try{ doc=tab.frame.contentDocument; }catch{ return false; }
  if(!doc) return false;
  const {pw,user}=loginFields(doc);
  if(!pw&&!user) return false;
  if(user&&item.username) setField(user,item.username);
  if(pw) setField(pw,item.password);
  return true;
}
function autofillTab(tab,force){
  if(!pwUnlocked()||(!force&&S.settings.autofill===false)||!tab.frame) return;
  const L=loginsFor(hostOf(tab.url)); if(L.length!==1) return;
  const attempt=()=>{ try{ const doc=tab.frame.contentDocument; const {pw}=loginFields(doc); if(pw&&!pw.value) fillLogin(tab,L[0]); }catch{} };
  [200,1500,4000].forEach(ms=>setTimeout(attempt,ms));    // sign-in forms often appear late
}
function updateKeyBtn(){
  const b=$("#keyBtn"); if(!b) return; const t=curTab(); const host=hostOf(t?.url||"");
  const n=loginsFor(host).length, locked=!!vaultMeta()?.data&&!pwUnlocked();
  let hasPw=false; try{ hasPw=!!t?.frame?.contentDocument?.querySelector("input[type=password]"); }catch{}
  b.classList.toggle("hidden",!(n||(locked&&hasPw)));
  b.classList.toggle("starred",n>0);
  b.title=n?`Fill a saved password (${n})`:"Unlock passwords to autofill";
}
$("#keyBtn").onclick=e=>{
  const t=curTab(); if(!t) return;
  if(!pwUnlocked()) return openPasswords();
  const L=loginsFor(hostOf(t.url)); if(!L.length) return openPasswords();
  if(L.length===1) return void fillLogin(t,L[0]);
  const r=$("#keyBtn").getBoundingClientRect();
  ctxMenu(r.left-160,r.bottom+4,[...L.map(i=>({l:"Fill: "+(i.username||"(no username)"),r:()=>fillLogin(t,i)})),"-",{l:"Manage passwords…",r:()=>openPasswords()}]);
};

/* save prompt */
function captureLogin(tab,doc){
  const {pw,user}=loginFields(doc); if(!pw||!pw.value) return;
  const host=hostOf(tab.url); if(!host||(S.settings.pwNever||[]).includes(host)) return;
  const cand={site:host,username:user?user.value.trim():"",password:pw.value};
  if(pwUnlocked()){ const ex=PW.items.find(i=>siteMatch(i.site,host)&&i.username===cand.username); if(ex&&ex.password===cand.password) return; }
  PW.pending=cand; setTimeout(showPwBar,600);
}
function showPwBar(){
  const c=PW.pending, bar=$("#pwBar"); if(!c) return;
  const ex=pwUnlocked()&&PW.items.find(i=>siteMatch(i.site,c.site)&&i.username===c.username);
  bar.innerHTML=`<svg viewBox="0 0 24 24"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3M14 9l2 2"/></svg>
    <div><b>${ex?"Update":"Save"} password for ${esc(c.site)}?</b><span>${esc(c.username||"(no username)")}</span></div>
    <button class="run-btn" data-a="save">${ex?"Update":"Save"}</button><button class="ghost-btn" data-a="never">Never for this site</button><button class="icon-btn xs" data-a="x">✕</button>`;
  bar.classList.remove("hidden");
  const hide=()=>{ bar.classList.add("hidden"); PW.pending=null; };
  bar.querySelector('[data-a=save]').onclick=async()=>{ if(!pwUnlocked()){ bar.classList.add("hidden"); openPasswords(); return; } await pwSavePending(); bar.classList.add("hidden"); };
  bar.querySelector('[data-a=never]').onclick=()=>{ S.settings.pwNever=[...(S.settings.pwNever||[]),c.site]; save(); hide(); };
  bar.querySelector('[data-a=x]').onclick=hide;
}
async function pwSavePending(){
  const c=PW.pending; if(!c||!pwUnlocked()) return; PW.pending=null;
  const ex=PW.items.find(i=>siteMatch(i.site,c.site)&&i.username===c.username), now=Date.now();
  if(ex){ ex.password=c.password; ex.updated=now; } else PW.items.push({id:uid(),...c,created:now,updated:now});
  await pwPersist(); updateKeyBtn(); if(!$("#pwPanel").classList.contains("hidden")) renderPw();
}

/* ---- DEVTOOLS: Elements inspector + Console ---- */
function openDevtools(tab){ $("#devtools").classList.remove("hidden"); setDtTab(tab); }
const frameDoc=()=>{ const t=curTab(); try{ return t?.frame&&t.kind!=="newtab"?t.frame.contentDocument:null; }catch{ return null; } };
let elSel=null, elOpen=new WeakSet(), _hl=null, _picking=false;
function nodeLabel(n){
  if(n.nodeType===3) return `<span class="el-text">"${esc(n.textContent.trim().slice(0,80))}${n.textContent.trim().length>80?"…":""}"</span>`;
  if(n.nodeType===8) return `<span class="el-cmt">&lt;!--${esc(n.textContent.slice(0,60))}--&gt;</span>`;
  const attrs=elAttrs(n).slice(0,8).map(a=>{ const v=String(a.value??""); return ` <span class="el-an">${esc(a.name)}</span>${v!==""?`=<span class="el-av">"${esc(v.slice(0,70))}${v.length>70?"…":""}"</span>`:""}`; }).join("");
  return `<span class="el-tag">&lt;${esc(n.tagName.toLowerCase())}</span>${attrs}<span class="el-tag">&gt;</span>`;
}
const elAttrs=n=>[...n.attributes].filter(a=>!/^(scramjet|data-scramjet|__uv|data-hammerhead|hammerhead)/i.test(a.name));
const elKids=n=>[...n.childNodes].filter(c=>c.nodeType===1||(c.nodeType===3&&c.textContent.trim())||c.nodeType===8);
function renderElTree(){
  const box=$("#elTree"), doc=frameDoc();
  if(!doc||!doc.documentElement){ box.innerHTML='<div class="dt-empty" style="padding:14px">Open a site in this tab to inspect it.</div>'; return; }
  if(!elOpen.has(doc.documentElement)){ elOpen.add(doc.documentElement); if(doc.body) elOpen.add(doc.body); }
  box.innerHTML="";
  const ul=document.createElement("div");
  const add=(n,depth,parent)=>{
    const row=document.createElement("div"); row.className="el-row"+(n===elSel?" sel":""); row.style.paddingLeft=(6+depth*14)+"px";
    const kids=n.nodeType===1?elKids(n):[];
    const open=elOpen.has(n);
    row.innerHTML=(kids.length?`<span class="el-tw${open?" open":""}">▸</span>`:'<span class="el-tw"></span>')+nodeLabel(n)+(kids.length&&!open?'<span class="el-more">…</span>':"");
    row._node=n; parent.appendChild(row);
    if(kids.length&&open){ if(kids.length>300) kids.length=300; kids.forEach(k=>add(k,depth+1,parent));
      const close=document.createElement("div"); close.className="el-row el-close"; close.style.paddingLeft=(6+depth*14+14)+"px"; close.innerHTML=`<span class="el-tag">&lt;/${esc(n.tagName.toLowerCase())}&gt;</span>`; parent.appendChild(close); }
  };
  add(doc.documentElement,0,ul);
  box.appendChild(ul);
  box.querySelector(".el-row.sel")?.scrollIntoView({block:"nearest"});
}
$("#elTree").onclick=e=>{
  const row=e.target.closest(".el-row"); if(!row||!row._node) return;
  const n=row._node;
  if(e.target.classList.contains("el-tw")&&n.nodeType===1){ elOpen.has(n)?elOpen.delete(n):elOpen.add(n); renderElTree(); return; }
  selectEl(n);
};
$("#elTree").onmouseover=e=>{ const row=e.target.closest(".el-row"); if(row&&row._node&&row._node.nodeType===1) highlight(row._node); };
$("#elTree").onmouseleave=()=>clearHighlight();
function selectEl(n,reveal){
  elSel=n;
  if(reveal) for(let p=n.parentNode;p&&p.nodeType===1;p=p.parentNode) elOpen.add(p);
  renderElTree(); renderElDetail();
  try{ curTab().frame.contentWindow.$0=n; }catch{}
}
function renderElDetail(){
  const n=elSel, box=$("#elDetail");
  if(!n||n.nodeType!==1){ box.innerHTML=n?`<div class="dt-section"><pre class="el-pre">${esc(n.textContent)}</pre></div>`:'<div class="dt-empty">Select an element to see its attributes and styles.</div>'; return; }
  const w=n.ownerDocument.defaultView, cs=w.getComputedStyle(n), r=n.getBoundingClientRect();
  const KEYS=["display","position","width","height","margin","padding","color","background-color","font-family","font-size","font-weight","line-height","border","border-radius","z-index","opacity","overflow","flex-direction","justify-content","align-items","gap","grid-template-columns","transform","cursor"];
  box.innerHTML=`
    <div class="dt-section"><div class="dt-sec-title">${esc(n.tagName.toLowerCase())}${n.id?"#"+esc(n.id):""}${[...n.classList].slice(0,4).map(c=>"."+esc(c)).join("")} <span class="dt-hint">${Math.round(r.width)} × ${Math.round(r.height)}</span></div>
      <div class="el-acts"><button class="ghost-btn" data-a="sel">Copy selector</button><button class="ghost-btn" data-a="html">Copy HTML</button><button class="ghost-btn" data-a="hide">Hide element</button><button class="ghost-btn" data-a="del">Delete element</button><button class="ghost-btn" data-a="con">Use in console ($0)</button></div></div>
    <div class="dt-section"><div class="dt-sec-title">Attributes <button class="pm-btn" data-a="addattr" title="Add attribute">+</button></div>
      <div class="el-attrs">${elAttrs(n).map(a=>`<div class="el-attr"><span class="el-an">${esc(a.name)}</span><input value="${esc(String(a.value??""))}" data-attr="${esc(a.name)}" spellcheck="false"></div>`).join("")||'<div class="dt-hint">No attributes</div>'}</div></div>
    <div class="dt-section"><div class="dt-sec-title">Inline style</div><textarea class="el-style" spellcheck="false" placeholder="color: red; padding: 8px;">${esc(n.getAttribute("style")||"")}</textarea></div>
    <div class="dt-section"><div class="dt-sec-title">Computed styles</div><div class="el-computed">${KEYS.map(k=>`<div><span>${k}</span><b>${esc(cs.getPropertyValue(k))}</b></div>`).join("")}</div></div>`;
  box.querySelectorAll("[data-attr]").forEach(inp=>inp.onchange=()=>{ try{ n.setAttribute(inp.dataset.attr,inp.value); renderElTree(); }catch{} });
  box.querySelector(".el-style").oninput=e=>n.setAttribute("style",e.target.value);
  box.querySelector('[data-a=addattr]').onclick=async()=>{ const k=await uiPrompt("Attribute name","","e.g. title"); if(!k) return; const v=await uiPrompt("Value for "+k.trim(),"",""); if(v===null) return; try{ n.setAttribute(k.trim(),v); renderElTree(); renderElDetail(); }catch(err){ uiAlert("Can't add that attribute",err.message); } };
  box.querySelector('[data-a=sel]').onclick=e=>copyText(cssPath(n),e.currentTarget);
  box.querySelector('[data-a=html]').onclick=e=>copyText(n.outerHTML,e.currentTarget);
  box.querySelector('[data-a=hide]').onclick=()=>{ n.style.setProperty("display","none","important"); renderElDetail(); };
  box.querySelector('[data-a=del]').onclick=()=>{ const p=n.parentElement; n.remove(); clearHighlight(); elSel=p; renderElTree(); renderElDetail(); };
  box.querySelector('[data-a=con]').onclick=()=>{ openDevtools("console"); $("#conInput").value="$0"; $("#conInput").focus(); };
}
function cssPath(n){
  const parts=[];
  for(;n&&n.nodeType===1&&n.tagName!=="HTML";n=n.parentElement){
    if(n.id){ parts.unshift("#"+CSS.escape(n.id)); break; }
    let s=n.tagName.toLowerCase(); const p=n.parentElement;
    if(p){ const same=[...p.children].filter(c=>c.tagName===n.tagName); if(same.length>1) s+=`:nth-of-type(${same.indexOf(n)+1})`; }
    parts.unshift(s);
  }
  return parts.join(" > ")||"html";
}
function highlight(n){
  const doc=n.ownerDocument; clearHighlight();
  try{ const r=n.getBoundingClientRect(), d=doc.createElement("div");
    d.setAttribute("data-universe-hl","");
    d.style.cssText=`position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;background:rgba(111,168,220,.35);outline:1px solid #6fa8dc;pointer-events:none;z-index:2147483647`;
    const tag=doc.createElement("span"); tag.textContent=`${n.tagName.toLowerCase()}${n.id?"#"+n.id:""}  ${Math.round(r.width)}×${Math.round(r.height)}`;
    tag.style.cssText=`position:absolute;left:0;${r.top>22?"top:-20px":"bottom:-20px"};font:11px/18px monospace;background:#222;color:#fff;padding:0 6px;border-radius:3px;white-space:nowrap`;
    d.appendChild(tag); doc.documentElement.appendChild(d); _hl=d; }catch{}
}
function clearHighlight(){ try{ _hl&&_hl.remove(); }catch{} _hl=null; }
let _pickDoc=null, _pickFns=null;
function stopPick(){
  if(!_picking) return; _picking=false; $("#elPick")?.classList.remove("on");
  try{ _pickDoc.removeEventListener("mouseover",_pickFns.over,true); _pickDoc.removeEventListener("click",_pickFns.click,true); }catch{}
  clearHighlight();
}
$("#elPick").onclick=()=>{
  if(_picking) return stopPick();
  const doc=frameDoc(); if(!doc) return;
  _picking=true; _pickDoc=doc; $("#elPick").classList.add("on");
  _pickFns={ over:e=>{ if(e.target.nodeType===1&&!e.target.hasAttribute("data-universe-hl")) highlight(e.target); },
             click:e=>{ e.preventDefault(); e.stopPropagation(); const n=e.target; stopPick(); $("#devtools").classList.remove("hidden"); selectEl(n,true); } };
  doc.addEventListener("mouseover",_pickFns.over,true); doc.addEventListener("click",_pickFns.click,true);
  $("#devtools").classList.add("hidden");   // get out of the way so you can click the page
};
$("#elRefresh").onclick=()=>{ renderElTree(); renderElDetail(); };
$("#elSearch").onkeydown=e=>{
  if(e.key!=="Enter") return; const doc=frameDoc(); if(!doc) return;
  try{ const n=doc.querySelector(e.target.value); if(n){ selectEl(n,true); highlight(n); setTimeout(clearHighlight,1200); } else e.target.classList.add("bad"); }catch{ e.target.classList.add("bad"); }
  setTimeout(()=>e.target.classList.remove("bad"),800);
};

/* console */
let conLog=[];
function fmtVal(v,depth=0){
  try{
    if(v===null) return "null"; if(v===undefined) return "undefined";
    const t=typeof v;
    if(t==="string") return depth?JSON.stringify(v):v;
    if(t==="number"||t==="boolean"||t==="bigint") return String(v);
    if(t==="function") return "ƒ "+(v.name||"anonymous")+"()";
    if(t==="symbol") return v.toString();
    if(v.nodeType===1) return "<"+v.tagName.toLowerCase()+(v.id?"#"+v.id:"")+(v.className&&typeof v.className==="string"?"."+v.className.trim().split(/\s+/).join("."):"")+">";
    if(v.nodeType) return v.nodeName;
    if(typeof v.message==="string"&&typeof v.name==="string"&&"stack" in v) return v.name+": "+v.message;
    if(depth>1) return Array.isArray(v)?`Array(${v.length})`:"{…}";
    if(Array.isArray(v)) return "["+v.slice(0,50).map(x=>fmtVal(x,depth+1)).join(", ")+(v.length>50?", …":"")+"]";
    const ks=Object.keys(v).slice(0,30);
    return (v.constructor&&v.constructor.name&&v.constructor.name!=="Object"?v.constructor.name+" ":"")+"{"+ks.map(k=>k+": "+fmtVal(v[k],depth+1)).join(", ")+(Object.keys(v).length>30?", …":"")+"}";
  }catch{ return String(v); }
}
function conPush(tab,kind,args){
  conLog.push({tab:tab.id,kind,text:args.map(a=>fmtVal(a)).join(" "),ts:Date.now()});
  if(conLog.length>500) conLog=conLog.slice(-500);
  if(!$("#devtools").classList.contains("hidden")&&dtTab==="console"&&tab.id===S.activeId) renderConsole();
}
function renderConsole(){
  const box=$("#conLog"), t=curTab();
  const rows=conLog.filter(l=>l.tab===t?.id);
  box.innerHTML=rows.length?rows.map(l=>`<div class="con-line con-${l.kind}">${esc(l.text)}</div>`).join(""):'<div class="dt-empty" style="padding:14px">Messages from the page in this tab show up here.</div>';
  box.scrollTop=box.scrollHeight;
}
const conHist=[]; let conHi=0;
$("#conForm").onsubmit=e=>{
  e.preventDefault(); const t=curTab(), code=$("#conInput").value; if(!code.trim()) return;
  conHist.push(code); conHi=conHist.length; $("#conInput").value="";
  conLog.push({tab:t?.id,kind:"in",text:code,ts:Date.now()});
  let w=null; try{ w=t?.frame&&t.kind!=="newtab"?t.frame.contentWindow:null; w&&w.document; }catch{ w=null; }
  if(!w){ conLog.push({tab:t?.id,kind:"error",text:"No page open in this tab.",ts:Date.now()}); return renderConsole(); }
  try{ const r=w.eval(code); conLog.push({tab:t.id,kind:"out",text:fmtVal(r,1),ts:Date.now()});
    if(r&&typeof r.then==="function") r.then(v=>conPush(t,"out",["Promise resolved: "+fmtVal(v,1)]),err=>conPush(t,"error",["Promise rejected: "+fmtVal(err)])); }
  catch(err){ conLog.push({tab:t.id,kind:"error",text:fmtVal(err),ts:Date.now()}); }
  renderConsole();
};
$("#conInput").onkeydown=e=>{
  if(e.key==="ArrowUp"&&conHi>0){ e.preventDefault(); $("#conInput").value=conHist[--conHi]; }
  if(e.key==="ArrowDown"){ e.preventDefault(); conHi=Math.min(conHist.length,conHi+1); $("#conInput").value=conHist[conHi]||""; }
};
$("#conClear").onclick=()=>{ const t=curTab(); conLog=conLog.filter(l=>l.tab!==t?.id); renderConsole(); };

/* ---- KEYBOARD ---- */
document.onkeydown=e=>{
  if(e.key==="Escape"){ closePal(); closeCtx(); stopPick(); ["themePanel","cloakerPanel","codePanel","bmPanel","pwPanel"].forEach(id=>$("#"+id).classList.add("hidden")); return; }
  const mod=e.ctrlKey||e.metaKey; if(!mod) return; const k=e.key.toLowerCase();
  const map={t:()=>mkTab(""),w:()=>{ const t=curTab(); if(t) closeTab(t.id); },l:()=>{ $("#omnibox").focus(); $("#omnibox").select(); },k:openPal,b:()=>$("#sidebar").classList.toggle("collapsed"),e:toggleCode,d:()=>$("#starBtn").click(),r:()=>$("#reloadBtn").click(),",":openTheme};
  if(map[k]){ e.preventDefault(); map[k](); return; }
  if(/^[1-9]$/.test(k)){ const t=wsTabs()[+k-1]; if(t){ e.preventDefault(); switchTab(t.id); } }
  if(k==="tab"){ e.preventDefault(); const L=wsTabs(), i=L.findIndex(t=>t.id===S.activeId); switchTab(L[(e.shiftKey?(i-1+L.length):i+1)%L.length].id); }
};

bootApp();   // last, so every feature above is set up first
});