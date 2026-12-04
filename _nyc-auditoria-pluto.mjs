// Auditoria PLUTO: reclassifica por ownertype oficial e importa lotes
// públicos/isentos antes excluídos. Idempotente via fonte.ref.
// C=cidade, M=misto municipal, O=autoridade pública, P=privado,
// S=estado, X=isento, ''=desconhecido (geralmente privado).
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const NYC = "3662cc91-ab17-4a31-893c-690b0011b83c";
const db = new Database("banco/mestre-rpg.db");
db.pragma("busy_timeout = 60000");
const agora = Date.now();
const nid = () => randomUUID();
const boroTerr = JSON.parse(readFileSync("_nyc-fontes/boroughs.json", "utf8"));
const num = (s) => { const n = parseFloat(s); return Number.isFinite(n) ? n : 0; };

function parseCSV(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}

let IX = null;
const g = (r, k) => (r[IX[k]] ?? "").trim();

// bbl -> id dos lugares PLUTO já importados
const idPorBbl = new Map();
for (const r of db.prepare("select id, json_extract(data,'$.fonte.ref') ref from world_places where campaign_id=? and json_extract(data,'$.fonte.dataset')='PLUTO'").all(CID)) {
  idPorBbl.set(r.ref.slice(6), r.id); // remove "pluto:"
}
console.log("lotes já importados:", idPorBbl.size);

const ins = db.prepare(`insert into world_places (id,campaign_id,nome,tipo,place_type_id,organ_id,shop_id,territory_id,parent_id,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const updPriv = db.prepare(`update world_places set data=json_set(data,'$.origem.proprietarioTipo','privado','$.esfera','privado') where id=?`);
const updDesc = db.prepare(`update world_places set data=json_set(data,'$.origem.proprietarioTipo','desconhecido','$.esfera','desconhecido') where id=?`);
const updO = db.prepare(`update world_places set tipo='propriedade_publica', data=json_set(data,'$.origem.proprietarioTipo','publico','$.esfera','publico','$.natureza','instalacao') where id=?`);

const updX = db.prepare(`update world_places set tipo='propriedade_isenta', data=json_set(data,'$.origem.proprietarioTipo','isento','$.esfera','desconhecido','$.natureza','instalacao') where id=?`);

// classificação desejada por ownertype para lotes JÁ existentes:
// P->privado, ''->desconhecido, O->publico (corrige os 1.414 O importados como privados)
const TER_PRIV = { P: updPriv, "": updDesc, O: updO };
// lotes a importar agora: C,M,S,X
const TIPO_NOVO = { C: ["propriedade_publica", "publico"], M: ["propriedade_publica", "mista"], S: ["propriedade_publica", "publico"], O: ["propriedade_publica", "publico"], X: ["propriedade_isenta", "desconhecido"] };

let n = 0, upd = 0, insN = 0, skip = 0;
let loteUpd = [], loteIns = [];
const flush = () => {
  if (!loteUpd.length && !loteIns.length) return;
  db.transaction(() => {
    for (const [fn, id] of loteUpd) fn.run(id);
    for (const p of loteIns) ins.run(...p);
  })();
  upd += loteUpd.length; insN += loteIns.length;
  loteUpd.length = 0; loteIns.length = 0;
};

const rl = createInterface({ input: createReadStream("_nyc-fontes/pluto.csv"), crlfDelay: Infinity });
let first = true;
for await (const line of rl) {
  if (first) {
    first = false;
    IX = Object.fromEntries(line.split(",").map((h, i) => [h.trim().replace(/^"|"$/g, ""), i]));
    for (const k of ["ownertype", "bbl", "borough", "address"]) if (!(k in IX)) { console.error("falta", k); process.exit(1); }
    continue;
  }
  if (!line) continue;
  n++;
  const r = parseCSV(line);
  const ot = g(r, "ownertype");
  const bbl = g(r, "bbl");
  const id = idPorBbl.get(bbl);
  const novo = TIPO_NOVO[ot];
  if (id) {
    const fn = TER_PRIV[ot] || updDesc;
    loteUpd.push([fn, id]);
  } else if (novo) {
    const addr = g(r, "address").replace(/\s+/g, " ").trim();
    const [tipo, esfera] = novo;
    const nb = num(g(r, "numbldgs")), res = num(g(r, "resarea"));
    // mantem tipo funcional apenas para lotes com edificação residual? nao: tipo reflete natureza do registro
    const nome = addr ? `${addr} — ${bbl}` : `Imóvel ${bbl}`;
    const data = {
      endereco: addr || null,
      fonte: { dataset: "PLUTO", id: "64uk-42ks", ref: "pluto:" + bbl, url: "https://data.cityofnewyork.us/d/64uk-42ks", consultadoEm: "2026-12-03" },
      origem: {
        bbl, ownertype: ot || "(vazio)", proprietarioTipo: ot === "X" ? "isento" : "publico",
        ownername: g(r, "ownername") || null, landuse: g(r, "landuse") || null, lottype: g(r, "lottype") || null,
        yearbuilt: g(r, "yearbuilt") || null, unitsres: num(g(r, "unitsres")) || null, numfloors: num(g(r, "numfloors")) || null,
        areas: { lot: num(g(r, "lotarea")), bldg: num(g(r, "bldgarea")), res: res || null },
        zipcode: g(r, "zipcode") || null,
      },
      esfera, natureza: "instalacao",
    };
    loteIns.push([nid(), CID, nome.slice(0, 200), tipo, null, null, null,
      boroTerr[bbl.charAt(0)] ?? NYC, null, "restrito", JSON.stringify(data), 0, agora, agora]);
  } else skip++;
  if (loteUpd.length + loteIns.length >= 5000) flush();
}
flush();
console.log(`linhas:${n} atualizados:${upd} inseridos:${insN} skip:${skip}`);
writeFileSync("_nyc-fontes/manifest-pluto-auditoria.json", JSON.stringify({ atualizados: upd, inseridosPublicosIsentos: insN, skip, quando: new Date().toISOString() }));
