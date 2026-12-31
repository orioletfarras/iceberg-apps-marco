// Parche a @mercuryworkshop/scramjet 2.1.0 (AGPL-3.0-only): ver parches/README.md.
// import() reescrito ($scramjet$import) hacía `especificador.includes(":")` sin convertirlo a cadena;
// con Trusted Types el especificador es un TrustedScriptURL y fallaba con «n.includes is not a function».
// El import() nativo convierte el especificador con ToString: hacemos lo mismo. Idempotente.
// Uso: node marco/parches/scramjet-import-trustedtypes.mjs [ruta a node_modules]  (por defecto marco/node_modules)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const nm = process.argv[2] || join(import.meta.dirname, "../node_modules");
const dir = join(nm, "@mercuryworkshop/scramjet/dist");
const ficheros = ["scramjet.js", "scramjet.mjs", "scramjet_bundled.js", "scramjet_bundled.mjs"];
// value:function(BASE,ESP){let X=new Y.xP(ESP,BASE).href;return ESP.includes(":")
const re = /(value:function\((\w+),(\w+)\)\{)(let \w+=new \w+\.xP\(\3,\2\)\.href;return \3\.includes\(":"\))/;
let fallo = false;
for (const f of ficheros) {
  const ruta = join(dir, f);
  const t = await readFile(ruta, "utf8");
  if (/value:function\((\w+),(\w+)\)\{\2=String\(\2\);let \w+=new \w+\.xP\(\2,\1\)/.test(t)) { console.log(`${f}: ya parcheado`); continue; }
  if (!re.test(t)) { console.error(`${f}: no encuentro el importfn (¿otra versión de Scramjet?)`); fallo = true; continue; }
  await writeFile(ruta, t.replace(re, "$1$3=String($3);$4"));
  console.log(`${f}: parcheado`);
}
process.exit(fallo ? 1 : 0);
