# Parches a Scramjet

Scramjet (`@mercuryworkshop/scramjet`) es AGPL-3.0-only. Nuestra copia modificada se publica: cada
cambio queda aquí, como script idempotente que se aplica sobre el paquete de npm tras `npm install`
(`parches/aplicar.mjs`, que lanza `postinstall` en `marco/` y en `proto/`).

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
