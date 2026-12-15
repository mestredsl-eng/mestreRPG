// Importação cadastral NYC — PLUTO (64uk-42ks): lotes/imóveis privados.
// world_places tipo residencial/comercial/industria/terreno; dono em data.origem.
// Idempotente via fonte.ref = "pluto:"+bbl. Uso: node _nyc-import-pluto.mjs [--dry] [--limit N]
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const NYC = "3662cc91-ab17-4a31-893c-690b0011b83c";
const DRY = process.argv.includes("--dry");
const LIM = (() => { const i = process.argv.indexOf("--limit"); return i > 0 ? +process.argv[i + 1] : Infinity; })();
const db = new Database("banco/mestre-rpg.db");
db.pragma("busy_timeout = 60000");
const agora = Date.now();
const nid = () => randomUUID();
const boroTerr = JSON.parse(readFileSync("_nyc-fontes/boroughs.json", "utf8"));
const BORO = { "1": "1", "2": "2", "3": "3", "4": "4", "5": "5" };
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

const ins = db.prepare(`insert into world_places (id,campaign_id,nome,tipo,place_type_id,organ_id,shop_id,territory_id,parent_id,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const jaRefs = new Set(db.prepare("select data from world_places where campaign_id=?").all(CID)
  .map((r) => { try { return JSON.parse(r.data || "{}").fonte?.ref; } catch { return null; } }).filter(Boolean));

let n = 0, ok = 0, skip = 0, pub = 0, lote = [];
const flush = () => {
  if (!lote.length) return;
  if (!DRY) db.transaction(() => { for (const p of lote) ins.run(...p); })();
  ok += lote.length; lote.length = 0;
  if (ok % 100000 < 5000) console.log("progresso:", ok);
};

const rl = createInterface({ input: createReadStream("_nyc-fontes/pluto.csv"), crlfDelay: Infinity });
let first = true;
for await (const line of rl) {
  if (first) {
    first = false;
    IX = Object.fromEntries(line.split(",").map((h, i) => [h.trim().replace(/^"|"$/g, ""), i]));
    for (const k of ["ownertype", "bbl", "borough", "address", "numbldgs", "resarea", "comarea", "factryarea", "garagearea", "officearea"]) {
      if (!(k in IX)) { console.error("coluna ausente:", k); process.exit(1); }
    }
    continue;
  }
  if (!line) continue;
  if (++n > LIM) break;
  const r = parseCSV(line);
  const ot = g(r, "ownertype");
  if (ot !== "" && ot !== "P" && ot !== "O") { pub++; continue; }
  const bbl = g(r, "bbl");
  const ref = "pluto:" + bbl;
  if (jaRefs.has(ref)) { skip++; continue; }
  const addr = g(r, "address").replace(/\s+/g, " ").trim();
  const nb = num(g(r, "numbldgs"));
  const res = num(g(r, "resarea")), com = num(g(r, "comarea")), fac = num(g(r, "factryarea")), gar = num(g(r, "garagearea")), off = num(g(r, "officearea"));
  const tipo = nb === 0 ? "terreno" : res > 0 ? "residencial" : (fac > 0 || gar > 0) ? "industria" : "comercial";
  const nome = addr ? `${addr} — ${bbl}` : `Imóvel ${bbl}`;
  const data = {
    endereco: addr || null,
    fonte: { dataset: "PLUTO", id: "64uk-42ks", ref, url: "https://data.cityofnewyork.us/d/64uk-42ks", consultadoEm: "2026-12-03" },
    origem: {
      bbl, ownername: g(r, "ownername") || null, landuse: g(r, "landuse") || null,
      lottype: g(r, "lottype") || null, yearbuilt: g(r, "yearbuilt") || null,
      unitsres: num(g(r, "unitsres")) || null, numfloors: num(g(r, "numfloors")) || null,
      areas: { lot: num(g(r, "lotarea")), bldg: num(g(r, "bldgarea")), res: res || null, com: com || null, office: off || null, retail: num(g(r, "retailarea")) || null, factry: fac || null },
      zipcode: g(r, "zipcode") || null,
    },
  };
  lote.push([nid(), CID, nome.slice(0, 200), tipo, null, null, null,
    boroTerr[BORO[g(r, "borough")] || "0"] ?? NYC, null, "restrito",
    JSON.stringify(data), 0, agora, agora]);
  jaRefs.add(ref);
  if (lote.length >= 5000) flush();
}
flush();
console.log(`linhas:${n} publicos:${pub} ok:${ok} skip:${skip}`);
if (!DRY) writeFileSync("_nyc-fontes/manifest-pluto.json", JSON.stringify({ ok, pub, skip, quando: new Date().toISOString() }));
