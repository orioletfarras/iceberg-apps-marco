// Marco de una app web (Iceberg OS online). AGPL-3.0-only (ver /fuente.html).
//
// marco.html?app=<id del catálogo>&url=<https://…>[&aislada=1]     una web de la Tienda (lista blanca de la app)
// marco.html?app=navegador&url=<https://…>                         una pestaña del Navegador (filtro del centro)
//
// Registra el service worker de Scramjet, crea el controlador con el transporte libcurl.js (TLS dentro del navegador)
// hacia el relé Wisp de esta app y navega a la dirección. Lo enmarca el escritorio (otro origen y otro «site»):
//
//   marco → escritorio   {iceberg:"marco", tipo:"token?", app}              pide un token del relé (al empezar y antes de que caduque)
//                        {iceberg:"marco", tipo:"listo", app}               la web ya ha cargado (la primera vez)
//                        {iceberg:"marco", tipo:"error", app, motivo, detalle}   no se puede: el escritorio la abre en pestaña
//     solo navegador:    {iceberg:"marco", tipo:"navegacion", app, url, titulo, bloqueo}   dirección real y título (cada cambio);
//                                                                           bloqueo: null o «centro|filtro|no-existe|ip|red»
//                        {iceberg:"marco", tipo:"nueva-pestana", app, url}  la web quiere abrir otra ventana (target=_blank, window.open)
//                        {iceberg:"marco", tipo:"externa", app, url}        un enlace a YouTube: nunca por el relé (lo abre el escritorio)
//                        {iceberg:"marco", tipo:"diag", app, evento}       diagnóstico (todas las apps): navegación (dominio, ruta sin query,
//                                                                           url, código HTTP, ms), listo, errores JS / del marco / de peticiones,
//                                                                           desafíos (Cloudflare, reCAPTCHA…) y cierres del WebSocket del relé.
//                                                                           El escritorio decide qué guarda y qué envía (shared/diagnostico.ts)
//   escritorio → marco   {iceberg:"escritorio", tipo:"token", token, exp}   token corto firmado por el escritorio (exp: s Unix)
//                        {iceberg:"escritorio", tipo:"sin-token"}           esta persona o esta app no van por el proxy
//     solo navegador:    {iceberg:"escritorio", tipo:"ir", url} · {tipo:"atras"} · {tipo:"adelante"} · {tipo:"recargar"}
//
// motivo: «parametros», «escritorio» (no hay escritorio que lo enmarque), «token», «rele» (el relé no contesta o
// rechaza la app o el token), «aislamiento» (app que necesita crossOriginIsolated y este navegador no lo da), «sw», «otro».
//
// El token va en la ruta del WebSocket (/wisp/<app>/<token>/): libcurl.js abre siempre `${rele}/wisp/<app>/` y aquí se
// le añade el token vigente al crear cada WebSocket, así una reconexión usa uno fresco sin cambiar de conexión.
//
// Navegador: el relé decide con el filtro del centro (PenwinSafe) y, si una página no carga, aquí se pregunta al relé
// por qué (/filtro/navegador/<token>/?d=<dominio>) y se enseña dentro de la pestaña la página «Bloqueada por tu
// centro» (o «no existe» / «el filtro no contesta»). El relé es quien bloquea: esto solo lo explica.
const q = new URLSearchParams(location.search);
const app = q.get("app") || "";
const url = q.get("url") || "";
const aislada = q.get("aislada") === "1";
const navegador = app === "navegador";
const aviso = document.getElementById("aviso");
const marco = document.getElementById("f");
const esWebKit = /AppleWebKit\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent);
const enmarcado = window.parent !== window;
window.__estado = "iniciando";

let origenEscritorio = null;   // el del primer token aceptado; a partir de ahí, solo ese
let token = "", caduca = 0;
let esperandoToken = [];
let renovar = 0;
const RE_TOKEN = /^(v1\.\d+|v2\.(-|[a-z0-9][a-z0-9-]{0,62})\.[0-9a-f]{16}\.\d+)\.[\w-]+$/;

function decir(m) {
  if (!enmarcado) return;
  // Antes del primer token no se sabe el origen del escritorio: solo se mandan mensajes sin nada privado
  window.parent.postMessage({ iceberg: "marco", app, ...m }, origenEscritorio || "*");
}

