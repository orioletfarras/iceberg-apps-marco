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

## scramjet-modulos-io.mjs (Scramjet 2.1.0) — todos los navegadores

- Síntoma: sport.es (y elperiodico.com, todo Prensa Ibérica: Nuxt) se veía un momento y se quedaba en blanco o con
  «Página no encontrada»; la pestaña sí tenía el título. En Chrome y en Safari.
- Causa: al reescribir una URL, Scramjet añade `$io=<origen de quien la reescribe>`. Con módulos ES eso da URLs
  distintas para el MISMO módulo según quién lo importe (la página o un chunk de su CDN), y el navegador lo evalúa dos
  veces (un módulo = una URL). Nuxt falla con «[nuxt] error caught during app initialization: Context conflict» y pinta
  su página de error encima de la portada que venía del servidor. Un navegador no hace eso: el Origin de un import es el
  del documento, no el del script que importa (Scramjet ya quita `$rfp` de los módulos por lo mismo).
- Arreglo: sin `$io` en las URLs de módulos, en los dos sitios donde se pone: `rewriteUrl` (JS) y la salida del
  reescritor wasm, que escribe él mismo `?%24module=module&%24io=<origen>` en los import/export estáticos (se quita de
  la cadena y se ponen los mismos espacios tras la comilla: la longitud no cambia y el mapa de la reescritura, que usa
  `Function.prototype.toString`, sigue cuadrando).
- Ficheros: los 4 de `dist/` de Scramjet. La caché de lo reescrito se invalida sola (su firma lleva la huella de
  Scramjet parcheado, `construir.mjs`). Proponer aguas arriba.

## Versión nueva del marco en Safari: no es un parche (`src/sw.js`, `src/marco.js`)

- Síntoma: tras publicar un marco nuevo, Safari seguía con el service worker viejo hasta cerrar Safari (Cmd+Q).
- Causa: Safari deja el SW nuevo «en espera» mientras haya marcos abiertos con el viejo, aunque pida `skipWaiting()`; y
  si cambia a mitad de sesión, la primera petición puede llegar al SW nuevo antes de que el controlador de Scramjet se
  le presente (no la encamina: 404).
- Arreglo: el SW atiende `{iceberg:"saltar-espera"}` (→ `skipWaiting()`); al empezar, si hay uno en espera, el marco se
  lo pide y espera 2 s a que tome el control; con el marco ya abierto, si aparece una versión nueva, la siguiente orden
  del escritorio («ir», «recargar») recarga SOLO ese marco directamente en la dirección de destino (la página no se
  pierde; una vez por marco). Comprobado en Chrome y WebKit (Playwright) cambiando `dist/sw.js` con el marco abierto.

## Redirecciones en Safari: no es un parche (`src/sw.js`)

- Síntoma: en el Navegador con Safari 17, escribir «sport.es» no abría nada (en Chrome sí). El relé registraba el
  `nav` y la conexión de sport.es (llegaba su 301) pero nunca `www.sport.es`. Igual con cualquier navegación que
  redirige: http → https, sin www → con www, acortadores, 302 de un inicio de sesión…
- Causa: Scramjet pide con `redirect: "manual"` y devuelve la 3xx con `Location` ya reescrita (`/~/sj/…/<url nueva>`)
  para que el navegador la siga y la URL nueva vuelva a pasar por el service worker y por el filtro del relé (cada host
  nuevo, su decisión). Chrome la sigue. Safari 17.6 NO sigue una redirección que un service worker da a la navegación
  de un iframe: la navegación se queda sin hacer, sin error (el WebKit 26.4 de Playwright sí la sigue).
- Arreglo (en `src/sw.js`, nuestro; ni Scramjet ni libcurl cambian): en WebKit, a una navegación con 301/302/303 (o
  307/308 de un GET) cuya `Location` es del marco, el SW contesta 200 con una página mínima que hace
  `location.replace(Location)`: misma URL nueva, sin entrada de más en el historial; como mucho 20 saltos en 10 s
  (bucle de redirecciones → «Demasiadas redirecciones»). `marco.js` no informa al escritorio de esa página
  (`data-iceberg-redireccion`): la barra pasa directamente a la URL final. Un 307/308 de un POST se deja al navegador
  (mantiene método y cuerpo). Las redirecciones a un dominio que el centro bloquea acaban en «Bloqueada por tu centro»
  igual que antes: la URL nueva va al relé, que la rechaza.
- Además (`src/marco.js`): 60 s como mucho hasta las cabeceras de cada petición por libcurl.js (Scramjet no le pasa
  señal de cancelación; se la pone el marco). Una petición que no contesta falla («No se ha podido abrir») en vez de
  quedarse pendiente para siempre.
- Y (`src/marco.js`): el motivo de bloqueo de una URL solo se informa si lo que se ve es la página de bloqueo. Antes, una
  URL que había fallado una vez seguía saliendo como bloqueada («red») aunque luego cargara.
- La caché (`src/cache.js`) solo guarda 200/203: ninguna 3xx (una 301 se podría guardar según RFC 9111; no hacerlo
  nunca es incorrecto) y lo que sí guarda va por la URL final.
- Prueba: `medir/redirecciones.mjs <chrome|webkit>` en iceberg-relay (sport.es, http://elmundo.es, 301/302/303/307/308
  a otro host, relativa, cadena de tres, un dominio bloqueado, un enlace a una redirección y el de un acortador en medio
  de una página, formularios POST con 303 y 307, y que la caché no tenga 3xx). Safari 17.6 real, a mano con el
  escritorio mínimo (`medir/escritorio-minimo.mjs`): sport.es, elmundo.es, 301/302/307 a otro host y 308 relativa.
- Se sabe: WebKit sigue un 307/308 de un formulario POST con POST pero sin el cuerpo (no cambia con esto; raro).
- Pendiente: mirarlo en Safari 18 y, si lo sigue, quitarlo para ese WebKit; proponerlo aguas arriba
  (MercuryWorkshop/scramjet-controller) como opción del controlador.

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
