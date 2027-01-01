# Parches a Scramjet y a libcurl-transport

Scramjet (`@mercuryworkshop/scramjet`) es AGPL-3.0-only y libcurl.js (dentro de `libcurl-transport`) LGPL-3.0-or-later.
Nuestras copias modificadas se publican: cada cambio queda aquí, como script idempotente que se aplica sobre el
paquete de npm tras `npm install` (`parches/aplicar.mjs`, que lanza `postinstall` en `marco/` y en `proto/`).

## scramjet-import-trustedtypes.mjs (Scramjet 2.1.0)

- Síntoma: Google Earth (Flutter web) se quedaba en blanco con «Failed to download any of the
  following CanvasKit URLs».
- Causa: Scramjet reescribe `import(x)` como `$scramjet$import(base, x)`, y esa función hace
  `x.includes(":")`. Flutter pasa un `TrustedScriptURL` (política de Trusted Types
  «flutter-engine»), que no es una cadena → `TypeError: n.includes is not a function`, y el
  cargador de CanvasKit lo toma como fallo de descarga.
- Arreglo: `x = String(x)` al principio, igual que hace el `import()` nativo (ToString).
- Ficheros: `dist/scramjet.js`, `scramjet.mjs`, `scramjet_bundled.js`, `scramjet_bundled.mjs`
  (los `.map` no se tocan).
- Pendiente: proponerlo aguas arriba (MercuryWorkshop/scramjet) y quitarlo cuando lo incorporen.

## scramjet-regex-safari17.mjs (Scramjet 2.1.0) — Safari 17

