// Parche a @mercuryworkshop/scramjet 2.1.0 (AGPL-3.0-only): ver parches/README.md.
// El reescritor de CSS usa modificadores de expresión regular en línea, `(?i:url)` (ES2025), que Safari 17
// no entiende: «SyntaxError: Invalid regular expression: unrecognized character after (?» al cargar
// scramjet.js, y todo lo demás falla después ($scramjet no existe → «Right side of assignment cannot be
// destructured» en el controlador). `(?:[Uu][Rr][Ll])` es exactamente equivalente. Idempotente.
// Uso: node marco/parches/scramjet-regex-safari17.mjs [ruta a node_modules]  (por defecto marco/node_modules)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const nm = process.argv[2] || join(import.meta.dirname, "../node_modules");
const dir = join(nm, "@mercuryworkshop/scramjet/dist");
const ficheros = ["scramjet.js", "scramjet.mjs", "scramjet_bundled.js", "scramjet_bundled.mjs"];
let fallo = false;
for (const f of ficheros) {
  const ruta = join(dir, f);
  const t = await readFile(ruta, "utf8");
  const n = t.split("(?i:url)").length - 1;
  if (n === 0) {
    if (t.includes("(?:[Uu][Rr][Ll])")) console.log(`${f}: ya parcheado`);
    else { console.error(`${f}: no encuentro (?i:url) (¿otra versión de Scramjet?)`); fallo = true; }
    continue;
  }
  await writeFile(ruta, t.replaceAll("(?i:url)", "(?:[Uu][Rr][Ll])"));
  console.log(`${f}: parcheado (${n})`);
}
// Cualquier otro modificador en línea también rompería Safari 17: avisar si aparece en otra versión.
for (const f of ficheros) if (/\(\?[ims-]+:/.test(await readFile(join(dir, f), "utf8"))) { console.error(`${f}: quedan modificadores (?flags:…)`); fallo = true; }
process.exit(fallo ? 1 : 0);
