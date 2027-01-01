// Construye el marco estático en marco/dist/ (lo que se despliega en Vercel, proyecto «iceberg-apps»).
//   node construir.mjs                → producción (frame-ancestors: solo el escritorio y sus previews)
//   PRUEBAS=1 node construir.mjs      → además http://localhost:3000 (la maqueta de iceberg-online en local)
//   RELE=wss://…                      → otro relé (por defecto el de Hetzner)
// Los ficheros de terceros salen de node_modules YA PARCHEADOS (postinstall: parches/aplicar.mjs).
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const aqui = import.meta.dirname;
const dist = join(aqui, "dist");
const nm = (p) => join(aqui, "node_modules", p);
const RELE = process.env.RELE || "wss://relay.91-99-78-127.sslip.io";
const PRUEBAS = !!process.env.PRUEBAS;

// Quién puede enmarcar el marco y darle tokens. El escritorio y sus previews de Vercel
// (iceberg-online-<algo>-baby-penguin-sls-projects.vercel.app) y, en pruebas, la maqueta en local.
const ESCRITORIO = "https://online.iceberg.penwin.cloud";
const PREVIEW = "https://iceberg-online(-[a-z0-9-]+-baby-penguin-sls-projects)?\\.vercel\\.app";
const LOCAL = "http://localhost:3000";
const escritorios = [`^${ESCRITORIO.replace(/\./g, "\\.")}$`, `^${PREVIEW}$`, ...(PRUEBAS ? [`^${LOCAL}$`] : [])];

const terceros = {
  "scram/scramjet.js": "@mercuryworkshop/scramjet/dist/scramjet.js",
  "scram/scramjet.wasm": "@mercuryworkshop/scramjet/dist/scramjet.wasm",
  "controller/controller.api.js": "@mercuryworkshop/scramjet-controller/dist/controller.api.js",
  "controller/controller.inject.js": "@mercuryworkshop/scramjet-controller/dist/controller.inject.js",
  "controller/controller.sw.js": "@mercuryworkshop/scramjet-controller/dist/controller.sw.js",
  "clients/libcurl-client.js": "@mercuryworkshop/libcurl-transport/dist/index.js",
};

// Cabeceras. Vercel no deja elegir el valor por User-Agent con una variable, pero sí aplicar una regla solo si la
// cabecera coincide (`has`): la segunda regla cambia COEP a «require-corp» en Safari/WebKit (no tiene «credentialless»).
// frame-ancestors: la CSP no admite «iceberg-online-*.vercel.app»; con `has` sobre Referer (la página que enmarca;
// el escritorio manda su origen: strict-origin-when-cross-origin) se deja SOLO ese origen de preview. Sin Referer o con
// otro, solo el escritorio de producción. Además marco.js solo acepta tokens de esos orígenes (rele.json).
const ancestros = [ESCRITORIO, ...(PRUEBAS ? [LOCAL] : [])].join(" ");
const comunes = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
  { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
  { key: "Document-Isolation-Policy", value: "isolate-and-credentialless" },
  { key: "Content-Security-Policy", value: `frame-ancestors ${ancestros}` },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Vary", value: "User-Agent, Referer" },
];
const vercel = {
  $schema: "https://openapi.vercel.sh/vercel.json",
  cleanUrls: false,
  trailingSlash: false,
  headers: [
    { source: "/(.*)", headers: comunes },
    {
      source: "/(.*)",
      has: [{ type: "header", key: "referer", value: `(?<preview>${PREVIEW})/.*` }],
      headers: [{ key: "Content-Security-Policy", value: `frame-ancestors ${ancestros} :preview` }],
    },
    {
      source: "/(.*)",
      has: [{ type: "header", key: "user-agent", value: ".*AppleWebKit/.*" }],
      missing: [{ type: "header", key: "user-agent", value: ".*(Chrome|Chromium|Edg)/.*" }],
      headers: [{ key: "Cross-Origin-Embedder-Policy", value: "require-corp" }],
    },
    { source: "/(marco\\.html|marco\\.js|cache\\.js|sw\\.js|rele\\.json)", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    { source: "/(scram|controller|clients)/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }] },
  ],
};

// Vaciar dist/ sin tocar .vercel (el enlace con el proyecto de Vercel)
await mkdir(dist, { recursive: true });
for (const f of await readdir(dist)) if (f !== ".vercel") await rm(join(dist, f), { recursive: true, force: true });
for (const f of ["marco.html", "marco.js", "cache.js", "sw.js", "fuente.html", "index.html"]) await cp(join(aqui, "src", f), join(dist, f));
for (const [destino, origen] of Object.entries(terceros)) {
  await mkdir(join(dist, destino, ".."), { recursive: true });
  await cp(nm(origen), join(dist, destino));
}
// Filtrado cosmético (cosmetico/): /inyectar.js = controller.inject.js + cosmetico/pagina.js con sus reglas (lo que
// Scramjet inyecta en cada documento, config.injectPath) y /cosmetico.js, el lado del marco
const reglas = JSON.parse(await readFile(join(aqui, "cosmetico/reglas.json"), "utf8"));
for (const k of ["generado", "fuentes"]) delete reglas[k];
const pagina = (await readFile(join(aqui, "cosmetico/pagina.js"), "utf8")).replace('/*REGLAS*/"{}"', () => JSON.stringify(JSON.stringify(reglas)));
await writeFile(join(dist, "inyectar.js"), `${await readFile(nm(terceros["controller/controller.inject.js"]), "utf8")}\n;${pagina}`);
await cp(join(aqui, "cosmetico/marco.js"), join(dist, "cosmetico.js"));
await cp(join(aqui, "AVISOS.md"), join(dist, "AVISOS.txt"));
await cp(join(aqui, "LICENSE"), join(dist, "LICENSE.txt"));
// version: huella de Scramjet, el controlador (ya parcheados) y cache.js. La caché de lo reescrito (cache.js) la usa
// en su clave: con otro Scramjet u otros parches, lo reescrito antes no se reutiliza.
const huella = createHash("sha256");
for (const f of ["scram/scramjet.js", "scram/scramjet.wasm", "controller/controller.api.js", "controller/controller.inject.js", "cache.js"]) huella.update(await readFile(join(dist, f)));
const version = huella.digest("hex").slice(0, 12);
const rele = { rele: RELE, escritorios, version };
await writeFile(join(dist, "rele.json"), JSON.stringify(rele, null, 2) + "\n");
// Y dentro de marco.html (una petición menos al abrir cada ventana o pestaña)
const html = await readFile(join(dist, "marco.html"), "utf8");
if (!html.includes("<!--RELE-->")) throw new Error("marco.html sin <!--RELE-->");
await writeFile(join(dist, "marco.html"), html.replace("<!--RELE-->", `<script>self.__RELE = ${JSON.stringify(rele)};</script>`));
await writeFile(join(dist, "vercel.json"), JSON.stringify(vercel, null, 2) + "\n");
console.log(`dist/ listo (relé ${RELE}${PRUEBAS ? ", PRUEBAS: también " + LOCAL : ""})`);