// ── Diagnóstico (nunca contenido de la página) ─────────────────────────────────────────────
const T0 = performance.now();
const ms = () => Math.round(performance.now() - T0);
function diag(evento) { try { decir({ tipo: "diag", evento: { t: ms(), ...evento } }); } catch { /* nada */ } }
const dominioDe = (u) => { try { return new URL(u, location.href).hostname; } catch { return undefined; } };
/** «dominio · fichero» de la URL de un script, sin ruta ni query. */
function ficheroDe(u) {
  try { const x = new URL(String(u), location.href); return `${x.hostname} · ${x.pathname.split("/").pop() || "/"}`; } catch { return undefined; }
}
let diagErrores = 0;   // como mucho 50 errores por marco
function diagError(evento, e) {
  if (++diagErrores > 50) return;
  diag({ evento, mensaje: String(e?.message ?? e?.reason?.message ?? e?.reason ?? e ?? "").slice(0, 300), fichero: e?.filename ? ficheroDe(e.filename) : undefined, linea: e?.lineno });
}
// Errores del propio marco (Scramjet, controlador, transporte, SW)
addEventListener("error", (e) => diagError("error-marco", e));
addEventListener("unhandledrejection", (e) => diagError("error-marco", e));
navigator.serviceWorker?.addEventListener?.("messageerror", () => diag({ evento: "error-marco", mensaje: "service worker: messageerror" }));

// ── Aspecto de la carga y del error (solo lo que se ve) ─────────────────────────────────────────
// El escritorio pasa en la dirección su tema, su idioma y el nombre y el icono de la app (iceberg-online, shared/proxy.ts,
// conAspecto): ?tema=claro|oscuro&idioma=es|ca|en&nombre=<app>&icono=<https://…>. El tema se aplica antes de pintar
// (script del <head> de marco.html). Nada técnico en pantalla; el código fuente (AGPL §13), en el enlace discreto de la
// página de error, en /fuente.html («Acerca de») y en el menú de la ventana del escritorio (README, «Código fuente»).
const TEXTOS = {
  es: { cargando: "Tarda un poco más de lo habitual…", falloApp: "No se ha podido abrir {app} aquí", falloAppTexto: "Se abrirá en una pestaña del navegador.",
    falloPagina: "No se ha podido abrir la página", falloPaginaTexto: "Vuelve a probar en un momento.",
    sinEscritorio: "Esta página se abre desde Iceberg OS online", sinEscritorioTexto: "Abre la app desde tu escritorio.",
    acerca: "Acerca de", fuente: "Código fuente (AGPL)" },
  ca: { cargando: "Triga una mica més del que és habitual…", falloApp: "No s’ha pogut obrir {app} aquí", falloAppTexto: "S’obrirà en una pestanya del navegador.",
    falloPagina: "No s’ha pogut obrir la pàgina", falloPaginaTexto: "Torna-ho a provar d’aquí a un moment.",
    sinEscritorio: "Aquesta pàgina s’obre des d’Iceberg OS online", sinEscritorioTexto: "Obre l’app des del teu escriptori.",
    acerca: "Quant a", fuente: "Codi font (AGPL)" },
  en: { cargando: "Taking a little longer than usual…", falloApp: "{app} couldn’t be opened here", falloAppTexto: "It will open in a browser tab.",
    falloPagina: "This page couldn’t be opened", falloPaginaTexto: "Try again in a moment.",
    sinEscritorio: "This page opens from Iceberg OS online", sinEscritorioTexto: "Open the app from your desktop.",
    acerca: "About", fuente: "Source code (AGPL)" },
};
const idioma = [q.get("idioma"), ...(navigator.languages || [])].map((l) => String(l || "").slice(0, 2).toLowerCase()).find((l) => l in TEXTOS) || "es";
const tx = (clave, v = {}) => TEXTOS[idioma][clave].replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const dominioUrl = (() => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } })();
const nombreApp = (q.get("nombre") || "").trim().slice(0, 80) || dominioUrl;
const LENTO_MS = 4000;   // a partir de aquí, un texto discreto debajo (el nombre ya está arriba)
let lento = 0;
document.documentElement.lang = idioma;
const porId = (id) => document.getElementById(id);
function cargando() {
  if (nombreApp) document.title = nombreApp;
  porId("nombre").textContent = nombreApp;
  const icono = q.get("icono") || "";
  if (!navegador && /^https:\/\/[^/]|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(icono)) {
    const img = porId("icono");
    // Si no llega (otro origen sin CORP en Safari, o no existe), se queda solo la estrella
    img.onload = () => { img.hidden = false; aviso.classList.remove("sin-icono"); };
    img.onerror = () => { img.hidden = true; aviso.classList.add("sin-icono"); };
    img.src = icono;
  }
  clearTimeout(lento);
  lento = setTimeout(() => { porId("texto").textContent = tx("cargando", { app: nombreApp }); porId("texto").classList.add("visto"); }, LENTO_MS);
}
/** La web ya se ve: la carga se funde encima (sin saltos) y se quita. */
function quitarAviso() {
  clearTimeout(lento);
  aviso.classList.add("fuera");
  setTimeout(() => { if (aviso.classList.contains("fuera")) aviso.hidden = true; }, 260);
}
function pintarFallo(motivo) {
  clearTimeout(lento);
  aviso.hidden = false;
  aviso.classList.remove("fuera");
  aviso.classList.add("error");
  const [titulo, explica] = motivo === "escritorio" ? ["sinEscritorio", "sinEscritorioTexto"]
    : navegador || !nombreApp ? ["falloPagina", "falloPaginaTexto"] : ["falloApp", "falloAppTexto"];
  porId("fallo-titulo").textContent = tx(titulo, { app: nombreApp });
  porId("fallo-texto").textContent = tx(explica);
  const pagina = `/fuente.html?${new URLSearchParams({ idioma, tema: document.documentElement.className === "claro" ? "claro" : "oscuro" })}`;
  porId("acerca").textContent = tx("acerca"); porId("acerca").href = pagina;
  porId("fuente").textContent = tx("fuente"); porId("fuente").href = `${pagina}#codigo`;
  porId("legal").hidden = false;
}

