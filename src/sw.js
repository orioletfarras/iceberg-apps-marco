// Service worker del marco (AGPL-3.0-only, ver /fuente.html): Scramjet reescribe y sirve las webs de las apps.
// A todo lo que sirve le pone las cabeceras de aislamiento (como las del propio marco, vercel.json):
//   · COEP: «credentialless» en Chrome/Firefox; Safari/WebKit no lo tiene → «require-corp» (todo sale de este SW,
//     que también pone CORP, así que no rompe nada).
//   · Document-Isolation-Policy (Chrome 137+): el documento queda aislado (SharedArrayBuffer, hilos de wasm) aunque
//     el escritorio que lo enmarca no lo esté. Así Google Earth funciona en una ventana sin aislar el escritorio.
importScripts("/controller/controller.sw.js");
addEventListener("install", () => self.skipWaiting());
addEventListener("activate", (e) => e.waitUntil(clients.claim()));
const SIN_CUERPO = [101, 204, 205, 304];
const WEBKIT = /AppleWebKit\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent);
const COEP = WEBKIT ? "require-corp" : "credentialless";
addEventListener("fetch", (e) => {
  if (!$scramjetController.shouldRoute(e)) return;
  e.respondWith((async () => {
    const r = await $scramjetController.route(e);
    if (!r || r.type === "opaque" || r.status === 0) return r;
    const h = new Headers(r.headers);
    h.set("Cross-Origin-Embedder-Policy", COEP);
    h.set("Cross-Origin-Resource-Policy", "cross-origin");
    if (!WEBKIT && (h.get("content-type") || "").includes("html")) h.set("Document-Isolation-Policy", "isolate-and-credentialless");
    return new Response(SIN_CUERPO.includes(r.status) ? null : r.body, { status: r.status, statusText: r.statusText, headers: h });
  })());
});
