# iceberg-apps-marco · marco de apps de Iceberg OS online

Licencia: **AGPL-3.0-only** (`LICENSE`). Esta carpeta está pensada para publicarse tal cual como repo público aparte
(`orioletfarras/iceberg-apps-marco`, ver «Publicarlo» abajo): solo contiene el marco, los parches a Scramjet y cómo se
construye; nada del escritorio ni del relé.

El escritorio de Iceberg OS online (`iceberg-online`) abre en una ventana, con un iframe a
`https://iceberg-apps.vercel.app/marco.html?app=<id>&url=<url>[&aislada=1]`, las webs del catálogo que no se dejan
enmarcar. El marco registra un service worker (Scramjet 2.1.0 + `scramjet-controller`) que reescribe la web y la trae
con libcurl.js (TLS dentro del navegador) por el relé Wisp `wss://…/wisp/<app>/<token>/`.

```
src/marco.html, src/marco.js   el marco (protocolo con el escritorio: cabecera de marco.js)
src/sw.js                      service worker: Scramjet + cabeceras de aislamiento en lo que sirve
src/fuente.html, index.html    enlace al código fuente (AGPL §13) y portada
parches/                       parches a Scramjet y al controlador (parches/README.md), aplicados en postinstall
construir.mjs                  → dist/ (estáticos + rele.json + vercel.json con las cabeceras)
```

## Construir y desplegar

```sh
npm ci                         # aplica los parches (postinstall)
node construir.mjs             # dist/ de producción
cd dist && vercel deploy --prod          # proyecto «iceberg-apps» (equipo baby-penguin-sls-projects)
# Pruebas contra la maqueta de iceberg-online en http://localhost:3000 (sale como preview, no toca producción):
PRUEBAS=1 node construir.mjs && cd dist && vercel deploy
```

`RELE=wss://…` cambia el relé (por defecto `wss://relay.91-99-78-127.sslip.io`; cuando exista,
`wss://relay.iceberg.penwin.cloud`). `dist/.vercel` guarda el enlace con el proyecto y `construir.mjs` no lo borra.

## Cabeceras (dist/vercel.json)

| Cabecera | Valor | Por qué |
|---|---|---|
| `Cross-Origin-Embedder-Policy` | `credentialless`; **`require-corp` en Safari/WebKit** (regla `has`/`missing` sobre `User-Agent`) | WebKit no tiene `credentialless`. Todo lo que carga el marco es suyo o sale del SW (que pone CORP) |
| `Document-Isolation-Policy` | `isolate-and-credentialless` | Chrome 137+: el marco queda `crossOriginIsolated` aunque el escritorio que lo enmarca no lo esté (Google Earth). El SW la pone también en los documentos que sirve |
| `Cross-Origin-Opener-Policy` | `same-origin` | Aislamiento cuando el marco es la página principal |
| `Cross-Origin-Resource-Policy` | `cross-origin` | |
| `Content-Security-Policy` | `frame-ancestors https://online.iceberg.penwin.cloud` (+ la preview que enmarca) | La CSP no admite `iceberg-online-*.vercel.app`: una regla `has` sobre `Referer` (el escritorio manda su origen) añade **solo** ese origen si es una preview de `iceberg-online` del equipo. Con `PRUEBAS=1`, también `http://localhost:3000` |
| `Referrer-Policy` | `no-referrer` | Las webs no ven el marco como referente |

Comprobado con `curl -A` y `-e` contra Vercel: Chrome → `credentialless`; Safari → `require-corp`; Referer de preview →
se añade solo esa preview; Referer de otra web de `vercel.app` → solo producción.

## Token del relé y protocolo con el escritorio

El relé exige un token corto firmado por iceberg-online (`v1.<exp>.<HMAC-SHA256(secreto, "v1\n<app>\n<exp>")>`, 10 min,
`relay/token.go`). El marco nunca lo recibe en la dirección: lo pide al escritorio por `postMessage` (`token?`) y solo
acepta la respuesta de `window.parent` con un origen de `rele.json → escritorios`. libcurl.js abre siempre
`${rele}/wisp/<app>/` y `marco.js` añade el token vigente al crear cada WebSocket (una reconexión usa uno fresco). Antes
de navegar, abre y cierra un WebSocket de prueba: si el relé no contesta o rechaza la app o el token, avisa `error`
(`rele`) y el escritorio abre la web en pestaña. Mensajes: cabecera de `src/marco.js`.

## Navegador (`app=navegador`)

`marco.html?app=navegador&url=<url>` es una pestaña del Navegador de Iceberg OS online: el relé no aplica una lista
blanca sino el **filtro PenwinSafe del centro** de quien navega (token v2 con el centro, firmado por iceberg-online).
Además de lo de las apps, el marco:

- dice al escritorio la dirección real y el título de la página (`navegacion`) en cada carga y en los cambios de las
  webs de una sola página, y las ventanas nuevas (`target=_blank`, `window.open`) como `nueva-pestana` (no se abren
  ventanas sueltas fuera del escritorio);
- obedece `ir`, `atras`, `adelante` y `recargar` del escritorio (historial real del iframe de Scramjet);
- si una página (documento) no carga, pregunta al relé por qué (`/filtro/navegador/<token>/?d=<dominio>`) y enseña
  dentro de la pestaña «Bloqueada por tu centro», «Esta web no existe», «No se ha podido comprobar» (el filtro no
  contesta: se bloquea) o «No se ha podido abrir». Quien bloquea es el relé; el marco solo lo explica.

- manda los enlaces a YouTube (que pide iniciar sesión a la IP del relé) al escritorio (`externa`), que los abre sin relé.

Diagnóstico (todas las apps, `diag`): cada navegación (dominio, ruta sin query, URL, código HTTP, ms), «listo», errores
JS de la página y del propio marco (mensaje y «dominio · fichero»), peticiones que fallan, desafíos anti-robots
(Cloudflare/Turnstile/reCAPTCHA/hCaptcha detectados por el DOM) y cierres del WebSocket del relé con su código. Nunca
contenido de la página. El escritorio decide qué guarda y qué envía (iceberg-online, `docs/diagnostico-proxy.md`).

Mensajes: cabecera de `src/marco.js`.

## Publicarlo (propuesta; aún no hecho)

1. Crear `orioletfarras/iceberg-apps-marco` **público** con el contenido de esta carpeta (sin `node_modules/` ni `dist/`):
   `git subtree split --prefix marco -b marco-publico && git push git@github.com:orioletfarras/iceberg-apps-marco.git marco-publico:main`.
2. Desplegar desde ese repo (Vercel enlazado al repo público, o `vercel deploy` desde `dist/` como ahora) y que
   `src/fuente.html` apunte a la versión exacta desplegada (etiqueta o commit).
3. Mantenerlo solo con lo que es AGPL o se combina con Scramjet en la misma página (marco, SW, parches). El relé
   (`relay/`, Go), el escritorio y el punto central siguen privados: hablan con el marco por URL, `postMessage` y un
   protocolo de red (Wisp, CC-BY), son programas separados (ver `docs/fase1.md`, «Licencias»).
4. Proponer aguas arriba los parches (`parches/README.md`) para poder quitarlos.