function fallo(motivo, detalle = "") {
  diag({ evento: "error-marco", mensaje: `${motivo}: ${String(detalle).slice(0, 200)}` });
  window.__estado = `error: ${motivo} ${detalle}`;
  marco.hidden = true;
  pintarFallo(motivo);
  decir({ tipo: "error", motivo, detalle: String(detalle).slice(0, 200) });
}

// ── Token del relé (por postMessage, nunca en la dirección del marco) ─────────────────────────
function origenPermitido(o, lista) { return lista.some((re) => new RegExp(re).test(o)); }

function pedirToken() {
  return new Promise((resolver, rechazar) => {
    const t = setTimeout(() => rechazar(new Error("sin respuesta del escritorio")), 10_000);
    esperandoToken.push((ok) => { clearTimeout(t); ok ? resolver() : rechazar(new Error("sin token")); });
    decir({ tipo: "token?" });
  });
}

let ordenes = null;   // navegador: lo que pide el escritorio (ir, atrás…), cuando ya hay marco
function escuchar(escritorios) {
  addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== window.parent || !m || m.iceberg !== "escritorio") return;
    if (origenEscritorio ? e.origin !== origenEscritorio : !origenPermitido(e.origin, escritorios)) return;
    if (m.tipo === "token" && typeof m.token === "string" && RE_TOKEN.test(m.token) && Number.isFinite(m.exp)) {
      origenEscritorio = e.origin;
      token = m.token; caduca = m.exp * 1000;
      clearTimeout(renovar);
      // Uno nuevo 2 min antes de que caduque (o a la mitad si dura poco)
      renovar = setTimeout(() => decir({ tipo: "token?" }), Math.max(20_000, Math.min(caduca - Date.now() - 120_000, (caduca - Date.now()) / 2)));
      const l = esperandoToken; esperandoToken = []; l.forEach((f) => f(true));
    } else if (m.tipo === "sin-token") {
      const l = esperandoToken; esperandoToken = []; l.forEach((f) => f(false));
    } else if (navegador && origenEscritorio && ordenes) {
      ordenes(m);
    }
  });
}

/** El WebSocket del relé con el token vigente en la ruta (el resto de WebSockets de esta página, tal cual). */
function ponerTokenEnWebSocket(base) {
  const Original = window.WebSocket;
  window.WebSocket = new Proxy(Original, {
    construct(T, args) {
      const [u, ...resto] = args;
      const s = String(u);
      const ws = Reflect.construct(T, [s === base ? `${base}${token}/` : s, ...resto]);
      if (s === base) {   // diagnóstico: cierres del WebSocket del relé, con su código (1006 = se cortó)
        const t = performance.now();
        ws.addEventListener("close", (e) => diag({ evento: "ws-cierre", codigo: e.code, motivo: e.reason, ms: Math.round(performance.now() - t) }));
      }
      return ws;
    },
  });
}

