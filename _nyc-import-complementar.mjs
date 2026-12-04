// Importação complementar NYC — datasets oficiais menores:
//  - Post Offices USPS (bdha-6eqy, 230)
//  - NYCHA Public Housing Developments (phvi-damg, 214)
//  - NYC Community Boards (ruf7-3wgc, 59)
//  - Public Restrooms (i7jb-7jku, 1100)
// Idempotente via data.fonte.ref. Uso: node _nyc-import-complementar.mjs [--dry]
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const NYC = "3662cc91-ab17-4a31-893c-690b0011b83c";
const DRY = process.argv.includes("--dry");
const db = new Database("banco/mestre-rpg.db");
db.pragma("busy_timeout = 60000");
const agora = Date.now();
const nid = () => randomUUID();
const norm = (s) => (s || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
const boroTerr = JSON.parse(readFileSync("_nyc-fontes/boroughs.json", "utf8"));
const BORO_NOME = { MANHATTAN: "1", BRONX: "2", BROOKLYN: "3", QUEENS: "4", "STATEN ISLAND": "5", MANHATTAN_: "1" };
const terrDeBoro = (b) => boroTerr[BORO_NOME[(b || "").toUpperCase().trim()] || "0"] ?? NYC;

const organs = db.prepare("select id, nome, sigla from public_organs where campaign_id=?").all(CID);
const orgPor = new Map();
for (const o of organs) { orgPor.set("s:" + norm(o.sigla || ""), o.id); orgPor.set("n:" + norm(o.nome), o.id); }
const orgId = (s) => orgPor.get("s:" + norm(s)) ?? orgPor.get("n:" + norm(s)) ?? null;

const ja = new Set(db.prepare("select data from world_places where campaign_id=?").all(CID)
  .map((r) => { try { return JSON.parse(r.data || "{}").fonte?.ref; } catch { return null; } }).filter(Boolean));
const nomes = new Set(db.prepare("select nome from world_places where campaign_id=?").all(CID).map((r) => norm(r.nome)));

const insert = db.prepare(`insert into world_places (id,campaign_id,nome,tipo,place_type_id,organ_id,territory_id,parent_id,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
let stats = {};
function add(tipo, pt, organ, terr, nome, data, ref, soRef = false) {
  if (ja.has(ref)) { stats.pulados = (stats.pulados || 0) + 1; return; }
  if (!soRef && nomes.has(norm(nome))) { stats.nomeDup = (stats.nomeDup || 0) + 1; return; }
  if (!DRY) insert.run(nid(), CID, nome.slice(0, 200), tipo, pt, organ, terr, null, "livre", JSON.stringify(data), 0, agora, agora);
  ja.add(ref); nomes.add(norm(nome)); stats[tipo] = (stats[tipo] || 0) + 1;
}
async function socrata(id, params = "") {
  const out = [];
  for (let off = 0; ; off += 50000) {
    const r = await fetch(`https://data.cityofnewyork.us/resource/${id}.json?$limit=50000&$offset=${off}${params}`);
    const j = await r.json();
    out.push(...j);
    if (j.length < 50000) break;
  }
  return out;
}
const F = (ds, id, ref) => ({ dataset: ds, id, ref, url: `https://data.cityofnewyork.us/d/${id}`, consultadoEm: "2026-12-03" });

// 1) Post Offices (USPS) — sem campo borough → território NYC (associação pendente)
{
  const rows = await socrata("bdha-6eqy");
  console.log("post offices:", rows.length);
  const usps = orgId("USPS");
  for (const r of rows) {
    const nome = (r.name || "Post Office").trim();
    const addr = [r.housenum, r.streetname].filter(Boolean).join(" ");
    const ref = "usps:" + (r.bin || "") + ":" + norm(addr);
    add("correio", 89, usps, NYC, `${nome}${addr ? " — " + addr : ""}`, {
      endereco: addr || null, descricao: "Unidade do serviço postal federal (USPS).",
      fonte: F("Post Offices (USPS)", "bdha-6eqy", ref),
      origem: { bin: r.bin, bbl: r.bbl, zipcode: r.zip, url: r.url },
    }, ref);
  }
}
// 2) NYCHA developments — conjuntos habitacionais públicos
{
  const rows = await socrata("phvi-damg");
  console.log("nycha developments:", rows.length);
  const nycha = orgId("NYCHA");
  for (const r of rows) {
    const nome = (r.developmen || "NYCHA Development").trim();
    const ref = "nycha:" + (r.tds_num || "") + ":" + norm(nome);
    add("condominio", 6, nycha, terrDeBoro(r.borough), `NYCHA — ${nome}`, {
      endereco: nome, descricao: `Conjunto habitacional público NYCHA (${r.program || "?"}).`,
      fonte: F("NYCHA Public Housing Developments", "phvi-damg", ref),
      origem: { tdsNum: r.tds_num, borough: r.borough, program: r.program },
    }, ref, true);
  }
}
// 3) Community Boards — escritórios dos 59 conselhos
{
  const rows = await socrata("ruf7-3wgc");
  console.log("community boards:", rows.length);
  const cb = orgId("Community Boards");
  for (const r of rows) {
    const bNome = (r.borough || "").trim();
    const nome = `${bNome} ${r.community_board || "Community Board"}`.trim();
    const ref = "cb:" + (r.community_board_1 || "") + ":" + norm(r.borough);
    add("orgao", 93, cb, terrDeBoro(r.borough === "Staten Island" ? "STATEN ISLAND" : r.borough), nome, {
      endereco: r.cb_office_address || null, descricao: `Escritório do ${r.community_board} (${r.borough}).`,
      fonte: F("NYC Community Boards", "ruf7-3wgc", ref),
      origem: { board: r.community_board_1, phone: r.cb_office_phone, email: r.cb_office_email, website: typeof r.cb_website === "string" ? r.cb_website : r.cb_website?.url },
    }, ref);
  }
}
// 4) Public Restrooms — banheiros públicos (maioria em parques)
{
  const rows = await socrata("i7jb-7jku");
  console.log("restrooms:", rows.length);
  const parks = orgId("NYC Parks"); const dot = orgId("DOT");
  for (const r of rows) {
    const nome = (r.facility_name || "Banheiro público").trim();
    const ref = "wc:" + norm(nome) + ":" + (r.latitude || "") + ":" + (r.longitude || "");
    const op = (r.operator || "").toUpperCase();
    const organ = /PARK/.test(op) ? parks : /TRANSPORT|DOT/.test(op) ? dot : null;
    add("servico", null, organ, NYC, `${nome} — banheiro público`, {
      descricao: `Banheiro público (${r.location_type || "?"}; operador: ${r.operator || "?"}; status: ${r.status || "?"}).`,
      fonte: F("Public Restrooms", "i7jb-7jku", ref),
      origem: { operador: r.operator, status: r.status, tipoLocal: r.location_type, acessivel: r.accessibility, horario: r.hours_of_operation },
    }, ref, true);
  }
}
console.log("stats:", JSON.stringify(stats));
if (!DRY) writeFileSync("_nyc-fontes/manifest-complementar.json", JSON.stringify({ stats, quando: new Date().toISOString() }));
