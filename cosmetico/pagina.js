// Filtrado cosmético de Iceberg OS online (AGPL-3.0-only, ver /fuente.html). Se ejecuta en CADA documento que sirve el
// marco (la web y sus iframes): construir.mjs lo pega detrás de controller.inject.js en /inyectar.js, que Scramjet
// inyecta al principio del <head> (config.injectPath). Corre antes de que Scramjet envuelva la página, así que aquí
// se guardan las funciones nativas.
//
// Qué hace (como un bloqueador de anuncios, sin tocar la red: quien bloquea es el relé):
//   1. Hoja de estilos con reglas de ocultación de EasyList, EasyList Spanish y AdGuard Base (reglas.json, AVISOS.md):
//      las que dependen de una clase o un id se añaden solo cuando esa clase o id aparece en la página (barato), las
//      demás genéricas y las del dominio, desde el principio. Va en adoptedStyleSheets (después de las de la web).
//   2. Lo que el filtro ha bloqueado no deja hueco: los iframes y las imágenes que no han cargado (el marco les sirve
//      un documento vacío o una imagen transparente marcados, cosmetico/marco.js) se ocultan, y también los de un
//      dominio que ya ha fallado en esta pestaña antes de pedirlos.
//   3. Los contenedores de anuncio que quedan vacíos (o solo con «Publicidad», «Publicitat», «Advertisement»,
//      «Anuncio»…) y los huecos reservados (min-height) se colapsan (display:none). Solo se sube desde un anuncio o una
//      etiqueta de anuncio y se para en cuanto el contenedor tiene texto, imágenes, vídeo o controles visibles: nunca
//      se oculta un contenedor con contenido.
// Un MutationObserver mira solo los nodos añadidos y los trata por tandas (como mucho cada 120 ms).
(function (reglasTexto) {
  "use strict";
  const w = self;
  if (w.__icebergCosmetico || typeof document === "undefined" || !document.documentElement) return;
  // Nativas, antes de que Scramjet las envuelva
  const N = {
    MO: w.MutationObserver, CSS: w.CSSStyleSheet, getCS: w.getComputedStyle.bind(w), setTimeout: w.setTimeout.bind(w),
    clearTimeout: w.clearTimeout.bind(w), getAttr: w.Element.prototype.getAttribute, escape: w.CSS && w.CSS.escape,
    createTreeWalker: w.Document.prototype.createTreeWalker, parent: w.parent, pathname: w.location.pathname,
  };
  const estado = { reglas: 0, ocultos: 0, tandas: 0, ms: 0 };
  w.__icebergCosmetico = estado;   // para las pruebas (y para no entrar dos veces)
  const ATR = "data-iceberg-oculto";

  // ── Dónde estamos: la dirección real va codificada en la ruta (/~/sj/…/https%3A%2F%2Fdominio%2F…) ──────────
  const hostDe = (u) => {
    const s = String(u || "");
    const m = /https?%3A%2F%2F([^%/?#]+)/i.exec(s) || /^https?:\/\/([^/?#]+)/i.exec(s);
    return m ? decodeURIComponent(m[1]).toLowerCase().replace(/:\d+$/, "") : "";
  };
  const host = hostDe(N.pathname);
  if (!host) return;
  // El marco (marco.html) guarda los dominios que han fallado en esta pestaña (cosmetico/marco.js)
  const bloqueados = (() => {
    try {
      let p = N.parent;
      for (let i = 0; i < 12 && p; i++) {
        if (p.__icebergBloqueados) return p.__icebergBloqueados;
        if (p === p.parent) break;
        p = p.parent;
      }
    } catch { /* otro origen: no hay marco */ }
    return null;
  })();
  const bloqueado = (u) => { const h = hostDe(u); return !!(h && bloqueados && bloqueados.has(h)); };

  // ── Reglas ────────────────────────────────────────────────────────────────────────────────
  let R;
  try { R = JSON.parse(reglasTexto); } catch { R = {}; }
  const sufijos = (() => {   // elpais.com, www.elpais.com… y «elpais.*»
    const p = host.split("."), r = [];
    for (let i = 0; i < p.length - 1; i++) r.push(p.slice(i).join("."));
    for (let i = 0; i < p.length - 1; i++) r.push(`${p.slice(i, -1).join(".")}.*`);
    return r;
  })();
  const deDominio = (mapa) => sufijos.flatMap((d) => (mapa && mapa[d] ? mapa[d].split("\n") : []));
  const sinGenericos = new Set((R.sinGenericos || "").split(" "));
  const genericos = !sufijos.some((d) => sinGenericos.has(d));
  const excepciones = new Set(deDominio(R.excepciones));
  const clases = genericos ? new Set((R.simples?.clases || "").split(" ")) : new Set();
  const ids = genericos ? new Set((R.simples?.ids || "").split(" ")) : new Set();
  const porFicha = genericos ? R.porFicha || {} : {};
  const vistas = new Set();   // fichas ya tratadas

  const REGLA = "{display:none!important}";
  const iniciales = [...(genericos ? (R.siempre || "").split("\n") : []), ...deDominio(R.dominios)]
    .filter((s) => s && !excepciones.has(s));
  // Cada regla por separado: si un navegador no entiende un selector, solo se pierde esa
  // (las de dominio con «{» ya son una regla entera: «body{overflow:visible!important}», de «:style()»)
  let texto = iniciales.map((s) => (s.includes("{") ? s : s + REGLA)).join("\n");
  let hoja = null, estilo = null;
  const pendientes = [];
  function ponerHoja() {
    try {
      if (N.CSS && "adoptedStyleSheets" in document && "replaceSync" in N.CSS.prototype) {
        if (!hoja) { hoja = new N.CSS(); hoja.replaceSync(texto); estado.reglas = hoja.cssRules.length; }
        if (!document.adoptedStyleSheets.includes(hoja)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, hoja];
        return;
      }
    } catch { hoja = null; }
    if (!estilo) { estilo = document.createElement("style"); estilo.textContent = texto; }
    if (!estilo.isConnected) (document.head || document.documentElement).appendChild(estilo);
    estado.reglas = estilo.sheet ? estilo.sheet.cssRules.length : 0;
  }
  function anadirReglas(selectores) {
    const nuevos = selectores.filter((s) => s && !excepciones.has(s));
    if (!nuevos.length) return;
    if (hoja) {
      for (const s of nuevos) { try { hoja.insertRule(s + REGLA, hoja.cssRules.length); estado.reglas++; } catch { /* selector que este navegador no entiende */ } }
    } else if (estilo?.sheet) {
      for (const s of nuevos) { try { estilo.sheet.insertRule(s + REGLA, estilo.sheet.cssRules.length); estado.reglas++; } catch { /* ídem */ } }
    } else {
      pendientes.push(...nuevos);
    }
  }
  const esc = (s) => (N.escape ? N.escape(s) : s.replace(/[^\w-]/g, "\\$&"));

  // ── Ocultar y colapsar ──────────────────────────────────────────────────────────────────────
  // Cebos de los detectores de bloqueadores (Funding Choices de Google y otros): un elemento vacío con clases de anuncio
  // fuera de la pantalla o de 1 px que la web mira al rato para saber si algo lo ha ocultado. Si se oculta, la web tapa
  // la página con «Parece que usas un bloqueador de anuncios». Se dejan visibles (estilo en línea con !important, que
  // gana a la hoja) y nunca se ocultan: fuera de la pantalla no se ven.
  const px = (v) => (v && /px$/.test(v) ? parseFloat(v) : NaN);
  function esCebo(el) {
    const st = el.style;
    if (!st || el.firstElementChild || (el.textContent || "").trim().length > 2) return false;
    const fuera = (st.position === "absolute" || st.position === "fixed") && (px(st.left) <= -500 || px(st.top) <= -500);
    const diminuto = px(st.width) <= 2 && px(st.height) <= 2;
    return fuera || diminuto;
  }
  function respetarCebo(el) {
    if (el.nodeType !== 1 || !esCebo(el)) return false;
    el.style.setProperty("display", el.tagName === "SPAN" || el.tagName === "INS" || el.tagName === "A" ? "inline-block" : "block", "important");
    el.style.setProperty("visibility", "visible", "important");
    return true;
  }
  function ocultar(el, marca = "") {
    if (!el || el.hasAttribute?.(ATR) || esCebo(el)) return;
    el.setAttribute(ATR, marca);
    el.style.setProperty("display", "none", "important");
    estado.ocultos++;
  }
  // Etiquetas de anuncio (el texto entero del elemento, sin signos): «Publicidad», «- PUBLICIDAD -», «Advertisement»…
  const ETIQUETA = /^(publicidad|publicitat|publicidade|publi|anuncio|anuncios|anunci|anuncis|advertisement|advertisements|advertising|advert|ads?|pub|publicite|publicité|werbung|sponsored|patrocinado|patrocinat|espacio publicitario|espai publicitari|contenido patrocinado)$/i;
  const esEtiqueta = (t) => ETIQUETA.test(String(t).replace(/[\s \-–—_:|·•*()[\]]+/g, " ").trim());
  // Clase o id que dice «anuncio» (ad, ads, adv, advert, publi, publicidad, banner, gpt, dfp, sponsor, taboola, outbrain…)
  const PALABRA_ANUNCIO = /(^|[\s_-])(ads?|adv|advert\w*|adslot|adunit|adbox|adcontainer|publi|publicidad|publicitat|banner|gpt|dfp|doubleclick|sponsor\w*|taboola|outbrain|teads|criteo|adsense|adsbygoogle|bannerad|robapaginas|megabanner|skyscraper|billboard|leaderboard|mpu)([\s_\d-]|$)/i;
  const pareceAnuncio = (el) => {
    const c = typeof el.className === "string" ? el.className : N.getAttr.call(el, "class") || "";
    return PALABRA_ANUNCIO.test(c) || PALABRA_ANUNCIO.test(el.id || "") || /^(div-gpt-ad|google_ads_|gpt-|dfp-|ad-|ads-|adv-)/i.test(el.id || "");
  };
  const NUNCA = new Set(["HTML", "BODY", "MAIN", "HEAD"]);
  // Al subir desde un anuncio no se colapsan contenedores de maquetación con nombre propio (una barra lateral puede estar
  // vacía un momento y llenarse después); sí pueden ocultarse ellos mismos si una regla los señala
  const TOPE = new Set(["ASIDE", "SECTION", "ARTICLE", "NAV", "HEADER", "FOOTER", "FORM", "UL", "OL", "TABLE", "TBODY", "DIALOG"]);
  const MEDIO = new Set(["IMG", "VIDEO", "PICTURE", "CANVAS", "SVG", "IFRAME", "OBJECT", "EMBED", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "AUDIO", "FORM"]);
  const SIN_TEXTO = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "LINK", "META"]);
  /** ¿No hay nada que ver en el?: ni texto (salvo etiquetas de anuncio) ni imágenes, vídeo, iframes o controles visibles. */
  function vacio(el, limite = 120) {
    let n = 0;
    const mirar = (e) => {
      if (++n > limite) return false;
      if (e !== el && e.hasAttribute(ATR)) return true;
      const cs = N.getCS(e);
      if (cs.display === "none") return true;
      if (e !== el && MEDIO.has(e.tagName.toUpperCase())) {
        if (e.tagName === "IMG" && (e.naturalWidth <= 2 || e.getBoundingClientRect().width <= 2)) return true;   // píxeles de seguimiento
        if (e.tagName === "IFRAME" && e.getBoundingClientRect().width <= 2) return true;
        return cs.visibility === "hidden";
      }
      if (cs.backgroundImage && cs.backgroundImage.includes("url(") && e.getBoundingClientRect().height > 30) return false;
      for (const h of e.childNodes) {
        if (h.nodeType === 3) { if (h.data.trim() && !esEtiqueta(h.data)) return false; }
        else if (h.nodeType === 1 && !SIN_TEXTO.has(h.tagName.toUpperCase())) { if (!mirar(h)) return false; }
      }
      return true;
    };
    try { return mirar(el); } catch { return false; }
  }
  /** Oculta el contenedor más alto (hasta 7 niveles) que queda vacío alrededor de un anuncio quitado. */
  const colapsados = new Set();
  function colapsar(desde) {
    let ultimo = null, n = desde;
    for (let i = 0; i < 7 && n && n.nodeType === 1 && !NUNCA.has(n.tagName.toUpperCase()); i++) {
      if ((n !== desde && TOPE.has(n.tagName.toUpperCase())) || !vacio(n)) break;
      ultimo = n;
      n = n.parentElement;
    }
    if (ultimo && ultimo !== desde) { ocultar(ultimo, "c"); colapsados.add(ultimo); }
    else if (ultimo) ocultar(ultimo);
    return !!ultimo;
  }
  /** Si la web llena después un contenedor colapsado (contenido que llega tarde), vuelve a verse. */
  function revisarColapsados(nodos) {
    for (const c of colapsados) {
      if (!c.isConnected) { colapsados.delete(c); continue; }
      if (!nodos.some((n) => c.contains(n))) continue;
      // Solo si llega texto de verdad (un iframe de anuncio que llega tarde no devuelve el hueco)
      const txt = [...c.querySelectorAll(":not(script):not(style):not(noscript)")].reduce((t, e) => t + [...e.childNodes].filter((h) => h.nodeType === 3 && !esEtiqueta(h.data)).map((h) => h.data.trim()).join(""), "");
      if (txt.length < 20) continue;
      c.removeAttribute(ATR); c.style.removeProperty("display");
      if (vacio(c)) { ocultar(c, "c"); continue; }
      colapsados.delete(c); estado.ocultos--; estado.restaurados = (estado.restaurados || 0) + 1;
    }
  }

  // ── Iframes e imágenes bloqueados ──────────────────────────────────────────────────────────
  // El marco sirve, en lugar de lo que el relé no ha dejado pasar, un documento vacío (<html data-iceberg-bloqueado>)
  // o una imagen transparente de 7×3 px. Si llega otra cosa que no se puede leer, también es un error.
  const semillas = new Set();
  function iframeBloqueado(f) {
    try {
      const d = f.contentDocument;
      if (!d) { const s = N.getAttr.call(f, "src") || ""; return /\/~\/|%3A%2F%2F/i.test(s); }   // página de error del navegador
      const h = d.documentElement;
      return !!h && (h.hasAttribute("data-iceberg-bloqueado") || !!d.querySelector("[data-iceberg-bloqueo]"));
    } catch { return false; }
  }
  const imgBloqueada = (i) => i.naturalWidth === 7 && i.naturalHeight === 3;
  function mirarMedio(el) {
    const t = el.tagName;
    const src = N.getAttr.call(el, "src") || "";
    // Un iframe de un dominio que ya ha fallado en esta pestaña: fuera sin esperar (las imágenes, cada una al fallar)
    if (t === "IFRAME" && src && bloqueado(src)) { ocultar(el); semillas.add(el); return; }
    if (t === "IFRAME" && iframeBloqueado(el)) { ocultar(el); semillas.add(el); }
    if (t === "IMG" && el.complete && imgBloqueada(el)) { ocultar(el); semillas.add(el); }
  }
  // load/error no suben: se escuchan en captura en el documento
  document.addEventListener("load", (e) => {
    const el = e.target;
    if (el?.tagName === "IFRAME" || el?.tagName === "IMG") { mirarMedio(el); if (semillas.size) programar(); }
  }, true);
  document.addEventListener("error", (e) => {
    const el = e.target;
    if (!el || el === document || !el.tagName) return;
    if (el.tagName === "IMG") { ocultar(el); semillas.add(el); programar(); }   // nunca el icono de imagen rota
    else if (el.tagName === "SCRIPT" && bloqueado(N.getAttr.call(el, "src"))) { semillas.add(el); programar(); }
  }, true);

  // ── Tandas ────────────────────────────────────────────────────────────────────────────────
  let cola = [], temporizador = 0, primera = 0;
  const etiquetas = new Set();   // etiquetas «Publicidad» cuyo contenedor aún no está vacío (el anuncio puede quitarse luego)
  const sospechosos = new Map(); // contenedores con clase o id de anuncio → veces revisados
  function programar() {
    const ahora = Date.now();
    if (!primera) primera = ahora;
    N.clearTimeout(temporizador);
    // Espera a que paren los cambios (60 ms) pero como mucho 120 ms desde el primero
    temporizador = N.setTimeout(tanda, ahora - primera > 120 ? 0 : 60);
  }
  function fichas(el, nuevas, marcados) {
    const id = el.id;
    if (id) {
      if (ids.has(id)) { nuevas.push(`#${esc(id)}`); marcados.push(el); }
      if (porFicha[`#${id}`] && !vistas.has(`#${id}`)) { vistas.add(`#${id}`); nuevas.push(...porFicha[`#${id}`].split("\n")); }
    }
    const cl = el.classList;
    if (cl && cl.length) {
      for (const c of cl) {
        if (clases.has(c)) { if (!vistas.has(`.${c}`)) { vistas.add(`.${c}`); nuevas.push(`.${esc(c)}`); } marcados.push(el); }
        if (porFicha[`.${c}`] && !vistas.has(`+.${c}`)) { vistas.add(`+.${c}`); nuevas.push(...porFicha[`.${c}`].split("\n")); }
      }
    }
    if ((id || (cl && cl.length)) && !sospechosos.has(el) && pareceAnuncio(el) && !respetarCebo(el)) sospechosos.set(el, 0);
  }
  function tanda() {
    const t0 = performance.now();
    temporizador = 0; primera = 0;
    estado.tandas++;
    ponerHoja();
    if (pendientes.length) anadirReglas(pendientes.splice(0));
    const nuevas = [], marcados = [];
    const lote = new Set(cola); cola = [];
    fuera: for (const raiz of lote) {
      if (!raiz.isConnected) continue;
      // Si un antepasado también está en la tanda, ya se mira con él
      for (let a = raiz.parentElement; a; a = a.parentElement) if (lote.has(a)) continue fuera;
      fichas(raiz, nuevas, marcados);
      if (raiz.firstElementChild) for (const el of raiz.querySelectorAll("[id],[class]")) fichas(el, nuevas, marcados);
      const medios = raiz.tagName === "IFRAME" || raiz.tagName === "IMG" ? [raiz] : raiz.querySelectorAll ? raiz.querySelectorAll("iframe,img") : [];
      for (const m of medios) mirarMedio(m);
      // Etiquetas de anuncio: textos cortos
      const tw = N.createTreeWalker.call(document, raiz, 4 /* SHOW_TEXT */);
      for (let tn = tw.currentNode.nodeType === 3 ? tw.currentNode : tw.nextNode(); tn; tn = tw.nextNode()) {
        if (tn.data.length <= 40 && esEtiqueta(tn.data)) {
          const e = tn.parentElement;
          if (e && !e.closest("a,button,select,option,label,nav,footer,li,h1,h2,h3,form,[contenteditable]")) etiquetas.add(e);
        }
      }
    }
    if (nuevas.length) anadirReglas(nuevas);
    if (colapsados.size) revisarColapsados([...lote]);
    // Ya con las reglas puestas: colapsar alrededor de lo oculto
    for (const el of marcados) if (el.isConnected) semillas.add(el);
    for (const el of semillas) if (el.isConnected) colapsar(el);
    semillas.clear();
    for (const [el, n] of sospechosos) {
      if (!el.isConnected || el.hasAttribute(ATR) || n > 8) { sospechosos.delete(el); continue; }
      if (vacio(el)) { colapsar(el); sospechosos.delete(el); } else sospechosos.set(el, n + 1);
    }
    for (const e of etiquetas) {
      if (!e.isConnected || e.closest(`[${ATR}]`)) { etiquetas.delete(e); continue; }
      if (colapsar(e)) etiquetas.delete(e);
    }
    estado.ms += performance.now() - t0;
  }

  const obs = new N.MO((registros) => {
    for (const r of registros) for (const n of r.addedNodes) if (n.nodeType === 1) { if (!respetarCebo(n)) cola.push(n); }
    if (cola.length) programar();
  });
  obs.observe(document, { childList: true, subtree: true });
  ponerHoja();
  cola.push(document.documentElement);
  programar();
  // Los anuncios que se quedan a medias (etiqueta y hueco reservado) se revisan un rato: al cargar y algo después
  let repasos = 0;
  const repasar = () => { if (etiquetas.size || sospechosos.size) programar(); if (++repasos < 6) N.setTimeout(repasar, 2500); };
  w.addEventListener("load", () => N.setTimeout(repasar, 500));
})(/*REGLAS*/"{}");
