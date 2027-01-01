# Filtrado cosmético del marco

Cuando el relé bloquea la publicidad (filtro del centro en el Navegador, lista blanca en las apps), la web se queda con
el hueco: recuadro vacío, icono de imagen rota, la etiqueta «PUBLICIDAD» y, dentro de los iframes de anuncios, la página
«Bloqueada por tu centro». Este módulo lo limpia como un bloqueador de anuncios (uBlock, AdGuard): el espacio del anuncio
desaparece y la página se recompone. No decide qué se bloquea (eso sigue siendo el relé): solo oculta.

```
cosmetico/generar.mjs   listas → reglas.json (se ejecuta a mano y se sube el resultado; ver «Actualizar las reglas»)
cosmetico/reglas.json   reglas de ocultación: genéricas y de webs españolas (fuentes y versiones dentro)
cosmetico/pagina.js     se ejecuta en cada documento de la web (y en sus iframes)
cosmetico/marco.js      lado del marco: qué se sirve en lugar de lo que el relé no deja pasar
```

`construir.mjs` crea `dist/inyectar.js` = `controller.inject.js` + `pagina.js` con las reglas dentro, y `marco.js` lo pone
como `config.injectPath`: Scramjet lo inyecta al principio del `<head>` de cada documento, antes de envolver la página.
`dist/cosmetico.js` (= `marco.js`) lo carga `marco.html`.

## Qué hace

1. **Hoja de estilos** (`adoptedStyleSheets`, después de las de la web; `{display:none!important}` por regla):
   - reglas genéricas sin clase ni id (`[id^="div-gpt-ad"]`, `AMP-AD`…) y las del dominio (con sufijos y `dominio.*`),
     desde el principio (~550 reglas);
   - reglas `.clase` / `#id` (~13 400) **solo** cuando esa clase o id aparece en la página (como las «lowly generic» de
     uBlock): la hoja de una web suele quedarse en 560–600 reglas;
   - excepciones `#@#` y webs con `$generichide`/`$elemhide` respetadas; `:style()` solo en reglas de dominio y solo
     declaraciones sin `url()`.
2. **Lo bloqueado no deja hueco** (`marco.js`): si una petición falla en el controlador, a una imagen se le sirve una
   imagen transparente de 7×3 px (la página la reconoce y la oculta; nunca sale el icono roto) y a un iframe que está
   dentro de la web un documento vacío `<html data-iceberg-bloqueado>` (la página oculta el iframe). El documento
   principal sigue igual (Navegador: «Bloqueada por tu centro»). Los dominios que fallan se apuntan en
   `window.__icebergBloqueados` y los iframes de esos dominios se ocultan sin esperar.
3. **Contenedores vacíos**: desde cada cosa oculta, desde las etiquetas «Publicidad / Publicitat / Advertisement /
   Anuncio…» y desde los elementos con clase o id de anuncio (`ad`, `ads`, `gpt`, `dfp`, `publi`, `banner`…) se sube
   hasta 7 niveles y se oculta el contenedor más alto que **no tiene nada que ver**: ni texto (salvo esas etiquetas), ni
   imágenes, vídeo, iframes, fondos con imagen o controles visibles. Nunca `html`, `body` ni `main`, y al subir tampoco
   contenedores de maquetación con nombre propio (`aside`, `section`, `article`, `nav`, `header`, `footer`, `form`,
   listas, tablas). Si la web llena después con texto un contenedor colapsado (una barra lateral que carga tarde), vuelve
   a verse. Las etiquetas dentro de enlaces, botones, menús, pies o listas no cuentan (el enlace «Publicidad» del pie se
   queda).
4. **Cebos de detectores de bloqueadores** (Funding Choices de Google en elmundo.es y marca.com, y otros): un elemento
   vacío con clases de anuncio fuera de la pantalla o de 1 px. Si se oculta, la web tapa la página con «Parece que usas
   un bloqueador de anuncios»; se deja visible (no se ve: está fuera de la pantalla).

**Rendimiento**: un `MutationObserver` solo de nodos añadidos; los trata por tandas (espera 60 ms a que paren los
cambios, como mucho 120 ms), sin repetir los que ya cubre un antepasado de la misma tanda. Medido en portadas con mucha
publicidad: 50–135 ms de trabajo en total por página cargada (en 10–30 tandas). `inyectar.js` pesa ~280 KB (~83 KB con
gzip) y se cachea como el resto de estáticos.

## Actualizar las reglas

```sh
node cosmetico/generar.mjs            # descarga las tres listas y reescribe reglas.json
node cosmetico/generar.mjs <carpeta>  # o con easylist.txt, easylistspanish.txt y adguard-base.txt ya descargados
```

Revisar el diff de `reglas.json` (crece poco de una versión a otra) y probar con `medir/` antes de desplegar. Licencias y
autores de las listas: `AVISOS.md` (GPL-3.0, compatible con la AGPL-3.0 del marco).

## Límites

- Sin scriptlets (`+js(...)`) ni filtros procedurales (`:has-text`, `:upward`…): algunas webs con antibloqueo por
  script pueden seguir quejándose.
- Los anuncios de dominios que el filtro del centro deja pasar se ocultan solo si alguna regla o la heurística de
  contenedores los cubre (p. ej. los de Google Ad Manager sí: `div-gpt-ad…`).
