// Parche a @mercuryworkshop/libcurl-transport 2.0.6 (libcurl.js 0.7.5 dentro; LGPL-3.0-or-later): ver parches/README.md.
// libcurl.js abre el WebSocket del relé (Wisp) solo cuando hace la primera petición, y el marco abría antes OTRO
// WebSocket para comprobar que el relé acepta el token: dos conexiones y dos apretones de manos (TCP + TLS + Upgrade,
// ~3 idas y vueltas a Núremberg) antes de pedir la web. Con `LibcurlClient.libcurl` (el objeto libcurl del paquete,
// que no se exportaba) el marco abre ya el WebSocket DE libcurl mientras registra el service worker; esa misma
// conexión es la comprobación y la primera petición la encuentra abierta. No cambia nada más. Idempotente.
// Uso: node marco/parches/libcurl-transport-wisp.mjs [ruta a node_modules]  (por defecto marco/node_modules)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const nm = process.argv[2] || join(import.meta.dirname, "../node_modules");
const dir = join(nm, "@mercuryworkshop/libcurl-transport/dist");
const ANTES = "var LibcurlClient = class {";
const DESPUES = "var LibcurlClient = class {\n  static get libcurl() { return libcurl; } // iceberg: parche libcurl-transport-wisp";
let fallo = false;
for (const f of ["index.js", "index.mjs"]) {
  const ruta = join(dir, f);
  const t = await readFile(ruta, "utf8");
  if (t.includes("iceberg: parche libcurl-transport-wisp")) { console.log(`${f}: ya parcheado`); continue; }
  if (t.split(ANTES).length !== 2 || !/\nvar libcurl = \(function\(\) \{/.test(t)) { console.error(`${f}: no encuentro LibcurlClient/libcurl (¿otra versión?)`); fallo = true; continue; }
  await writeFile(ruta, t.replace(ANTES, DESPUES));
  console.log(`${f}: parcheado`);
}
process.exit(fallo ? 1 : 0);