/**
 * Abre YA la conexión Wisp de libcurl.js (parche libcurl-transport-wisp: `LibcurlClient.libcurl`), la misma que usará
 * para todas las peticiones, y espera a que el relé la acepte (Wisp manda CONTINUE al entrar). Sin el parche, un
 * WebSocket aparte solo para comprobarlo (sondearRele), como antes.
 */
function abrirRele(base) {
  const wisp = LibcurlTransport?.LibcurlClient?.libcurl?.wisp;
  if (!wisp?.WispConnection || !wisp.wisp_connections) return sondearRele(base);
  return new Promise((resolver, rechazar) => {
    let con = wisp.wisp_connections[base];
    if (con?.connected) return resolver();
    if (!con) {
      con = new wisp.WispConnection(base);
      wisp.wisp_connections[base] = con;
      // Como hace libcurl con las que abre él: si se cierra, fuera del mapa (la siguiente petición abre otra, con token nuevo)
      const quitar = () => { if (wisp.wisp_connections[base] === con) delete wisp.wisp_connections[base]; };
      con.addEventListener("close", quitar);
      con.addEventListener("error", quitar);
    }
    const t = setTimeout(() => rechazar(new Error("el relé no contesta")), 10_000);
    con.addEventListener("open", () => { clearTimeout(t); resolver(); }, { once: true });
    con.addEventListener("error", () => { clearTimeout(t); rechazar(new Error("el relé rechaza la conexión")); }, { once: true });
    con.addEventListener("close", () => { clearTimeout(t); rechazar(new Error("el relé ha cerrado")); }, { once: true });
  });
}

/** ¿El relé acepta esta app con este token? (abre y cierra un WebSocket: Wisp v1 manda CONTINUE al entrar) */
function sondearRele(base) {
  return new Promise((resolver, rechazar) => {
    const ws = new WebSocket(base);
    ws.binaryType = "arraybuffer";
    const t = setTimeout(() => { ws.close(); rechazar(new Error("el relé no contesta")); }, 10_000);
    ws.onmessage = () => { clearTimeout(t); ws.close(); resolver(); };
    ws.onerror = () => { clearTimeout(t); rechazar(new Error("el relé rechaza la conexión")); };
    ws.onclose = () => { clearTimeout(t); rechazar(new Error("el relé ha cerrado")); };
  });
}

/**
 * Tiempo máximo hasta que llegan las cabeceras de cada petición por libcurl.js: si la web (o libcurl, como pasaba con
 * las 304 antes del parche libcurl-304) no contesta, la petición se cancela y falla (el documento enseña «No se ha
 * podido abrir») en vez de quedarse pendiente para siempre. Scramjet no pasa señal de cancelación al transporte; aquí se
 * pone una. Una vez con cabeceras no hay límite (vídeo, descargas, streams).
 */
const ESPERA_CABECERAS = 60_000;
function conTiempoMaximo(transport) {
  const pedir = transport.request.bind(transport);
  transport.request = (remote, method, body, headers, signal) => {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ESPERA_CABECERAS);
    if (signal) signal.aborted ? ac.abort() : signal.addEventListener("abort", () => ac.abort(), { once: true });
    return pedir(remote, method, body, headers, ac.signal).finally(() => clearTimeout(t));
  };
  return transport;
}

/**
 * Versión nueva del marco (otro sw.js). Safari deja el service worker nuevo «en espera» mientras haya un marco abierto
 * con el viejo (aunque el SW pida skipWaiting), y si cambia a mitad de sesión la primera petición puede llegar al nuevo
 * antes de que el controlador de Scramjet se le presente (404). Así:
 *   · al empezar, si hay uno en espera, se le pide que tome el control y se le esperan 2 s;
 *   · con el marco ya abierto, si aparece uno nuevo (instalado o ya con el control), la siguiente orden del escritorio
 *     («ir» o «recargar») recarga SOLO este marco directamente en la dirección de destino: no se pierde la página, la
 *     web carga ya con el SW nuevo y el viejo deja de tener peticiones en curso. Una vez por marco.
 */
