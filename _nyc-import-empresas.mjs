// Importação cadastral NYC — DCWP Issued Licenses (w7w3-xahh).
// Empresa (companies) por business_unique_id; loja (shops) por
// (empresa,endereço); world_place por loja. Idempotente via fonte.ref.
// Uso: node _nyc-import-empresas.mjs [--dry] [--limit N]
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const NYC = "3662cc91-ab17-4a31-893c-690b0011b83c";
const DRY = process.argv.includes("--dry");
const LIM = (() => { const i = process.argv.indexOf("--limit"); return i > 0 ? +process.argv[i + 1] : Infinity; })();
const db = new Database("banco/mestre-rpg.db");
db.pragma("busy_timeout = 60000");
const agora = Date.now();
const nid = () => randomUUID();
const norm = (s) => (s || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
const boroTerr = JSON.parse(readFileSync("_nyc-fontes/boroughs.json", "utf8"));
const BORO = { MANHATTAN: "1", BRONX: "2", BROOKLYN: "3", QUEENS: "4", "STATEN ISLAND": "5" };
const terrDe = (b) => boroTerr[BORO[(b || "").toUpperCase().trim()] || "0"] ?? NYC;

function parseCSV(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}
const CAT_PT = [
  [/restaurant|food|bakery|deli|pizzeria|cafe|bar\b|liquor|eatery|catering|snack/i, "restaurante", 17],
  [/store|shop|retail|dealer|outlet|market|newsstand|vendor|goods/i, "comercio", 23],
  [/hotel|motel|lodging|hostel/i, "hotel", 31],
  [/garage|parking/i, "estacionamento", 59],
  [/gas|fuel|petroleum/i, "posto", 52],
  [/car wash|auto/i, "oficina", 57],
  [/tow/i, "guincho", 58],
  [/pharmacy|drug/i, "farmacia", 43],
  [/storage/i, "industria", 73],
  [/home improvement|construction|contractor|plumb|electric|roofing|pain/i, "servico", null],
  [/locksmith|key|watch|jewel/i, "servico", 37],
  [/electronics|appliance|computer|phone/i, "comercio", 23],
  [/furniture|mattress|home furnishing/i, "comercio", 23],
  [/clothing|apparel|shoe|fashion|jewelry/i, "comercio", 23],
  [/secondhand|pawn|thrift|consignment/i, "comercio", 23],
  [/tobacco|cigarette|vape|smoke/i, "comercio", 21],
  [/employment|staffing|talent|job/i, "servico", 38],
  [/insurance|bail|bond|collection|legal|notary|process/i, "servico", 38],
  [/travel|tour|guide|ticket/i, "servico", 34],
  [/salon|barber|beauty|nail|spa|tattoo|massage/i, "salao", 35],
  [/laundry|dry clean|linen/i, "lavanderia", 36],
  [/print|sign|graphic|photo/i, "servico", 37],
  [/real estate|property|apartment|rental/i, "imobiliaria", 40],
  [/bank|credit|financial|loan|mortgage|atm/i, "banco", 74],
  [/medical|dental|clinic|health|veterinar|pet/i, "servico", 42],
  [/school|academy|tutor|education|training|dance|music lesson/i, "escola", 46],
  [/security|guard|detective|patrol/i, "servico", null],
  [/transport|delivery|courier|moving|taxi|limo|pedicab/i, "transporte", 61],
  [/distrib|wholesale|import|export|supplier/i, "comercio", 12],
];
function catPt(cat) {
  for (const [re, t, p] of CAT_PT) if (re.test(cat || "")) return { t, p };
  return { t: "comercio", p: 23 };
}

const lines = readFileSync("_nyc-fontes/dcwp_licenses.csv", "utf8").split("\n");
const H = lines[0].split(",");
const IX = Object.fromEntries(H.map((h, i) => [h.trim(), i]));
const g = (r, k) => (r[IX[k]] ?? "").trim();

// unidades = empresa+endereço (dedup entre tipos de licença)
const unidades = new Map(); // key -> {bizId,bizName,dba,cat,endereco,borough,licencas[],phone,apt}
const STATUS_OK = new Set(["Active", "Ready for Renewal"]);
for (let i = 1; i < lines.length; i++) {
  if (!lines[i]) continue;
  const r = parseCSV(lines[i]);
  const st = g(r, "License Status");
  if (!STATUS_OK.has(st)) continue;
  const biz = g(r, "Business Unique ID");
  const addr = [g(r, "Building Number"), g(r, "Street1"), g(r, "Street2")].filter(Boolean).join(" ");
  if (!biz || !addr) continue;
  const apt = [g(r, "Apt/Suite")].filter(Boolean).join(" ");
  const addrFull = (addr + (apt ? " " + apt : "")).replace(/\s+/g, " ").trim();
  const key = biz + "|" + norm(addrFull);
  const u = unidades.get(key) || {
    bizId: biz, bizName: g(r, "Business Name"), dba: g(r, "DBA/Trade Name"),
    cat: g(r, "Business Category"), endereco: addrFull, apt,
    borough: g(r, "Borough"), licencas: [], phone: g(r, "Contact Phone"), zips: new Set(),
  };
  u.licencas.push(g(r, "License Number"));
  u.zips.add(g(r, "ZIP Code"));
  unidades.set(key, u);
}
console.log("licenças ok:", [...unidades.values()].reduce((a, u) => a + u.licencas.length, 0), "| unidades:", unidades.size);

// dedupe contra world_places existentes (nome+endereço do data)
const existentes = db.prepare("select nome, data from world_places where campaign_id=?").all(CID);
const endPorNome = new Map();
for (const e of existentes) {
  let end = ""; try { end = JSON.parse(e.data || "{}").endereco || ""; } catch {}
  endPorNome.set(norm(e.nome) + "|" + norm(end), true);
}
const jaRefs = new Set([
  ...db.prepare("select data from world_places where campaign_id=?").all(CID)
    .map((r) => { try { return JSON.parse(r.data || "{}").fonte?.ref; } catch { return null; } }).filter(Boolean),
  ...db.prepare("select data from companies where campaign_id=?").all(CID)
    .map((r) => { try { return JSON.parse(r.data || "{}").fonte?.ref; } catch { return null; } }).filter(Boolean),
]);

const insCompany = db.prepare(`insert into companies (id,campaign_id,name,category,description,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`);
const insShop = db.prepare(`insert into shops (id,campaign_id,name,category,location,description,is_open,place_type_id,company_id,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`);
const insPlace = db.prepare(`insert into world_places (id,campaign_id,nome,tipo,place_type_id,organ_id,shop_id,territory_id,parent_id,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

// 1) empresas por business_unique_id
const porEmpresa = new Map();
for (const u of unidades.values()) {
  const e = porEmpresa.get(u.bizId) || { nome: u.bizName || u.dba || u.bizId, dba: new Set(), cats: new Set(), enderecos: new Set(), licencas: 0 };
  if (u.dba) e.dba.add(u.dba);
  e.cats.add(u.cat); e.enderecos.add(u.endereco); e.licencas += u.licencas.length;
  porEmpresa.set(u.bizId, e);
}
console.log("empresas:", porEmpresa.size);
const empId = new Map();
let cOk = 0, cSkip = 0;
for (const [bizId, e] of porEmpresa) {
  const ref = "dcwp-biz:" + bizId;
  if (jaRefs.has(ref)) { empId.set(bizId, null); cSkip++; continue; }
  const id = nid();
  if (!DRY) insCompany.run(id, CID, e.nome.slice(0, 200), "comercio",
    `Empresa registrada — ${[...e.cats].slice(0, 3).join("; ")}. Unidades: ${e.enderecos.size}.`,
    "ativo", JSON.stringify({
      fonte: { dataset: "DCWP Issued Licenses", id: "w7w3-xahh", ref, url: "https://data.cityofnewyork.us/d/w7w3-xahh", consultadoEm: "2026-12-03" },
      dba: [...e.dba].slice(0, 5), categorias: [...e.cats], unidades: e.enderecos.size, licencas: e.licencas,
    }), agora, agora);
  empId.set(bizId, id); jaRefs.add(ref); cOk++;
}
console.log("companies:", cOk, "criadas,", cSkip, "já existiam");

// 2) lojas + lugares
let sOk = 0, pOk = 0, dup = 0, n = 0;
const loteShop = [], lotePlace = [];
const flush = () => {
  if (!loteShop.length) return;
  if (!DRY) db.transaction(() => {
    for (const s of loteShop) insShop.run(...s);
    for (const p of lotePlace) insPlace.run(...p);
  })();
  sOk += loteShop.length; pOk += lotePlace.length;
  loteShop.length = 0; lotePlace.length = 0;
};
for (const u of unidades.values()) {
  if (++n > LIM) break;
  const ref = "dcwp-unit:" + u.bizId + ":" + norm(u.endereco);
  if (jaRefs.has(ref)) { dup++; continue; }
  const { t, p } = catPt(u.cat);
  const cidEmp = empId.get(u.bizId);
  const shopId = nid(), placeId = nid();
  const nomeLoja = (u.dba || u.bizName || u.bizId).trim();
  const nomePlace = nomeLoja.length < 5 || /^\d/.test(nomeLoja) ? `${nomeLoja} — ${u.endereco}` : nomeLoja;
  const dupKey = norm(nomePlace) + "|" + norm(u.endereco);
  if (endPorNome.has(dupKey)) { dup++; continue; }
  const licStr = u.licencas.slice(0, 10).join(", ") + (u.licencas.length > 10 ? ` (+${u.licencas.length - 10})` : "");
  const dataShop = {
    fonte: { dataset: "DCWP Issued Licenses", id: "w7w3-xahh", ref, url: "https://data.cityofnewyork.us/d/w7w3-xahh", consultadoEm: "2026-12-03" },
    businessUniqueId: u.bizId, licencas: u.licencas, categoriaNegocio: u.cat, telefone: u.phone || null,
  };
  const dataPlace = {
    endereco: u.endereco, descricao: `${u.cat} — licenciado(s): ${licStr}`,
    fonte: { dataset: "DCWP Issued Licenses", id: "w7w3-xahh", ref, url: "https://data.cityofnewyork.us/d/w7w3-xahh", consultadoEm: "2026-12-03" },
    origem: { businessUniqueId: u.bizId, categoria: u.cat, licencas: u.licencas, apt: u.apt || null, zips: [...u.zips], telefone: u.phone || null },
  };
  loteShop.push([shopId, CID, nomeLoja.slice(0, 200), u.cat || null, u.endereco, null,
    1, p, cidEmp, JSON.stringify(dataShop), agora, agora]);
  lotePlace.push([placeId, CID, nomePlace.slice(0, 200), t, p, null, shopId, terrDe(u.borough),
    null, "livre", JSON.stringify(dataPlace), 0, agora, agora]);
  endPorNome.set(dupKey, true); jaRefs.add(ref);
  if (loteShop.length >= 2000) flush();
}
flush();
console.log(`units:${unidades.size} shops:${sOk} lugares:${pOk} dup:${dup}`);
if (!DRY) writeFileSync("_nyc-fontes/manifest-empresas.json", JSON.stringify({ empresas: cOk, shops: sOk, lugares: pOk, dup, quando: new Date().toISOString() }));
