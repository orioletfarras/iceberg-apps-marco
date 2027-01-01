// Caché del marco (Iceberg OS online). AGPL-3.0-only (ver /fuente.html).
//
// Por el proxy el navegador no usa su caché HTTP: todo lo pide el service worker, y Scramjet lo trae con libcurl.js
// por el relé y lo vuelve a reescribir cada vez. Aquí, un plugin de Scramjet con dos cachés persistentes en IndexedDB
// del origen del marco (el navegador la separa por el escritorio que lo enmarca). IndexedDB y no Cache Storage: en
// WebKit, con el marco dentro del escritorio (otro «site»), lo guardado en Cache Storage no sobrevivía a la ventana.
//
//   · «red»: la respuesta de la web TAL CUAL llega (antes de reescribirla), con las reglas de una caché HTTP privada
//     (RFC 9111): lo que la web deja guardar no se vuelve a pedir mientras esté fresco (max-age, Expires, o el 10 %
//     desde Last-Modified); si caduca y trae ETag o Last-Modified se revalida (304 → el cuerpo guardado). Nunca se
//     guarda: no-store, respuestas con Set-Cookie, parciales (Range), con Authorization, ni Vary por Cookie o «*».
//     Y si se pide otra vez lo mismo mientras la primera aún se descarga (Earth pide dos veces sus 30 MB de wasm),
//     la segunda espera a la primera y sale de aquí, como el «cache lock» de Chrome (solo si la primera ya tiene
//     cabeceras y tamaño conocido: una petición larga que no contesta nunca no bloquea a nadie).
//   · «reescrito»: los scripts grandes YA reescritos por Scramjet, atados a la versión exacta de lo que llegó de la
//     red (su id en «red»), a la versión de Scramjet, de sus parches y de su configuración. La segunda vez no se
//     reescribe ni se pide nada (main.dart.js de Earth: 13 MB). El prefijo de la pestaña (/~/sj/<controlador>/<frame>/,
//     distinto en cada carga) se guarda como un marcador y se pone el de ahora al servirlo. Los workers no: llevan la
//     configuración de la pestaña en base64 y reescribirlos cuesta poco.
//
// Lo que no se reescribe (imágenes, fuentes, wasm, vídeo, JSON, fetch…) ya pasa tal cual por Scramjet; aquí solo se
// guarda. Tamaño: con navigator.storage.estimate(), por encima de LIMITE se borra lo más antiguo.
//
//   IcebergCache.instalar(frame, { version })   el plugin en ese frame (antes que cualquier otro plugin)
//   IcebergCache.estadisticas                   aciertos, revalidadas, esperas, guardadas, reescritas de caché…
//   IcebergCache.enCurso()                      lo que está yendo a la red ahora (diagnóstico)
//   IcebergCache.vaciar()                       borra las dos
(() => {
  const BD = "iceberg-cache-v1";        // otro nombre = caché nueva (la vieja se borra al arrancar)
  const RED = "red", REESCRITO = "reescrito";
  const MARCADOR = "/~/sj/@iceberg-prefijo@/";
  const MAX_ENTRADA = 96 << 20;          // una respuesta más grande no se guarda
  const MIN_REESCRITO = 48 << 10;        // solo se guardan reescritos los scripts de 48 KB o más
  const LIMITE = 1024 << 20;             // por encima, se borra lo más antiguo
  const ESPERA_MAX = 60_000;             // lo más que una petición espera a otra igual
  const CACHEABLES = new Set([200, 203]);
  const SIN_CUERPO = new Set([101, 103, 204, 205, 304]);
  const est = { aciertos: 0, revalidadas: 0, esperas: 0, esperaMax: 0, guardadas: 0, reescritasDeCache: 0, reescritasGuardadas: 0, fallos: 0, noVale: 0, errores: 0, ultimoError: "" };
  const error = (e) => { est.errores++; est.ultimoError = String(e?.message ?? e).slice(0, 200); };
  const hayBD = typeof indexedDB !== "undefined";

  // ── IndexedDB: dos almacenes, clave = texto, valor = { …, guardado (ms), cuerpo (Blob o texto) } ──────────────────
  let bd = null;
  function abrirBD() {
    return (bd ??= new Promise((ok, ko) => {
      const q = indexedDB.open(BD, 1);
      q.onupgradeneeded = () => {
        for (const n of [RED, REESCRITO]) q.result.createObjectStore(n).createIndex("guardado", "guardado");
      };
      q.onsuccess = () => { q.result.onversionchange = () => { q.result.close(); bd = null; }; ok(q.result); };
      q.onerror = () => { bd = null; ko(q.error); };
      q.onblocked = () => { bd = null; ko(new Error("IndexedDB bloqueada")); };
    }));
  }
  const pedir = (q) => new Promise((ok, ko) => { q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error); });
  async function leer(almacen, clave) {
    const d = await abrirBD();
    return (await pedir(d.transaction(almacen).objectStore(almacen).get(clave))) ?? null;
  }
  async function escribir(almacen, clave, valor) {
    const d = await abrirBD();
    const t = d.transaction(almacen, "readwrite");
    t.objectStore(almacen).put(valor, clave);
    await new Promise((ok, ko) => { t.oncomplete = ok; t.onerror = () => ko(t.error); t.onabort = () => ko(t.error || new Error("abortada")); });
  }

  const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  function cc(valor) {
    const o = {};
    for (const parte of String(valor || "").split(",")) {
      const [k, v] = parte.trim().split("=");
      if (!k) continue;
      const n = parseInt(String(v ?? "").replace(/"/g, ""), 10);
      o[k.toLowerCase()] = v === undefined ? true : (Number.isFinite(n) ? n : true);
    }
    return o;
  }
  const obtener = (raw, nombre) => { nombre = nombre.toLowerCase(); for (const [k, v] of raw) if (k.toLowerCase() === nombre) return v; return null; };
  const sinCabeceras = (raw, nombres) => raw.filter(([k]) => !nombres.includes(k.toLowerCase()));

  /** Vida (s) que la respuesta se puede usar sin preguntar; null si no dice nada. */
  function vida(raw, c, fecha) {
    if (typeof c["s-maxage"] === "number") return c["s-maxage"];
    if (typeof c["max-age"] === "number") return c["max-age"];
    const exp = Date.parse(obtener(raw, "expires") || "");
    if (Number.isFinite(exp)) return Math.max(0, (exp - fecha) / 1000);
    const lm = Date.parse(obtener(raw, "last-modified") || "");
    if (Number.isFinite(lm) && lm <= fecha) return Math.min(((fecha - lm) / 1000) * 0.1, 7 * 86400);
    return null;
  }
  function fresca(g, pideNoCache) {
    const c = cc(obtener(g.cabeceras, "cache-control"));
    if (pideNoCache || c["no-cache"] || /no-cache/i.test(obtener(g.cabeceras, "pragma") || "")) return false;
    const fecha = Date.parse(obtener(g.cabeceras, "date") || "") || g.guardado;
    const v = vida(g.cabeceras, c, fecha);
    if (c.immutable && v) return true;
    const edad = (parseInt(obtener(g.cabeceras, "age") || "0", 10) || 0) + (Date.now() - g.guardado) / 1000;
    return v !== null && edad < v;
  }
  /** ¿Se puede guardar? (cabeceras crudas de la web y las de la petición que salió) */
  function guardable(estado, raw, cabPeticion) {
    if (!CACHEABLES.has(estado)) return false;
    if (obtener(raw, "set-cookie") !== null || obtener(raw, "content-range") !== null) return false;
    if (obtener(cabPeticion, "authorization") !== null || obtener(cabPeticion, "range") !== null) return false;
    const c = cc(obtener(raw, "cache-control"));
    if (c["no-store"]) return false;
    const vary = (obtener(raw, "vary") || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
    if (vary.includes("*") || vary.includes("cookie") || vary.includes("authorization")) return false;
    const largo = Number(obtener(raw, "content-length"));
    if (Number.isFinite(largo) && largo > MAX_ENTRADA) return false;
    // Sin nada que diga cuánto vale ni cómo revalidarlo no sirve de nada guardarlo
    const v = vida(raw, c, Date.parse(obtener(raw, "date") || "") || Date.now());
    return (v !== null && v > 0) || obtener(raw, "etag") !== null || obtener(raw, "last-modified") !== null;
  }
  /** Las cabeceras de la petición por las que varía (menos accept-encoding: libcurl descomprime siempre igual). */
  const valoresVary = (raw, cabPeticion) => (obtener(raw, "vary") || "").toLowerCase().split(",").map((s) => s.trim())
    .filter((n) => n && n !== "accept-encoding" && n !== "origin").map((n) => [n, obtener(cabPeticion, n) || ""]);
  const coincideVary = (g, cabPeticion) => (g.vary || []).every(([n, valor]) => (obtener(cabPeticion, n) || "") === valor);
  function nativas(raw) {
    const h = new Headers();
    for (const [k, v] of raw) { try { h.append(k, v); } catch { /* cabecera que el navegador no deja poner */ } }
    return h;
  }
  /** Como BareResponse de proxy-transports (no se exporta): una Response con url, rawHeaders y redirected propios. */
  class RespuestaBare extends Response {
    url = "";
    rawHeaders = [];
    redirected = false;
  }
  function respuesta(estado, textoEstado, raw, cuerpo, url, marca) {
    const cab = [...raw, ["x-iceberg-cache", marca]];
    const r = new RespuestaBare(SIN_CUERPO.has(estado) ? null : cuerpo, { status: estado, statusText: textoEstado, headers: nativas(cab) });
    r.url = url;
    r.rawHeaders = cab;
    return r;
  }

  /** Lee entero un stream (como mucho MAX_ENTRADA) a un Blob. */
  async function leerEntero(stream) {
    const trozos = [];
    let n = 0;
    const rd = stream.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      n += value.byteLength;
      if (n > MAX_ENTRADA) { rd.cancel().catch(() => {}); throw new Error("demasiado grande"); }
      trozos.push(value);
    }
    return [new Blob(trozos), n];
  }

  // ── Recorte: por encima de LIMITE, la cuarta parte más antigua de cada almacén, hasta bajar ──
  let guardadoSesion = 0, recortando = false;
  async function recortar() {
    if (recortando || !navigator.storage?.estimate) return;
    recortando = true;
    try {
      for (let vuelta = 0; vuelta < 8; vuelta++) {
        const { usage = 0 } = await navigator.storage.estimate();
        if (usage < LIMITE) break;
        const d = await abrirBD();
        for (const n of [REESCRITO, RED]) {
          const t = d.transaction(n, "readwrite");
          const s = t.objectStore(n);
          const total = await pedir(s.count());
          let quedan = Math.max(1, Math.ceil(total / 4));
          await new Promise((ok) => {
            const c = s.index("guardado").openKeyCursor();
            c.onsuccess = () => { const k = c.result; if (!k || quedan-- <= 0) return ok(); s.delete(k.primaryKey); k.continue(); };
            c.onerror = ok;
          });
          await new Promise((ok) => { t.oncomplete = ok; t.onerror = ok; t.onabort = ok; });
        }
      }
    } catch (e) { error(e); } finally { recortando = false; }
  }
  function apuntar(bytes) {
    guardadoSesion += bytes;
    if (guardadoSesion > 64 << 20) { guardadoSesion = 0; setTimeout(recortar, 1000); }
  }

  // Peticiones que están yendo a la red: url → turno (p: promesa que se resuelve al soltar; esperable: ya tiene
  // cabeceras y se está guardando un fichero de tamaño conocido, así que merece la pena esperarla)
  const enCurso = new Map();

  function instalar(frame, { version = "" } = {}) {
    if (!hayBD) return;
    const plugin = new $scramjet.Plugin("iceberg-cache");
    const estado = new WeakMap();   // petición de Scramjet → lo que esta caché sabe de ella
    // Lo que cambia cómo se reescribe: versión de Scramjet, del marco (con sus parches: construir.mjs), flags y siteFlags
    const cfg = frame.controller?.scramjetConfig || {};
    const firma = `${$scramjet.versionInfo?.version ?? "?"}|${version}|${JSON.stringify(cfg.flags || {})}|${JSON.stringify(cfg.siteFlags || {})}`;
    const prefijo = () => new URL(frame.prefix, location.href).pathname;
    const h = frame.hooks.fetch;

    const esCacheable = (req, parsed) => req.method === "GET" && /^https?:$/.test(parsed.url.protocol)
      && !["no-store", "reload"].includes(req.cache)
      && !req.initialHeaders.has("if-none-match") && !req.initialHeaders.has("if-modified-since") && !req.initialHeaders.has("range");
    // Solo scripts: un worker reescrito lleva la configuración de la pestaña (con su prefijo) en base64 dentro de un
    // data: URL, y no se puede cambiar por el de ahora sin deshacerlo; reescribirlo cuesta poco (Earth: ~20 ms).
    const reescribible = (parsed) => parsed.destination === "script";
    const claveReescrito = (parsed) => `${firma}|${parsed.isModule ? "m" : "c"}|${parsed.url.href}`;

    // 1. Antes de nada: ¿está ya reescrito (y lo de la red sigue fresco)? → ni red ni reescritura
    plugin.tap(h.intercept, async (ctx, props) => {
      const { request: req, parsed } = ctx;
      if (!reescribible(parsed) || !esCacheable(req, parsed)) return;
      try {
        const g = await leer(RED, parsed.url.href);
        if (!g || !fresca(g, req.cache === "no-cache")) return;
        const r = await leer(REESCRITO, claveReescrito(parsed));
        if (!r || r.origen !== g.id) return;
        const pre = prefijo();
        const poner = (s) => s.split(MARCADOR).join(pre);
        const raw = r.cabeceras.map(([k, v]) => [k, poner(v)]);
        raw.push(["x-iceberg-cache", "reescrito"]);
        const cuerpo = r.prefijo ? poner(await r.cuerpo.text()) : await r.cuerpo.arrayBuffer();
        est.reescritasDeCache++;
        props.response = { body: cuerpo, headers: $scramjet.ScramjetHeaders.fromRawHeaders(raw), status: r.status, statusText: r.statusText };
      } catch (x) { error(x); }
    });

    // 2. Antes de ir a la red: fresca → de la caché; caducada con validadores → petición condicional
    plugin.tap(h.request, async (ctx, props) => {
      const { request: req, parsed } = ctx;
      if (props.earlyResponse || !esCacheable(req, parsed)) return;
      const url = parsed.url.href;
      try {
        let esperada = false;
        const te = performance.now();
        while (enCurso.get(url)?.esperable) { esperada = true; await enCurso.get(url).p; }
        if (esperada) { est.esperas++; est.esperaMax = Math.max(est.esperaMax, Math.round(performance.now() - te)); }
        let turno = null;
        if (!enCurso.has(url)) {
          let soltar;
          turno = { p: new Promise((r) => { soltar = r; }), desde: performance.now(), esperable: false };
          turno.soltar = () => { if (enCurso.get(url) === turno) enCurso.delete(url); soltar(); };
          enCurso.set(url, turno);
          setTimeout(turno.soltar, ESPERA_MAX);
        }
        const e = { url, turno, fin: turno ? turno.soltar : () => {}, cab: props.init.headers || [], guardadaP: Promise.resolve() };
        estado.set(req, e);
        let g = await leer(RED, url);
        if (!g) est.fallos++;
        else if (!coincideVary(g, e.cab)) { g = null; est.noVale++; }
        if (g && fresca(g, req.cache === "no-cache")) {
          est.aciertos++;
          e.deCache = true; e.id = g.id;
          e.fin();
          props.earlyResponse = respuesta(g.status, g.statusText, g.cabeceras, g.cuerpo, url, "acierto");
          return;
        }
        const etag = g && obtener(g.cabeceras, "etag"), lm = g && obtener(g.cabeceras, "last-modified");
        if (etag || lm) {
          e.guardada = g;
          props.init.headers = [...sinCabeceras(e.cab, ["if-none-match", "if-modified-since"]),
            ...(etag ? [["If-None-Match", etag]] : []), ...(lm ? [["If-Modified-Since", lm]] : [])];
        }
      } catch (x) { error(x); estado.get(req)?.fin?.(); }
    });

    // 3. Llega de la red: 304 → lo guardado; guardable → se guarda mientras sigue hacia la página (sin esperar)
    plugin.tap(h.preresponse, (ctx, props) => {
      const e = estado.get(ctx.request);
      if (!e || e.deCache || e.visto) return;
      e.visto = true;
      const res = props.response;
      try {
        if (res.status === 304 && e.guardada) {
          // Revalidada: el cuerpo de siempre con las cabeceras nuevas (y se guarda otra vez con la hora de ahora)
          const g = e.guardada;
          const nuevas = new Set(res.rawHeaders.map(([k]) => k.toLowerCase()));
          const fijas = ["content-length", "content-encoding", "content-type"];
          const raw = [...g.cabeceras.filter(([k]) => !nuevas.has(k.toLowerCase()) || fijas.includes(k.toLowerCase())),
            ...res.rawHeaders.filter(([k]) => !fijas.includes(k.toLowerCase()))];
          e.id = g.id;
          est.revalidadas++;
          props.response = respuesta(g.status, g.statusText, raw, g.cuerpo, e.url, "revalidada");
          e.guardadaP = escribir(RED, e.url, { ...g, cabeceras: raw, guardado: Date.now() }).catch(error);
          e.fin();
          return;
        }
        if (!guardable(res.status, res.rawHeaders, e.cab) || !res.body) { e.fin(); return; }
        const id = nuevoId();
        e.id = id;
        const [a, b] = res.body.tee();
        const nueva = new RespuestaBare(a, { status: res.status, statusText: res.statusText, headers: nativas(res.rawHeaders) });
        nueva.url = res.url; nueva.rawHeaders = res.rawHeaders; nueva.redirected = res.redirected;
        props.response = nueva;
        const entrada = { status: res.status, statusText: res.statusText, cabeceras: res.rawHeaders, vary: valoresVary(res.rawHeaders, e.cab), id };
        const guardado = leerEntero(b)
          .then(async ([cuerpo, n]) => { await escribir(RED, e.url, { ...entrada, cuerpo, tam: n, guardado: Date.now() }); est.guardadas++; apuntar(n); })
          .catch((x) => { if (!/demasiado grande/.test(x?.message)) error(x); e.id = undefined; });
        e.guardadaP = guardado;
        // Las iguales que lleguen mientras tanto esperan a que esté guardada solo si es un fichero de tamaño conocido
        // (el wasm de Earth). Sin Content-Length puede ser un stream que no acaba: que vayan a la red, como antes.
        if (e.turno && obtener(res.rawHeaders, "content-length") !== null) { e.turno.esperable = true; guardado.finally(e.fin); }
        else e.fin();
      } catch (x) { error(x); e.fin(); }
    });

    // 4. Ya reescrito: los scripts grandes que vienen de algo guardado en «red», a «reescrito» (sin esperar)
    plugin.tap(h.response, (ctx, props) => {
      const { request: req, parsed } = ctx;
      const e = estado.get(req);
      if (!e?.id || !reescribible(parsed) || props.response.status !== 200) return;
      const cuerpo = props.response.body;
      if (!(typeof cuerpo === "string" || cuerpo instanceof ArrayBuffer || ArrayBuffer.isView(cuerpo))) return;
      const largo = typeof cuerpo === "string" ? cuerpo.length : cuerpo.byteLength;
      if (largo < MIN_REESCRITO) return;
      const cabeceras = props.response.headers.toRawHeaders();
      (async () => {
        await e.guardadaP;
        if (!e.id) return;   // lo de la red no se llegó a guardar: el id no valdría
        const pre = prefijo();
        let texto = typeof cuerpo === "string" ? cuerpo : new TextDecoder().decode(cuerpo);
        const conPrefijo = texto.includes(pre);
        if (conPrefijo) texto = texto.split(pre).join(MARCADOR);
        const raw = cabeceras.filter(([k]) => !k.toLowerCase().startsWith("x-iceberg-")).map(([k, v]) => [k, v.split(pre).join(MARCADOR)]);
        const blob = new Blob([conPrefijo || typeof cuerpo === "string" ? texto : cuerpo]);
        await escribir(REESCRITO, claveReescrito(parsed), { status: 200, statusText: props.response.statusText, cabeceras: raw, origen: e.id, prefijo: conPrefijo, cuerpo: blob, tam: blob.size, guardado: Date.now() });
        est.reescritasGuardadas++;
        apuntar(blob.size);
      })().catch(error);
    });

    // Si la petición falla, las que esperaban no se quedan colgadas
    plugin.tap(frame.hooks.error.request, (ctx) => {
      try {
        const u = ctx?.rawrequest?.rawUrl;
        if (!u) return;
        const real = decodeURIComponent(new URL(u).pathname.slice(prefijo().length));
        for (const [k, t] of enCurso) if (k === real) t.soltar();
      } catch { /* nada */ }
    });

    // Al empezar (cuando la web ya ha arrancado): borrar versiones viejas y recortar si hace falta
    setTimeout(async () => {
      try {
        for (const x of (await indexedDB.databases?.()) ?? []) if (/^iceberg-cache-v/.test(x.name) && x.name !== BD) indexedDB.deleteDatabase(x.name);
        await recortar();
      } catch { /* nada */ }
    }, 15_000);
  }

  self.IcebergCache = {
    instalar,
    estadisticas: est,
    enCurso: () => [...enCurso].map(([u, t]) => [u.slice(0, 160), Math.round(performance.now() - t.desde), t.esperable]),
    async vaciar() {
      if (!hayBD) return;
      try { (await bd)?.close(); } catch { /* nada */ }
      bd = null;
      await pedir(indexedDB.deleteDatabase(BD)).catch(() => {});
    },
  };
})();