let versionNueva = false;
const SALTAR = { iceberg: "saltar-espera" };
function vigilarVersion(reg) {
  const nueva = () => { versionNueva = true; reg.waiting?.postMessage(SALTAR); };
  reg.addEventListener("updatefound", () => {
    const w = reg.installing;
    w?.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) nueva(); });
  });
  navigator.serviceWorker.addEventListener("controllerchange", nueva);
}
/** Recarga este marco en `destino` (https) con el resto de parámetros igual. false si no se puede. */
function recargarEn(destino) {
  if (!versionNueva || sessionStorage.getItem(`iceberg-version:${location.search}`) || !/^https:\/\/[^/]/.test(destino || "")) return false;
  const p = new URLSearchParams(location.search);
  p.set("url", destino);
  try { sessionStorage.setItem(`iceberg-version:?${p}`, "1"); } catch { /* nada */ }
  diag({ evento: "error-marco", mensaje: "versión nueva del marco: se recarga" });
  location.replace(`${location.pathname}?${p}`);
  return true;
}

async function sw() {
  const reg = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  if (reg.waiting) {
    reg.waiting.postMessage(SALTAR);
    await Promise.race([
      new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true })),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
  }
  if (!navigator.serviceWorker.controller) {
    await Promise.race([
      new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true })),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
  }
  vigilarVersion(reg);   // después de las esperas: el primer control no es una «versión nueva»
  return navigator.serviceWorker.controller || reg.active;
}

// ── Navegador ─────────────────────────────────────────────────────────────────────────────
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PAGINAS = {
  centro: ["Bloqueada por tu centro", "Tu centro no permite abrir esta web. Si la necesitas para clase, pídesela a tu profesor o profesora."],
  ip: ["Bloqueada por tu centro", "Esta dirección no se puede abrir desde el Navegador."],
  filtro: ["No se ha podido comprobar", "El filtro de tu centro no contesta ahora mismo y, por seguridad, no se abre ninguna web. Vuelve a probar en un momento."],
  "no-existe": ["Esta web no existe", "No se encuentra ninguna web con esta dirección. Revisa que esté bien escrita."],
  red: ["No se ha podido abrir", "La web no contesta o ha cortado la conexión. Vuelve a probar en un momento."],
};
/** La página que se enseña DENTRO de la pestaña (la sirve el controlador en lugar de la web; sin scripts). */
function paginaBloqueo(motivo, dominio) {
  const [titulo, explica] = PAGINAS[motivo] || PAGINAS.red;
  const icono = motivo === "centro" || motivo === "ip"
    ? '<svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#e5484d" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>'
    : '<svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#8b8d98" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.4v.1"/></svg>';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(titulo)}</title>
