// Genera cosmetico/reglas.json (filtrado cosmético del marco) a partir de listas públicas de bloqueo de anuncios.
// Solo reglas de ocultación CSS («##» y excepciones «#@#»): genéricas y las de dominios españoles (DOMINIOS, .es, .cat,
// .eus, .gal). Nada de scriptlets (+js), filtros procedurales (:has-text, :upward…), :style() ni filtrado de HTML.
//   node cosmetico/generar.mjs            descarga las listas y escribe cosmetico/reglas.json
//   node cosmetico/generar.mjs <carpeta>  usa <carpeta>/<fichero>.txt ya descargados (sin red)
// Licencias: EasyList y EasyList Spanish, GPLv3 o CC BY-SA 3.0; AdGuard Base, GPLv3. Compatibles con la AGPL-3.0 del
// marco (AGPL §13 / GPL §13). Autores y enlaces en AVISOS.md.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const FUENTES = [
  { id: "easylist", nombre: "EasyList", url: "https://easylist.to/easylist/easylist.txt", licencia: "GPL-3.0-or-later o CC BY-SA 3.0 (https://easylist.to/pages/licence.html)" },
  { id: "easylistspanish", nombre: "EasyList Spanish", url: "https://easylist-downloads.adblockplus.org/easylistspanish.txt", licencia: "GPL-3.0-or-later o CC BY-SA 3.0 (https://easylist.to/pages/licence.html)" },
  { id: "adguard-base", nombre: "AdGuard Base filter", url: "https://filters.adtidy.org/extension/ublock/filters/2.txt", licencia: "GPL-3.0 (https://github.com/AdguardTeam/AdguardFilters/blob/master/LICENSE)" },
];

// Webs muy usadas en España (y en clase) cuyas reglas específicas se incluyen aunque no acaben en .es/.cat/.eus/.gal.
const DOMINIOS = `elpais.com elmundo.es abc.es lavanguardia.com elconfidencial.com eldiario.es 20minutos.es marca.com as.com
sport.es mundodeportivo.com elperiodico.com larazon.es publico.es okdiario.com elespanol.com expansion.com cincodias.com
eleconomista.es europapress.es efe.com rtve.es antena3.com lasexta.com telecinco.es cuatro.com cope.es cadenaser.com
ondacero.es huffingtonpost.es lavozdegalicia.es elcorreo.com diariovasco.com heraldo.es lasprovincias.es levante-emv.com
ideal.es diariodesevilla.es sur.es laverdad.es hoy.es elnortedecastilla.es abc.com ara.cat elnacional.cat vilaweb.cat
naciodigital.cat ccma.cat 324.cat xataka.com genbeta.com applesfera.com motorpasion.com vitonica.com directoalpaladar.com
hipertextual.com muyinteresante.es nationalgeographic.com.es elhuffpost.com meneame.net forocoches.com idealista.com
fotocasa.es milanuncios.com wallapop.com infojobs.net eltiempo.es tiempo.com meteored.com aemet.es wordreference.com
rae.es spanishdict.com reverso.net deepl.com linguee.es educaplay.com genial.ly cerebriti.com mundoprimaria.com
vedoque.com tiching.com smartick.es liveworksheets.com wordwall.net quizlet.com kahoot.com superprof.es unprofesor.com
lifeder.com significados.com concepto.de definicion.de ejemplos.co caracteristicas.co euston96.com biografiasyvidas.com
historiaeweb.com sabermas.com wikipedia.org wikiwand.com uptodown.com softonic.com computerhoy.com hobbyconsolas.com
3djuegos.com vandal.net meristation.com eurogamer.es ign.com movistar.es sensacine.com filmaffinity.com ecartelera.com
diezminutos.es hola.com lecturas.com semana.es elle.com vogue.es cosmopolitan.com trendencias.com bebesymas.com
guiainfantil.com serpadres.es recetasgratis.net cocinatis.com directoalpaladar.com elcomidista.elpais.com
hoyesarte.com elcultural.com jotdown.es yorokobu.es muyhistoria.es lamenteesmaravillosa.com psicologiaymente.com
cuidateplus.marca.com webconsultas.com tuasaude.com okdiario.com elplural.com infolibre.es lamarea.com ctxt.es
naiz.eus berria.eus deia.eus noticiasdenavarra.com diariodenavarra.es farodevigo.es laopinioncoruna.es lne.es
elcomercio.es diariodemallorca.es ultimahora.es canarias7.es eldia.es laprovincia.es diariodeleon.es elnortedecastilla.es
diariodeburgos.es latribunadetoledo.es lanuevacronica.com informacion.es diarioinformacion.com levante-emv.com
superdeporte.es estadiodeportivo.com relevo.com besoccer.com transfermarkt.es futbolfantasy.com`.split(/\s+/).filter(Boolean);

