// Parche a @mercuryworkshop/scramjet-controller 0.1.0 (AGPL-3.0-only): ver parches/README.md.
// El controlador pasa los cuerpos de petición y respuesta como ReadableStream por postMessage (página ⇄
// service worker ⇄ páginas reescritas), poniéndolos en la lista de transferencia. Safari/WebKit no
// soporta «transferable streams»: postMessage lanza «DataCloneError: The object can not be cloned» y el
// service worker responde 500 a todo lo que no es HTML/JS/CSS reescrito (imágenes, fuentes, wasm…).
// Arreglo, con detección de capacidad: en el RpcHelper (el único sitio por donde pasan esos mensajes), si
// el navegador no puede transferir un ReadableStream, cada stream del mensaje se sustituye por un
// MessagePort y se bombea por trozos (Uint8Array copiados y transferidos); al otro lado se reconstruye un
// ReadableStream. Conserva el streaming (respuestas largas, SSE) y la cancelación. En Chrome (que sí
// transfiere streams) no cambia nada. Idempotente.
// Uso: node marco/parches/controller-streams-safari.mjs [ruta a node_modules]  (por defecto marco/node_modules)
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const nm = process.argv[2] || join(import.meta.dirname, "../node_modules");
const dir = join(nm, "@mercuryworkshop/scramjet-controller/dist");
const ficheros = ["controller.api.js", "controller.sw.js", "controller.inject.js"];
const MARCA = "/*iceberg:streams-safari*/";

// Se inserta al principio del IIFE de cada fichero (ámbito local: no se ve desde las webs reescritas).
// Guarda MessagePort.prototype.postMessage antes de que Scramjet lo enganche en las páginas reescritas.
const shim = `${MARCA}const __icbStreams=(()=>{
const RS=self.ReadableStream,MC=self.MessageChannel,pm=MessagePort.prototype.postMessage,K="$icebergStream";
let nativo;
function soporta(){if(nativo!==void 0)return nativo;try{const c=new MC(),s=new RS();pm.call(c.port1,s,[s]);c.port1.close();c.port2.close();nativo=!0}catch(e){nativo=!1}return nativo}
function plano(x){if(x===null||typeof x!=="object")return!1;if(Array.isArray(x))return!0;const p=Object.getPrototypeOf(x);return p===Object.prototype||p===null}
function aPuerto(s){const c=new MC(),p=c.port1,l=s.getReader();let fin=!1;
p.onmessage=e=>{if(e.data&&e.data.t==="cancel"){fin=!0;l.cancel(e.data.r).catch(()=>{});p.close()}};
(async()=>{try{for(;;){const{done:d,value:v}=await l.read();if(fin)return;if(d)break;
if(v instanceof ArrayBuffer||ArrayBuffer.isView(v)){const u=new Uint8Array(v.byteLength);u.set(v instanceof ArrayBuffer?new Uint8Array(v):new Uint8Array(v.buffer,v.byteOffset,v.byteLength));pm.call(p,{t:"d",v:u},[u.buffer])}
else pm.call(p,{t:"d",v:v})}
pm.call(p,{t:"end"})}catch(e){if(!fin)pm.call(p,{t:"err",m:String(e&&e.message||e)})}})();
return c.port2}
function dePuerto(p){return new RS({start(ctl){p.onmessage=e=>{const d=e.data;if(!d)return;
if(d.t==="d")ctl.enqueue(typeof d.v==="string"?new TextEncoder().encode(d.v):d.v);
else if(d.t==="end"){ctl.close();p.close()}else if(d.t==="err"){ctl.error(Error(d.m));p.close()}}},
cancel(r){pm.call(p,{t:"cancel",r:String(r)});p.close()}})}
function sust(x,puertos,n){if(x instanceof RS){const p=aPuerto(x);puertos.push(p);return{[K]:p}}
if(n>6||!plano(x))return x;let y=x;for(const k of Object.keys(x)){const v=x[k],w=sust(v,puertos,n+1);if(w!==v){if(y===x)y=Array.isArray(x)?x.slice():Object.assign({},x);y[k]=w}}return y}
function rev(x,n){if(n>6||!plano(x))return x;if(x[K]instanceof MessagePort)return dePuerto(x[K]);
for(const k of Object.keys(x)){const v=x[k],w=rev(v,n+1);if(w!==v)x[k]=w}return x}
return{enviar(d,t){if(!RS||soporta())return[d,t];const ps=[],d2=sust(d,ps,0);if(!ps.length)return[d,t];
return[d2,(t||[]).filter(x=>!(x instanceof RS)).concat(ps)]},revivir(d){return RS?rev(d,0):d},
async cuerpo(q){if(!RS||soporta()||!q.body)return q.body;if(q.method==="GET"||q.method==="HEAD")return null;const b=await q.arrayBuffer();return b.byteLength?b:null}}})();`;

// RpcHelper (@mercuryworkshop/rpc) minificado: constructor(a,b,c){this.methods=a,this.id=b,this.sendRaw=c}recieve(d){
const re = /constructor\((\w+),(\w+),(\w+)\)\{this\.methods=\1,this\.id=\2,this\.sendRaw=\3\}recieve\((\w+)\)\{/;
const cab = "var $scramjetController;(()=>{";
let fallo = false;
for (const f of ficheros) {
  const ruta = join(dir, f);
  const t = await readFile(ruta, "utf8");
  if (t.includes(MARCA)) { console.log(`${f}: ya parcheado`); continue; }
  if (!t.startsWith(cab) || !re.test(t)) { console.error(`${f}: no encuentro el RpcHelper (¿otra versión del controlador?)`); fallo = true; continue; }
  let nuevo = cab + shim + t.slice(cab.length).replace(re,
    (_, a, b, c, d) => `constructor(${a},${b},${c}){this.methods=${a},this.id=${b},this.sendRaw=(__m,__x)=>{const __r=__icbStreams.enviar(__m,__x);return ${c}(__r[0],__r[1])}}recieve(${d}){${d}=__icbStreams.revivir(${d});`);
  if (f === "controller.sw.js") {
    // route(): sin streams transferibles, el cuerpo de la petición se lee entero (ArrayBuffer). Así además
    // un POST vacío no llega como stream vacío (sin Content-Length → «411 Length Required»).
    const reRoute = /async function (\w+)\((\w+)\)\{try\{(.*?)body:\2\.request\.body,(.*?)\},\2\.request\.body instanceof ReadableStream\|\|\2\.request\.body instanceof ArrayBuffer\?\[\2\.request\.body\]:void 0\)/;
    if (!reRoute.test(nuevo)) { console.error(`${f}: no encuentro route() (¿otra versión del controlador?)`); fallo = true; continue; }
    nuevo = nuevo.replace(reRoute, (_, fn, ev, a, b) => `async function ${fn}(${ev}){try{const __b=await __icbStreams.cuerpo(${ev}.request);${a}body:__b,${b}},__b instanceof ReadableStream||__b instanceof ArrayBuffer?[__b]:void 0)`);
  }
  await writeFile(ruta, nuevo);
  console.log(`${f}: parcheado`);
}
process.exit(fallo ? 1 : 0);
