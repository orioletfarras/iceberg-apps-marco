# Avisos de terceros

El marco (AGPL-3.0-only, `LICENSE`) incluye, además de Scramjet, scramjet-controller y libcurl.js (ver `/fuente.html`):

## Reglas de ocultación de anuncios (`cosmetico/reglas.json`)

El filtrado cosmético (`cosmetico/`) usa reglas de ocultación CSS («##» y sus excepciones «#@#», genéricas y de
dominios españoles) sacadas por `cosmetico/generar.mjs`, sin cambiar los selectores, de estas listas:

| Lista | Autores | Licencia |
|---|---|---|
| EasyList — https://easylist.to/easylist/easylist.txt | The EasyList authors (https://easylist.to/) | GPL-3.0-or-later o CC BY-SA 3.0 (https://easylist.to/pages/licence.html) |
| EasyList Spanish — https://easylist-downloads.adblockplus.org/easylistspanish.txt | The EasyList authors | GPL-3.0-or-later o CC BY-SA 3.0 |
| AdGuard Base filter — https://filters.adtidy.org/extension/ublock/filters/2.txt | AdGuard Software Ltd (https://github.com/AdguardTeam/AdguardFilters) | GPL-3.0 |

Se usan bajo la GPL-3.0, que la AGPL-3.0 permite combinar (AGPL §13, GPL-3.0 §13); `reglas.json` se distribuye con
el resto del código del marco bajo esas condiciones. La versión exacta de cada lista está en `reglas.json → fuentes`.
Las listas completas y su historial están en sus repositorios: https://github.com/easylist/easylist,
https://github.com/easylist/easylistspanish, https://github.com/AdguardTeam/AdguardFilters.
