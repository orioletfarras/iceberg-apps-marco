// Parche a @mercuryworkshop/scramjet 2.1.0 (AGPL-3.0-only): ver parches/README.md.
// Scramjet guarda el localStorage/sessionStorage de cada web como «<host>@<clave>» y lo envuelve en un Proxy
// (packages/core/src/client/dom/storage.ts). Dos fallos en ese envoltorio:
//   · key(i) devolvía el VALOR de la i-ésima clave, no su nombre. Quien recorre el almacenamiento con
//     length/key(i) (p. ej. Flutter/Dart: window.localStorage.keys) lee después getItem(valor) → null.
//     Google Earth, en la segunda visita (ya con datos guardados), fallaba con «Null check operator used
//     on a null value» y se quedaba en la pantalla de carga, en Chrome y en Safari.
//   · clear() recorría los índices (for…in sobre un array) en vez de las claves: no borraba nada.
// Arreglo: key(i) devuelve el nombre sin el prefijo (o null), clear() usa for…of, y el filtro usa el
// prefijo completo «<host>@» (antes «ejemplo.com» también casaba «ejemplo.com.otro.net@…»). Idempotente.
// Uso: node marco/parches/scramjet-localstorage.mjs [ruta a node_modules]  (por defecto marco/node_modules)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const nm = process.argv[2] || join(import.meta.dirname, "../node_modules");
const dir = join(nm, "@mercuryworkshop/scramjet/dist");
const ficheros = ["scramjet.js", "scramjet.mjs", "scramjet_bundled.js", "scramjet_bundled.mjs"];
// case"clear":return()=>{for(let K in(0,S.BR)(T))K.startsWith(C.url.host)&&T.removeItem(K)};
// case"key":return I=>{let L=(0,S.BR)(T).filter(X=>X.startsWith(C.url.host));return T.getItem(L[I])};
// case"length":return(0,S.BR)(T).filter(Y=>Y.startsWith(C.url.host)).length;
const re = new RegExp(
  String.raw`case"clear":return\(\)=>\{for\(let (\w+) in\(0,(\w+)\.BR\)\((\w+)\)\)\1\.startsWith\((\w+)\.url\.host\)&&\3\.removeItem\(\1\)\};` +
  String.raw`case"key":return (\w+)=>\{let (\w+)=\(0,\2\.BR\)\(\3\)\.filter\((\w+)=>\7\.startsWith\(\4\.url\.host\)\);return \3\.getItem\(\6\[\5\]\)\};` +
  String.raw`case"length":return\(0,\2\.BR\)\(\3\)\.filter\((\w+)=>\8\.startsWith\(\4\.url\.host\)\)\.length;`);
const MARCA = `.url.host+"@"));return void 0!==`;
let fallo = false;
for (const f of ficheros) {
  const ruta = join(dir, f);
  const t = await readFile(ruta, "utf8");
  if (t.includes(MARCA)) { console.log(`${f}: ya parcheado`); continue; }
  if (!re.test(t)) { console.error(`${f}: no encuentro el Proxy de localStorage (¿otra versión de Scramjet?)`); fallo = true; continue; }
  await writeFile(ruta, t.replace(re, (_, k, s, tg, c, i, l, x, y) =>
    `case"clear":return()=>{for(let ${k} of(0,${s}.BR)(${tg}))${k}.startsWith(${c}.url.host+"@")&&${tg}.removeItem(${k})};` +
    `case"key":return ${i}=>{let ${l}=(0,${s}.BR)(${tg}).filter(${x}=>${x}.startsWith(${c}.url.host+"@"));return void 0!==${l}[${i}]?${l}[${i}].slice(${c}.url.host.length+1):null};` +
    `case"length":return(0,${s}.BR)(${tg}).filter(${y}=>${y}.startsWith(${c}.url.host+"@")).length;`));
  console.log(`${f}: parcheado`);
}
process.exit(fallo ? 1 : 0);