<style>html,body{margin:0;height:100%;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f7f9;color:#1c2024}
main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;box-sizing:border-box;text-align:center}
h1{font-size:22px;margin:6px 0 0}p{max-width:440px;margin:0;color:#60646c}.d{font:13px ui-monospace,monospace;color:#80838d;word-break:break-all}
.m{margin-top:18px;font-size:12px;color:#8b8d98;letter-spacing:.02em}
@media (prefers-color-scheme:dark){html,body{background:#18191b;color:#edeef0}p{color:#b0b4ba}}</style></head>
<body><main data-iceberg-bloqueo="${esc(motivo)}">${icono}<h1>${esc(titulo)}</h1><p>${esc(explica)}</p><p class="d">${esc(dominio)}</p>
<p class="m">Iceberg OS · filtro PenwinSafe de tu centro</p></main></body></html>`;
}

function rutaFiltro(rele) { return rele.replace(/^ws(s?):/, "http$1:") + "/filtro/navegador/"; }

/** ¿Por qué no carga? Lo pregunta al relé (misma decisión y caché que al conectar). Sin respuesta: «filtro». */
async function porQue(rele, dominio) {
  try {
    const r = await fetch(`${rutaFiltro(rele)}${token}/?d=${encodeURIComponent(dominio)}`, { cache: "no-store", credentials: "omit" });
    if (!r.ok) return "filtro";
    const d = await r.json();
    return d.permitido ? "red" : (PAGINAS[d.motivo] ? d.motivo : "centro");
  } catch { return "filtro"; }
}

/** Diagnóstico de la página (web reescrita): errores JS sin capturar y desafíos anti-robots por el DOM. */
const DESAFIOS = [
  ["turnstile", "iframe[src*='challenges.cloudflare.com'], .cf-turnstile, [data-sitekey][class*=turnstile]"],
  ["cloudflare", "#challenge-form, #challenge-running, #cf-challenge-running, .cf-browser-verification, #challenge-stage"],
  ["recaptcha", "iframe[src*='recaptcha'], .g-recaptcha, #recaptcha"],
  ["hcaptcha", "iframe[src*='hcaptcha'], .h-captcha"],
];
function vigilarPagina(w, d) {
  try {
    w.addEventListener("error", (e) => diagError("error-js", e));
    w.addEventListener("unhandledrejection", (e) => diagError("error-js", e));
  } catch { /* nada */ }
  const visto = new Set();
  const mirar = () => {
    for (const [tipo, sel] of DESAFIOS) {
      try {
        if (!visto.has(tipo) && d.querySelector(sel)) { visto.add(tipo); diag({ evento: "desafio", desafio: tipo, dominio: dominioDe(realDe(w.location.href)) }); }
      } catch { /* nada */ }
    }
  };
  mirar();
  let n = 0;
  const iv = setInterval(() => { if (++n > 20 || w.closed) clearInterval(iv); else mirar(); }, 1500);
}
let realDe = (u) => u;   // la pone quien tenga el frame: de /~/sj/… a la dirección real

function iniciarNavegador(frame, rele) {
  const prefijo = new URL(frame.prefix, location.href).pathname;
  const bloqueos = new Map();   // url real → motivo (las páginas de bloqueo que ha servido el controlador)
  /** Dirección real de una del marco (/~/sj/<controlador>/<frame>/<url codificada>); null si no es de esta pestaña. */
  const real = (u) => {
    try {
      const x = new URL(u, location.href);
      if (x.origin !== location.origin || !x.pathname.startsWith(prefijo)) return null;
      // La dirección real va entera (codificada) en la ruta; la query de aquí es de Scramjet ($rfp, $io…)
      return decodeURIComponent(x.pathname.slice(prefijo.length));
    } catch { return null; }
  };
  realDe = (u) => real(u) || u;

  // Una página (documento) que no carga: la de bloqueo, con el motivo que dé el relé
  const plugin = new $scramjet.Plugin("iceberg-navegador");
  plugin.tap(frame.hooks.error.request, async (ctx, props) => {
    const req = ctx?.rawrequest;
    if (!req || !["document", "iframe"].includes(req.destination) || props.setResponse) return;   // ya lo ha resuelto cosmetico/
    const u = real(req.rawUrl);
    let dominio = "";
    try { dominio = new URL(u).hostname; } catch { return; }
    const motivo = await porQue(rele, dominio);
    bloqueos.set(u, motivo);
    diag({ evento: "error-peticion", dominio, destino: req.destination, mensaje: String(ctx?.error?.message ?? ctx?.error ?? "").slice(0, 200), motivo });
    props.suppressError = true;
    props.setResponse = {
      body: paginaBloqueo(motivo, dominio), status: 200, statusText: "OK",
      headers: [["content-type", "text/html; charset=utf-8"], ["cache-control", "no-store"]],
    };
  });

  // La dirección real y el título, al escritorio (en cada carga y en los cambios de las webs de una sola página)
  let ultimo = "";
  function informar() {
    let u = null, titulo = "";
    try {
      // La página con la que sw.js sigue una redirección en Safari no es una navegación: se informa de donde acabe
      if (marco.contentDocument?.documentElement?.hasAttribute("data-iceberg-redireccion")) return;
      u = real(marco.contentWindow.location.href);
      titulo = marco.contentDocument?.title || "";
    } catch { /* aún no */ }
    if (!u) return;
    // Solo si lo que se ve es la página de bloqueo: una URL que falló una vez y luego carga ya no está «bloqueada»
    let b = null;
    try { if (marco.contentDocument?.querySelector("main[data-iceberg-bloqueo]")) b = bloqueos.get(u) ?? null; } catch { /* nada */ }
    const clave = `${u}\n${titulo}\n${b}`;
    if (clave === ultimo) return;
    const nuevaUrl = !ultimo.startsWith(`${u}\n`);
    ultimo = clave;
    decir({ tipo: "navegacion", url: u, titulo: titulo.slice(0, 200), bloqueo: b });
    if (nuevaUrl) diagNavegacion(u, b);
  }
  setInterval(() => { enganchar(); informar(); }, 700);   // también antes de «load» (páginas lentas)

  let desdeOrden = performance.now();
  function diagNavegacion(u, b) {
    let estado;
    try { estado = marco.contentWindow.performance.getEntriesByType("navigation")[0]?.responseStatus || undefined; } catch { /* nada */ }
    let ruta;
    try { ruta = new URL(u).pathname; } catch { /* nada */ }
    diag({ evento: b ? "bloqueo" : "navegacion", dominio: dominioDe(u), ruta, url: u, estado, destino: b || undefined, ms: Math.round(performance.now() - desdeOrden) });
  }

  // target=_blank y window.open: otra pestaña del Navegador (no una ventana suelta fuera del escritorio)
  const NUNCA = ["youtube.com", "youtu.be", "youtube-nocookie.com"];   // = NUNCA_POR_RELE de iceberg-online (shared/youtube.ts)
  const nuncaPorRele = (u) => { try { const h = new URL(u).hostname.toLowerCase(); return NUNCA.some((d) => h === d || h.endsWith(`.${d}`)); } catch { return false; } };
  function absoluta(destino) {
    try {
      const base = real(marco.contentWindow.location.href) || url;
      const abs = real(destino) || new URL(destino, base).href;
      return /^https?:\/\//.test(abs) ? abs : null;
    } catch { return null; }
  }
  function nuevaPestana(destino) {
    try {
      const base = real(marco.contentWindow.location.href) || url;
      const abs = real(destino) || new URL(destino, base).href;
      if (/^https?:\/\//.test(abs)) decir({ tipo: "nueva-pestana", url: abs });
    } catch { /* nada */ }
  }
  function enganchar() {
    let w, d;
    try { w = marco.contentWindow; d = marco.contentDocument; } catch { return; }
    if (!w || !d || w.__iceberg) return;
    w.__iceberg = true;
    vigilarPagina(w, d);
    d.addEventListener("click", (e) => {
      const a = e.target?.closest?.("a[href]");
      if (!a) return;
      const destino = a.getAttribute("href");
      // YouTube nunca va por el relé (pide iniciar sesión a la IP del relé): el escritorio lo abre a su manera
      const abs = absoluta(destino);
      if (abs && nuncaPorRele(abs)) { e.preventDefault(); e.stopImmediatePropagation(); decir({ tipo: "externa", url: abs }); return; }
      const fuera = (a.getAttribute("target") || "").toLowerCase() === "_blank" || e.ctrlKey || e.metaKey || e.shiftKey;
      if (!destino || !fuera || /^(javascript|mailto|tel):/i.test(destino)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      nuevaPestana(destino);
    }, true);
    d.addEventListener("auxclick", (e) => {
      const a = e.button === 1 && e.target?.closest?.("a[href]");
      if (!a) return;
      e.preventDefault();
      nuevaPestana(a.getAttribute("href"));
    }, true);
    try {
      w.open = (destino) => { if (destino) nuevaPestana(String(destino)); return null; };
    } catch { /* nada */ }
  }
  marco.addEventListener("load", () => { enganchar(); informar(); });

  ordenes = (m) => {
    desdeOrden = performance.now();
    if (m.tipo === "ir" && typeof m.url === "string" && /^https?:\/\/[^/]/.test(m.url)) { if (!recargarEn(m.url)) frame.go(m.url); }
    else if (m.tipo === "atras") frame.back();
    else if (m.tipo === "adelante") frame.forward();
    else if (m.tipo === "recargar") { if (!recargarEn(real(marco.contentWindow?.location.href || "") || url)) frame.reload(); }
  };
}

(async () => {
  if (!/^[a-z0-9-]{1,40}$/.test(app) || !/^https:\/\/[^/]/.test(url)) return fallo("parametros");
  if (!enmarcado) return fallo("escritorio");
  cargando();
  // La configuración va dentro de marco.html (construir.mjs); /rele.json por si no
  let cfg = self.__RELE;
  if (!cfg) try { cfg = await (await fetch("/rele.json", { cache: "no-store" })).json(); } catch (e) { return fallo("otro", e?.message); }
  escuchar(cfg.escritorios || []);
  // Una app que necesita aislamiento (hilos de wasm: Google Earth) en un navegador que no lo da aquí: pestaña.
  // Chrome lo da con Document-Isolation-Policy; Safari carga Earth también sin él.
  if (aislada && !self.crossOriginIsolated && !esWebKit) return fallo("aislamiento");
  if (!("serviceWorker" in navigator)) return fallo("sw", "sin service worker");
  // Todo lo que no necesita el token, a la vez que se pide: el service worker (ya registrado casi siempre) y libcurl.js
  const swListo = sw();
  swListo.catch(() => { /* se mira abajo */ });
  try { await pedirToken(); } catch (e) { return fallo("token", e?.message); }
  const base = `${cfg.rele}/wisp/${app}/`;
  ponerTokenEnWebSocket(base);
  window.__estado = "rele";
  try {
    const transport = conTiempoMaximo(new LibcurlTransport.LibcurlClient({ wisp: base }));
    // El WebSocket del relé (el de libcurl: el mismo para todas las peticiones de esta pestaña) se abre ya, mientras
    // el service worker termina: es a la vez la comprobación de que el relé acepta el token
    const releListo = abrirRele(base);
    const libcurlListo = transport.ready ? null : transport.init();
    const { Controller, config } = $scramjetController;
    config.injectPath = "/inyectar.js";   // controller.inject.js + filtrado cosmético (cosmetico/)
    config.wasmPath = "/scram/scramjet.wasm";
    config.scramjetPath = "/scram/scramjet.js";
    let registro;
    try { await releListo; } catch (e) { return fallo("rele", e?.message); }
    window.__estado = "sw";
    try { registro = await swListo; } catch (e) { return fallo("sw", e?.message); }
    await libcurlListo;
    const controller = new Controller({ serviceworker: registro, transport });
    await controller.wait();
    window.__estado = "controlador";
    const frame = controller.createFrame(marco);
    // Caché persistente de lo que llega por el relé y de lo ya reescrito (cache.js); antes que cualquier otro plugin
    try { self.IcebergCache?.instalar(frame, { version: cfg.version || "" }); } catch (e) { console.warn("caché:", e); }
    window.__frame = frame;
    window.icebergCosmetico?.enganchar(frame, marco);   // antes que el plugin del Navegador
    if (navegador) iniciarNavegador(frame, cfg.rele);
    if (!navegador) {
      // Apps: la página se vigila igual (errores, desafíos) y cada carga cuenta su dominio y código
      const prefijoApp = new URL(frame.prefix, location.href).pathname;
      realDe = (u) => { try { const x = new URL(u, location.href); return x.pathname.startsWith(prefijoApp) ? decodeURIComponent(x.pathname.slice(prefijoApp.length)) : u; } catch { return u; } };
      marco.addEventListener("load", () => {
        try {
          const w = marco.contentWindow, d = marco.contentDocument;
          if (!w || !d || w.__iceberg) return;
          w.__iceberg = true;
          vigilarPagina(w, d);
          const u = realDe(w.location.href);
          let ruta; try { ruta = new URL(u).pathname; } catch { /* nada */ }
          diag({ evento: "navegacion", dominio: dominioDe(u), ruta, url: u, estado: w.performance.getEntriesByType("navigation")[0]?.responseStatus || undefined });
        } catch { /* nada */ }
      });
    }
    const listo = () => {
      if (window.__estado === "listo") return;
      window.__estado = "listo";
      clearInterval(mirarListo);
      quitarAviso();
      decir({ tipo: "listo" });
      diag({ evento: "listo", dominio: dominioDe(url), ms: ms() });
    };
    marco.addEventListener("load", listo);
    // La web ya se ve en cuanto su documento está «interactive» y tiene algo: no hace falta esperar a «load», que en
    // muchas webs llega 10–20 s después (o nunca) por anuncios, vídeos o peticiones que tardan; mientras, la pantalla
    // de carga tapaba la página ya pintada y no se podía tocar (marca.com en Safari/WebKit: 15 s)
    let mirarListo = setInterval(() => {
      try {
        const d = marco.contentDocument;
        if (d && d.readyState !== "loading" && marco.contentWindow.location.pathname.startsWith(new URL(frame.prefix, location.href).pathname)
          && !d.documentElement.hasAttribute("data-iceberg-redireccion") && d.body?.children.length) listo();
      } catch { /* aún no */ }
    }, 300);
    marco.hidden = false;
    frame.go(url);
    window.__estado = "navegando";
  } catch (e) {
    console.error(e);
    fallo("otro", e?.message);
  }
})();
