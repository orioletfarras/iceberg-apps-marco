// Aplica todos los parches (README.md) sobre un node_modules: node parches/aplicar.mjs [ruta a node_modules]
// (por defecto marco/node_modules). Lo lanza `postinstall` en marco/ y en proto/. Sale con error si alguno falla.
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const nm = resolve(process.argv[2] || join(import.meta.dirname, "../node_modules"));
for (const p of ["scramjet-import-trustedtypes.mjs", "scramjet-regex-safari17.mjs", "controller-streams-safari.mjs", "scramjet-localstorage.mjs", "libcurl-transport-wisp.mjs", "libcurl-304.mjs", "scramjet-modulos-io.mjs"]) {
  execFileSync(process.execPath, [join(import.meta.dirname, p), nm], { stdio: "inherit" });
}