- Síntoma: en Safari 17.6, «No se ha podido abrir: Right side of assignment cannot be destructured».
- Causa: el reescritor de CSS usa modificadores de regex en línea `(?i:url)` (ES2025). Safari 17 no los
  entiende: `scramjet.js` no llega a cargar («Invalid regular expression: unrecognized character after (?»),
  `$scramjet` no existe y el controlador falla al desestructurarlo.
- Arreglo: `(?i:url)` → `(?:[Uu][Rr][Ll])`, equivalente. Avisa si aparece otro modificador en línea.
- Ficheros: los mismos 4 de `dist/`. Proponer aguas arriba.

## controller-streams-safari.mjs (scramjet-controller 0.1.0) — Safari/WebKit

- Síntoma: en Safari/WebKit, «DataCloneError: The object can not be cloned» repetido y 500 del service
  worker en todo lo que no es HTML/JS/CSS reescrito (imágenes, fuentes, wasm…).
- Causa: página ⇄ service worker ⇄ páginas reescritas se pasan los cuerpos como `ReadableStream` en la
  lista de transferencia de `postMessage`; WebKit no tiene «transferable streams».
- Arreglo (con detección de capacidad, una vez): en el `RpcHelper` (por donde pasan todos esos mensajes),
  si el navegador no puede transferir un stream, cada `ReadableStream` del mensaje se cambia por un
  `MessagePort` y se envía por trozos (`Uint8Array` copiados y transferidos), con fin, error y cancelación;
  al otro lado se reconstruye el `ReadableStream`. Conserva el streaming. En `route()` del SW, sin streams
  transferibles el cuerpo de la petición se lee entero como `ArrayBuffer` (y un POST vacío va sin cuerpo,
  como en Chrome). En Chrome no cambia nada.
- Ficheros: `dist/controller.api.js`, `controller.sw.js`, `controller.inject.js` (los `.map` no se tocan).

## scramjet-localstorage.mjs (Scramjet 2.1.0) — todos los navegadores

- Síntoma: Google Earth carga la primera vez y, en la segunda visita (con datos ya guardados), se queda en
  la pantalla de carga con «Null check operator used on a null value». En Chrome y en Safari.
- Causa: en el Proxy de `localStorage`/`sessionStorage` de Scramjet, `key(i)` devolvía el valor de la
  clave en vez de su nombre (Dart recorre el almacenamiento con `length`/`key(i)` y luego hace
  `getItem(nombre)` → null). Además `clear()` recorría índices (`for…in`) y no borraba nada.
- Arreglo: `key(i)` devuelve el nombre sin el prefijo `<host>@` (o null), `clear()` con `for…of`, y el
  filtro usa el prefijo completo `<host>@`. Proponer aguas arriba.

## libcurl-304.mjs (libcurl-transport 2.0.6, libcurl.js 0.7.5 dentro) — todos los navegadores

- Síntoma: algunas páginas no acababan nunca de cargar (RTVE o una segunda búsqueda en DuckDuckGo se quedaban
  «cargando» 60 s): peticiones sin respuesta ni error. Pasaba con cualquier petición condicional (If-None-Match /
  If-Modified-Since) que el servidor contestaba con 304 Not Modified: la de una web y, sobre todo, las que hace la
  caché del marco al revalidar (`src/cache.js`).
- Causa: libcurl.js construye `new Response(cuerpo, {status})` con un stream de cuerpo para todas las respuestas
  menos 204 y 205; con 304 (otro estado sin cuerpo) el constructor lanza un TypeError dentro de su callback y la
  promesa de `fetch` no se resuelve nunca.
- Arreglo: 304 con cuerpo `null`, como 204 y 205.
- Ficheros: `@mercuryworkshop/libcurl-transport/dist/index.js` e `index.mjs` (llevan libcurl.js dentro). LGPL-3.0:
  la copia modificada se publica con este parche. Proponer aguas arriba (ading2210/libcurl.js).

## libcurl-transport-wisp.mjs (libcurl-transport 2.0.6) — todos los navegadores

- Qué: `LibcurlClient.libcurl` devuelve el objeto `libcurl` del paquete (antes no se exportaba). No cambia nada más.
- Para qué: el marco abre YA la conexión Wisp de libcurl.js (`libcurl.wisp.WispConnection`, la misma que usarán todas
  las peticiones) mientras termina el service worker, y esa conexión es la comprobación de que el relé acepta el
  token. Antes abría un WebSocket aparte solo para comprobarlo y libcurl abría otro con la primera petición: dos veces
  TCP + TLS + Upgrade (~3 idas y vueltas a Núremberg) antes de pedir la web. Sin el parche, `marco.js` vuelve a lo de
  antes (`sondearRele`).
- Ficheros: los mismos dos.

## Scramjet: la caché no es un parche

La caché persistente (`src/cache.js`) usa la API de plugins de Scramjet (`frame.hooks.fetch`: `intercept`, `request`,
`preresponse`, `response`) y no toca su código. Se descartó apagar `sourcemaps` solo para Earth con `siteFlags`: el
reescritor decide por la URL de cada script y el cliente por la de la página, y un script de otro dominio en la página
de Earth acaba llamando a `$scramjet$pushsourcemap` sin que exista (Earth no arranca). Haría falta cambiarlo en Scramjet.

## Safari: lo que se ha comprobado (31-12-2026)

- Safari 17.6 real y WebKit de Playwright (26.4): RAE, Canva, Wordwall y Google Earth cargan y se usan dentro
  del marco, también con el escritorio en otro «site» (service worker en iframe de terceros, particionado:
  funciona). libcurl.js (wasm) funciona en WebKit.
- `COEP: credentialless` no existe en WebKit: `proto/servidor.mjs` manda `require-corp` a Safari/WebKit (y el
  SW igual). Con eso `crossOriginIsolated` y `SharedArrayBuffer` funcionan en Safari cuando el marco es la
  página principal o el escritorio también está aislado (`ESCRITORIO_AISLADO=1`). Safari carga Earth incluso
  sin aislamiento; Chrome necesita el escritorio aislado (o abrir el marco solo).
- Para probar en Safari sin WebDriver: `DEPURAR=1 node servidor.mjs` (en `proto/`) y abrir
  `http://localhost:3000/?app=<id>&url=<url>&prueba=1`; el marco manda a la consola del servidor errores,
  estado y el resultado de un uso básico (`apps/depurar.js`). En WebKit/Chrome: `medir/webkit.mjs` y
  `medir/usar.mjs`.
