// Parche a @mercuryworkshop/scramjet 2.1.0 (AGPL-3.0-only): ver parches/README.md («scramjet-modulos-io»).
// Al reescribir una URL, Scramjet añade `$io=<origen de quien la reescribe>`. Con módulos ES eso da URLs distintas para
// EL MISMO módulo según quién lo importe (la página: sin `$io` o `$io=https://www.sport.es`; un chunk de su CDN:
// `$io=https://estaticos-cds.prensaiberica.es`), y el navegador lo evalúa dos veces (un módulo = una URL). Nuxt
// (sport.es, elperiodico… todo Prensa Ibérica) falla con «Context conflict» y pinta su página de error: la portada se
// ve un momento y se queda en blanco («Página no encontrada»). Un navegador no hace eso: el Origin de un import es el
// del documento, no el del script que importa. Dos sitios:
//   1. rewriteUrl (JS: <script type=module>, modulepreload, import(), importmap, workers de módulo): sin `$io` si
//      isModule (Scramjet ya quita ahí `$rfp` por lo mismo).
//   2. el reescritor wasm, que escribe él mismo `?%24module=module&%24io=<origen>` en los import/export estáticos: se
//      quita `&%24io=<origen>` de la cadena y se pone el mismo número de espacios después de la comilla, para que la
//      longitud no cambie (el mapa de la reescritura, que usa Function.prototype.toString, sigue cuadrando).
// Idempotente. Uso: node marco/parches/scramjet-modulos-io.mjs [ruta a node_modules]  (por defecto marco/node_modules)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const nm = process.argv[2] || join(import.meta.dirname, "../node_modules");
const dir = join(nm, "@mercuryworkshop/scramjet/dist");
const MARCA = "/*iceberg:modulos-io*/";

// 1. r.origin.origin!==t.prefix.origin&&c.set(n.QP.initiatorOrigin,r.origin.origin)
const RE_URL = /(\w+)\.origin\.origin!==(\w+)\.prefix\.origin&&(\w+)\.set\((\w+)\.QP\.initiatorOrigin,\1\.origin\.origin\)/g;
// 2. let{js:u,map:g,scramtag:d,errors:p}=n;   (salida del wasm: texto o bytes)
const RE_WASM = /let\{js:(\w+),map:(\w+),scramtag:(\w+),errors:(\w+)\}=(\w+);/g;
// Quita &%24io=<origen codificado> tras ?%24module=module y lo compensa con espacios tras la comilla de cierre
const SIN_IO = `(x)=>{const Q=/(\\?%24module=module)&%24io=[A-Za-z0-9.%\\-]+(["'\`])/g;`
  + `if(typeof x==="string")return x.indexOf("?%24module=module&%24io=")<0?x:x.replace(Q,(m,a,c)=>a+c+" ".repeat(m.length-a.length-1));`
  + `if(!(x instanceof Uint8Array))return x;`
  + `const P=[63,37,50,52,109,111,100,117,108,101,61,109,111,100,117,108,101,38,37,50,52,105,111,61];let y=null;`
  + `for(let i=x.indexOf(63);i>=0&&i<x.length;i=x.indexOf(63,i+1)){let k=0;while(k<P.length&&x[i+k]===P[k])k++;if(k<P.length)continue;`
  + `let j=i+P.length;while(j<x.length){const b=x[j];if((b>=48&&b<=57)||(b>=65&&b<=90)||(b>=97&&b<=122)||b===37||b===46||b===45)j++;else break;}`
  + `const q=x[j];if(j===i+P.length||(q!==34&&q!==39&&q!==96))continue;if(!y)y=x.slice();`
  + `y[i+17]=q;y.fill(32,i+18,j+1);i=j;}return y||x}`;

let fallo = false;
for (const f of ["scramjet.js", "scramjet.mjs", "scramjet_bundled.js", "scramjet_bundled.mjs"]) {
  const ruta = join(dir, f);
  const t = await readFile(ruta, "utf8");
  if (t.includes(MARCA)) { console.log(`${f}: ya parcheado`); continue; }
  let n1 = 0, n2 = 0;
  let nuevo = t.replace(RE_URL, (todo, ...g) => {
    const pos = g.at(-2);
    // La variable de opciones de la misma función: la del «X?.isModule&&…set(…isModule…)» justo antes
    const m = [...t.slice(Math.max(0, pos - 800), pos).matchAll(/(\w+)\?\.isModule&&\w+\.set\(\w+\.QP\.isModule,"module"\)/g)].at(-1);
    if (!m) return todo;
    n1++;
    return `${MARCA}!${m[1]}?.isModule&&${todo}`;
  });
  nuevo = nuevo.replace(RE_WASM, (todo, js) => { n2++; return `${todo}${MARCA}${js}=(${SIN_IO})(${js});`; });
  if (n1 !== 1 || n2 !== 1) { console.error(`${f}: esperaba 1 y 1 sitios, encuentro ${n1} y ${n2} (¿otra versión de Scramjet?)`); fallo = true; continue; }
  await writeFile(ruta, nuevo);
  console.log(`${f}: parcheado`);
}
process.exit(fallo ? 1 : 0);