const TLD_ES = /\.(es|cat|eus|gal)$/;
const PROCEDURAL = /:(-abp-|has-text|contains|xpath|upward|remove|matches-css|matches-path|matches-attr|matches-property|matches-media|min-text-length|watch-attr|others|if|if-not|nth-ancestor|remove-attr|remove-class)\b|\[-ext-/;

const esDeEspana = (d) => {
  d = d.replace(/^\*\./, "");
  return TLD_ES.test(d) || DOMINIOS.some((x) => d === x || d.endsWith(`.${x}`) || x.endsWith(`.${d}`));
};

/** Primer #id o .clase del primer compuesto (fuera de [] y ()); null si no hay. */
export function fichaDe(sel) {
  let prof = 0, i = 0;
  for (; i < sel.length; i++) {
    const c = sel[i];
    if (c === "[" || c === "(") prof++;
    else if (c === "]" || c === ")") prof--;
    else if (prof === 0 && (c === " " || c === ">" || c === "+" || c === "~")) break;
    else if (prof === 0 && (c === "#" || c === ".")) {
      const m = /^[#.]([A-Za-z_-][\w-]*)/.exec(sel.slice(i));
      if (m) return m[0];
    }
  }
  return null;
}

function selectorValido(s) {
  if (!s || s.length > 500) return false;
  if (/[{}]/.test(s) || s.startsWith("+js") || s.startsWith("^") || s.includes("\\")) return false;
  if (PROCEDURAL.test(s) || s.includes(":style(")) return false;
  return true;
}
/** «selector:style(declaraciones)» (uBlock/AdGuard) → «selector{declaraciones}»; null si no es eso o no es seguro. */
export function reglaEstilo(s) {
  const m = /^(.+):style\(([^(){}\\@]+)\)$/.exec(s);
  if (!m || !selectorValido(m[1]) || /url|expression|image|content/i.test(m[2])) return null;
  return `${m[1]}{${m[2].trim().replace(/;?$/, "")}}`;
}

export function analizar(textos) {
  const genericos = new Set();
  const excepcionesGlobales = new Set();
  const especificos = new Map();   // dominio → Set(selector)
  const excepciones = new Map();   // dominio → Set(selector)
  const sinGenericos = new Set();  // $generichide / $elemhide
  const anadir = (m, d, s) => { if (!m.has(d)) m.set(d, new Set()); m.get(d).add(s); };
  for (const texto of textos) {
    for (let linea of texto.split(/\r?\n/)) {
      linea = linea.trim();
      if (!linea || linea.startsWith("!") || linea.startsWith("[")) continue;
      const red = /^@@\|\|([a-z0-9.*-]+)\^?\$(.+)$/.exec(linea);
      if (red) {
        const op = red[2].split(",");
        if (op.some((o) => /^(generichide|ghide|elemhide|ehide)$/.test(o)) && !op.some((o) => o.startsWith("domain="))) sinGenericos.add(red[1]);
        continue;
      }
      const m = /^([^#]*)(##|#@#)(.+)$/.exec(linea);
      if (!m) continue;
      const [, doms, tipo, original] = m;
      // :style() solo en reglas de dominio («dominio##sel:style(…)»); se guardan como regla CSS entera
      const sel = doms && tipo === "##" && original.includes(":style(") ? reglaEstilo(original) : original;
      if (!sel || (!sel.includes("{") && !selectorValido(sel))) continue;
      const lista = doms ? doms.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean) : [];
      const positivos = lista.filter((d) => !d.startsWith("~"));
      const negativos = lista.filter((d) => d.startsWith("~")).map((d) => d.slice(1));
      if (tipo === "#@#") {
        if (!positivos.length) excepcionesGlobales.add(sel);
        else for (const d of positivos) anadir(excepciones, d, sel);
        continue;
      }
      if (!positivos.length) {
        if (sel.includes("{")) continue;
        genericos.add(sel);
        for (const d of negativos) anadir(excepciones, d, sel);
      } else {
        for (const d of positivos) if (esDeEspana(d)) anadir(especificos, d, sel);
      }
    }
  }
  for (const s of excepcionesGlobales) genericos.delete(s);

  // Genéricas: «simples» (.clase / #id solos), «por ficha» (se inyectan cuando aparece esa clase o id en la página)
  // y «siempre» (sin clase ni id en el primer compuesto: atributos, etiquetas…)
  const clases = [], ids = [], porFicha = {}, siempre = [];
  for (const s of [...genericos].sort()) {
    if (/^\.[A-Za-z_-][\w-]*$/.test(s)) { clases.push(s.slice(1)); continue; }
    if (/^#[A-Za-z_-][\w-]*$/.test(s)) { ids.push(s.slice(1)); continue; }
    const f = fichaDe(s);
    if (f) (porFicha[f] ??= []).push(s);
    else siempre.push(s);
  }
  const mapa = (m, filtro = () => true) => Object.fromEntries([...m].filter(([d]) => filtro(d)).sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => [d, [...v].sort().join("\n")]));
  const relevantes = (d) => esDeEspana(d);
  return {
    simples: { clases: clases.join(" "), ids: ids.join(" ") },
    porFicha: Object.fromEntries(Object.entries(porFicha).map(([k, v]) => [k, v.join("\n")])),
    siempre: siempre.join("\n"),
    dominios: mapa(especificos),
    // Excepciones de genéricas por dominio: solo las de webs de España (las demás no cambian nada aquí)
    excepciones: mapa(excepciones, relevantes),
    sinGenericos: [...sinGenericos].sort().join(" "),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const carpeta = process.argv[2];
  const textos = [];
  const fuentes = [];
  for (const f of FUENTES) {
    const t = carpeta ? await readFile(join(carpeta, `${f.id}.txt`), "utf8") : await (await fetch(f.url)).text();
    if (!/^\[Adblock|^! Title/m.test(t.slice(0, 2000))) throw new Error(`${f.nombre}: no parece una lista de filtros`);
    textos.push(t);
    const version = /^! Version:\s*(.+)$/m.exec(t)?.[1]?.trim() || "?";
    fuentes.push({ nombre: f.nombre, url: f.url, version, licencia: f.licencia });
  }
  const r = analizar(textos);
  const salida = { generado: new Date().toISOString().slice(0, 10), fuentes, ...r };
  const destino = join(import.meta.dirname, "reglas.json");
  const json = JSON.stringify(salida, null, 1) + "\n";
  await writeFile(destino, json);
  const n = (s) => (s ? s.split(/\s+|\n/).length : 0);
  console.log(`reglas.json: ${(json.length / 1024).toFixed(0)} KB · clases ${n(r.simples.clases)} · ids ${n(r.simples.ids)} · por ficha ${Object.values(r.porFicha).reduce((a, v) => a + v.split("\n").length, 0)} · siempre ${r.siempre.split("\n").length} · dominios ${Object.keys(r.dominios).length} · excepciones ${Object.keys(r.excepciones).length} · sin genéricos ${n(r.sinGenericos)}`);
}
