// Service worker del marco (AGPL-3.0-only, ver /fuente.html): Scramjet reescribe y sirve las webs de las apps.
// A todo lo que sirve le pone las cabeceras de aislamiento (como las del propio marco, vercel.json):
//   · COEP: «credentialless» en Chrome/Firefox; Safari/WebKit no lo tiene → «require-corp» (todo sale de este SW,
//     que también pone CORP, así que no rompe nada).
//   · Document-Isolation-Policy (Chrome 137+): el documento queda aislado (SharedArrayBuffer, hilos de wasm) aunque
//     el escritorio que lo enmarca no lo esté. Así Google Earth funciona en una ventana sin aislar el escritorio.
//
// Redirecciones de una navegación en Safari/WebKit: Scramjet pide con redirect:"manual" y devuelve la 3xx con Location
// reescrita (/~/sj/…/<url nueva>) para que el navegador la siga y la URL nueva vuelva a pasar por aquí (y por el filtro
// del relé: cada host, su decisión). Safari 17 NO sigue esa redirección cuando la navegación es de un iframe servido por
// un service worker: la navegación se queda sin hacer (sport.es → www.sport.es, http:// → https://, acortadores…). En
// WebKit, a una navegación GET (o una 301/302/303, que pasan a GET) se le contesta con una página mínima que hace
// location.replace(Location): misma URL nueva, sin entrada de más en el historial. Con un tope de 20 saltos en 10 s
// (bucle de redirecciones). Chrome y Firefox la siguen bien: ahí no se toca.
importScripts("/controller/controller.sw.js");
addEventListener("install", () => self.skipWaiting());
addEventListener("activate", (e) => e.waitUntil(clients.claim()));
// Un marco que ve este SW «en espera» (Safari no lo activa mientras haya marcos con el viejo) le pide que tome el control
addEventListener("message", (e) => { if (e.data?.iceberg === "saltar-espera") self.skipWaiting(); });
const SIN_CUERPO = [101, 204, 205, 304];
const WEBKIT = /AppleWebKit\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent);
const COEP = WEBKIT ? "require-corp" : "credentialless";
const REDIRECCION = [301, 302, 303, 307, 308];
/** Location (ya reescrita por Scramjet) si esta respuesta es una redirección de navegación que Safari no seguiría. */
function redireccionWebKit(req, r) {
  if (!WEBKIT || req.mode !== "navigate" || !REDIRECCION.includes(r.status)) return null;
  if (req.method !== "GET" && (r.status === 307 || r.status === 308)) return null;   // 307/308 de un POST: mantiene el método
  try {
    const u = new URL(r.headers.get("location") || "", req.url);
    return u.origin === location.origin ? u.href : null;
  } catch { return null; }
}
/** La página que sigue la redirección (marco.js no la cuenta como navegación: data-iceberg-redireccion). */
function paginaRedireccion(destino) {
  const d = JSON.stringify(destino).replace(/</g, "\\u003c");
  return `<!doctype html><html data-iceberg-redireccion><head><meta charset="utf-8"><title></title></head><body><script>
const k = "iceberg-redireccion:" + location.pathname.split("/").slice(0, 5).join("/");
let n = [];
try { n = JSON.parse(sessionStorage.getItem(k) || "[]").filter((t) => Date.now() - t < 10000); n.push(Date.now()); sessionStorage.setItem(k, JSON.stringify(n)); } catch {}
if (n.length > 20) { document.documentElement.removeAttribute("data-iceberg-redireccion"); document.title = "Demasiadas redirecciones"; document.body.textContent = "Esta web redirige sin parar y no se puede abrir."; }
else location.replace(${d});
</script></body></html>`;
}
addEventListener("fetch", (e) => {
  if (!$scramjetController.shouldRoute(e)) return;
  e.respondWith((async () => {
    const r = await $scramjetController.route(e);
    if (!r || r.type === "opaque" || r.status === 0) return r;
    const destino = redireccionWebKit(e.request, r);
    if (destino) return new Response(paginaRedireccion(destino), { status: 200, headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "Cross-Origin-Embedder-Policy": COEP, "Cross-Origin-Resource-Policy": "cross-origin" } });
    const h = new Headers(r.headers);
    h.set("Cross-Origin-Embedder-Policy", COEP);
    h.set("Cross-Origin-Resource-Policy", "cross-origin");
    if (!WEBKIT && (h.get("content-type") || "").includes("html")) h.set("Document-Isolation-Policy", "isolate-and-credentialless");
    return new Response(SIN_CUERPO.includes(r.status) ? null : r.body, { status: r.status, statusText: r.statusText, headers: h });
  })());
});
