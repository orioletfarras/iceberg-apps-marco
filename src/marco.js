// Marco de una app web (Iceberg OS online). AGPL-3.0-only (ver /fuente.html).
//
// marco.html?app=<id del catálogo>&url=<https://…>[&aislada=1]
//
// Registra el service worker de Scramjet, crea el controlador con el transporte libcurl.js (TLS dentro del navegador)
// hacia el relé Wisp de esta app y navega a la dirección. Lo enmarca el escritorio (otro origen y otro «site»):
//
//   marco → escritorio   {iceberg:"marco", tipo:"token?", app}              pide un token del relé (al empezar y antes de que caduque)
//                        {iceberg:"marco", tipo:"listo", app}               la web ya ha cargado (la primera vez)
//                        {iceberg:"marco", tipo:"error", app, motivo, detalle}   no se puede: el escritorio la abre en pestaña
//   escritorio → marco   {iceberg:"escritorio", tipo:"token", token, exp}   token corto firmado por el escritorio (exp: s Unix)
//                        {iceberg:"escritorio", tipo:"sin-token"}           esta persona o esta app no van por el proxy
//
// motivo: «parametros», «escritorio» (no hay escritorio que lo enmarque), «token», «rele» (el relé no contesta o
// rechaza la app o el token), «aislamiento» (app que necesita crossOriginIsolated y este navegador no lo da), «sw», «otro».
//
// El token va en la ruta del WebSocket (/wisp/<app>/<token>/): libcurl.js abre siempre `${rele}/wisp/<app>/` y aquí se
// le añade el token vigente al crear cada WebSocket, así una reconexión usa uno fresco sin cambiar de conexión.
const q = new URLSearchParams(location.search);
const app = q.get("app") || "";
const url = q.get("url") || "";
const aislada = q.get("aislada") === "1";
const texto = document.getElementById("texto");
const aviso = document.getElementById("aviso");
const marco = document.getElementById("f");
const esWebKit = /AppleWebKit\//.test(navigator.userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent);
const enmarcado = window.parent !== window;
window.__estado = "iniciando";

let origenEscritorio = null;   // el del primer token aceptado; a partir de ahí, solo ese
let token = "", caduca = 0;
let esperandoToken = [];
let renovar = 0;

function decir(m) {
  if (!enmarcado) return;
  // Antes del primer token no se sabe el origen del escritorio: solo se mandan mensajes sin nada privado
  window.parent.postMessage({ iceberg: "marco", app, ...m }, origenEscritorio || "*");
}

function fallo(motivo, detalle = "") {
  window.__estado = `error: ${motivo} ${detalle}`;
  aviso.hidden = false;
  marco.hidden = true;
  texto.textContent = "No se ha podido abrir aquí. Se abrirá en una pestaña.";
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

function escuchar(escritorios) {
  addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== window.parent || !m || m.iceberg !== "escritorio") return;
    if (origenEscritorio ? e.origin !== origenEscritorio : !origenPermitido(e.origin, escritorios)) return;
    if (m.tipo === "token" && typeof m.token === "string" && /^v1\.\d+\.[\w-]+$/.test(m.token) && Number.isFinite(m.exp)) {
      origenEscritorio = e.origin;
      token = m.token; caduca = m.exp * 1000;
      clearTimeout(renovar);
      // Uno nuevo 2 min antes de que caduque (o a la mitad si dura poco)
      renovar = setTimeout(() => decir({ tipo: "token?" }), Math.max(20_000, Math.min(caduca - Date.now() - 120_000, (caduca - Date.now()) / 2)));
      const l = esperandoToken; esperandoToken = []; l.forEach((f) => f(true));
    } else if (m.tipo === "sin-token") {
      const l = esperandoToken; esperandoToken = []; l.forEach((f) => f(false));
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
      return Reflect.construct(T, [s === base ? `${base}${token}/` : s, ...resto]);
    },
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

async function sw() {
  const reg = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await Promise.race([
      new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true })),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
  }
  return navigator.serviceWorker.controller || reg.active;
}

(async () => {
  if (!/^[a-z0-9-]{1,40}$/.test(app) || !/^https:\/\/[^/]/.test(url)) return fallo("parametros");
  if (!enmarcado) return fallo("escritorio");
  texto.textContent = "Abriendo…";
  let cfg;
  try { cfg = await (await fetch("/rele.json", { cache: "no-store" })).json(); } catch (e) { return fallo("otro", e?.message); }
  escuchar(cfg.escritorios || []);
  // Una app que necesita aislamiento (hilos de wasm: Google Earth) en un navegador que no lo da aquí: pestaña.
  // Chrome lo da con Document-Isolation-Policy; Safari carga Earth también sin él.
  if (aislada && !self.crossOriginIsolated && !esWebKit) return fallo("aislamiento");
  if (!("serviceWorker" in navigator)) return fallo("sw", "sin service worker");
  try { await pedirToken(); } catch (e) { return fallo("token", e?.message); }
  const base = `${cfg.rele}/wisp/${app}/`;
  ponerTokenEnWebSocket(base);
  window.__estado = "rele";
  try { await sondearRele(base); } catch (e) { return fallo("rele", e?.message); }
  try {
    const transport = new LibcurlTransport.LibcurlClient({ wisp: base });
    const { Controller, config } = $scramjetController;
    config.injectPath = "/controller/controller.inject.js";
    config.wasmPath = "/scram/scramjet.wasm";
    config.scramjetPath = "/scram/scramjet.js";
    window.__estado = "sw";
    let registro;
    try { registro = await sw(); } catch (e) { return fallo("sw", e?.message); }
    const controller = new Controller({ serviceworker: registro, transport });
    await controller.wait();
    window.__estado = "controlador";
    const frame = controller.createFrame(marco);
    window.__frame = frame;
    marco.addEventListener("load", () => {
      if (window.__estado === "listo") return;
      window.__estado = "listo";
      aviso.hidden = true;
      decir({ tipo: "listo" });
    });
    marco.hidden = false;
    frame.go(url);
    window.__estado = "navegando";
  } catch (e) {
    console.error(e);
    fallo("otro", e?.message);
  }
})();
