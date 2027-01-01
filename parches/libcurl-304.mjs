// Parche a @mercuryworkshop/libcurl-transport 2.0.6 (libcurl.js 0.7.5 dentro; LGPL-3.0-or-later): ver parches/README.md.
// Una respuesta 304 Not Modified no acababa nunca: libcurl.js hace `new Response(cuerpo, {status: 304})` con un stream
// de cuerpo, el constructor lo rechaza (304 es un estado sin cuerpo, como 204 y 205, que sí trataba) y la promesa de
// fetch se queda sin resolver. La petición se quedaba colgada para siempre (y la página sin acabar de cargar) cuando
// una web, o la caché del marco al revalidar, mandaba If-None-Match / If-Modified-Since. Idempotente.
// Uso: node marco/parches/libcurl-304.mjs [ruta a node_modules]  (por defecto marco/node_modules)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const nm = process.argv[2] || join(import.meta.dirname, "../node_modules");
const dir = join(nm, "@mercuryworkshop/libcurl-transport/dist");
const ANTES = "if (response_info.status === 204 || response_info.status === 205) {";
const DESPUES = "if (response_info.status === 204 || response_info.status === 205 || response_info.status === 304) { // iceberg: parche libcurl-304";
let fallo = false;
for (const f of ["index.js", "index.mjs"]) {
  const ruta = join(dir, f);
  const t = await readFile(ruta, "utf8");
  if (t.includes("iceberg: parche libcurl-304")) { console.log(`${f}: ya parcheado`); continue; }
  if (t.split(ANTES).length !== 2) { console.error(`${f}: no encuentro el tratamiento de 204/205 (¿otra versión?)`); fallo = true; continue; }
  await writeFile(ruta, t.replace(ANTES, DESPUES));
  console.log(`${f}: parcheado`);
}
process.exit(fallo ? 1 : 0);
