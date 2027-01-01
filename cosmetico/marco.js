// Filtrado cosmético, lado del marco (AGPL-3.0-only, ver /fuente.html). Lo carga marco.html antes que marco.js.
//
// Cuando el relé no deja pasar algo (el filtro del centro en el Navegador, la lista blanca en las apps) la petición
// falla en el controlador de Scramjet. Para que la web no enseñe el icono de imagen rota ni un recuadro con la página
// de error dentro de un anuncio:
//   · imagen → una imagen transparente de 7×3 px (la página la reconoce y la oculta, cosmetico/pagina.js);
//   · iframe DENTRO de la web (anuncios) → un documento vacío marcado (<html data-iceberg-bloqueado>), que la página
//     oculta; el documento principal de la pestaña sigue como siempre (Navegador: «Bloqueada por tu centro»);
//   · lo demás (scripts, fetch…) sigue fallando igual.
// Y apunta el dominio en window.__icebergBloqueados: la página oculta los iframes e imágenes de ese dominio sin
// esperar a que fallen.
//
// marco.js: icebergCosmetico.enganchar(frame, iframe) ANTES de los otros plugins del error (el del Navegador mira
// props.setResponse y no pisa lo de aquí).
(function () {
  "use strict";
  const bloqueados = new Set();
  window.__icebergBloqueados = bloqueados;
  const IMAGEN = '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="3"/>';
  const VACIO = "<!doctype html><html data-iceberg-bloqueado><head><meta charset=\"utf-8\"><style>html,body{margin:0;background:transparent}</style></head><body></body></html>";
  const getAttr = Element.prototype.getAttribute;

  /** ¿Es la dirección de un iframe que está dentro de la web (y no la propia pestaña)? Busca en el árbol de iframes. */
  function anidado(raiz, url) {
    const vistos = new Set();
    const buscar = (doc, nivel) => {
      if (!doc || nivel > 6) return false;
      for (const f of doc.getElementsByTagName("iframe")) {
        const src = getAttr.call(f, "src");
        try { if (src && new URL(src, doc.baseURI).href === url) return true; } catch { /* nada */ }
        let d = null;
        try { d = f.contentDocument; } catch { /* nada */ }
        if (d && !vistos.has(d)) { vistos.add(d); if (buscar(d, nivel + 1)) return true; }
      }
      return false;
    };
    try { return buscar(raiz.contentDocument, 0); } catch { return false; }
  }

  function enganchar(frame, iframe) {
    const plugin = new $scramjet.Plugin("iceberg-cosmetico");
    plugin.tap(frame.hooks.error.request, (ctx, props) => {
      const req = ctx?.rawrequest;
      if (!req || props.setResponse) return;
      let real = "";
      try { real = decodeURIComponent(new URL(req.rawUrl, location.href).pathname.replace(/^.*?(https?%3A%2F%2F)/i, "$1")); } catch { /* nada */ }
      let dominio = "";
      try { dominio = new URL(real).hostname; } catch { /* nada */ }
      if (dominio) bloqueados.add(dominio);
      if (req.destination === "image") {
        props.suppressError = true;
        props.setResponse = { body: IMAGEN, status: 200, statusText: "OK", headers: [["content-type", "image/svg+xml"], ["cache-control", "no-store"]] };
      } else if ((req.destination === "iframe" || req.destination === "frame") && anidado(iframe, new URL(req.rawUrl, location.href).href)) {
        props.suppressError = true;
        props.setResponse = { body: VACIO, status: 200, statusText: "OK", headers: [["content-type", "text/html; charset=utf-8"], ["cache-control", "no-store"]] };
      }
    });
  }
  window.icebergCosmetico = { enganchar, bloqueados };
})();
