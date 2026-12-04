// Auditoria DCWP: separa licenças "Individual" (pessoa física) de
// "Premises" (estabelecimento) e marca unidades sem endereço completo.
// Atualiza shops.data e world_places.data; empresas só-PF marcadas.
import Database from "better-sqlite3";
import { readFileSync, writeFileSync } from "node:fs";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const db = new Database("banco/mestre-rpg.db");
db.pragma("busy_timeout = 60000");
const norm = (s) => (s || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");

function parseCSV(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}
const lines = readFileSync("_nyc-fontes/dcwp_licenses.csv", "utf8").split("\n");
const H = lines[0].split(",");
const IX = Object.fromEntries(H.map((h, i) => [h.trim(), i]));
const g = (r, k) => (r[IX[k]] ?? "").trim();
const STATUS_OK = new Set(["Active", "Ready for Renewal"]);

// unidade -> tipos de licença; bizId -> unidades
const unTipos = new Map(); const bizUn = new Map();
for (let i = 1; i < lines.length; i++) {
  if (!lines[i]) continue;
  const r = parseCSV(lines[i]);
  if (!STATUS_OK.has(g(r, "License Status"))) continue;
  const biz = g(r, "Business Unique ID");
  const addr = [g(r, "Building Number"), g(r, "Street1"), g(r, "Street2")].filter(Boolean).join(" ");
  if (!biz || !addr) continue;
  const apt = g(r, "Apt/Suite");
  const addrFull = (addr + (apt ? " " + apt : "")).replace(/\s+/g, " ").trim();
  const key = biz + "|" + norm(addrFull);
  const u = unTipos.get(key) || new Set();
  u.add(g(r, "License Type") || "?");
  unTipos.set(key, u);
  const b = bizUn.get(biz) || new Set(); b.add(key); bizUn.set(biz, b);
}
console.log("unidades:", unTipos.size, "| empresas:", bizUn.size);
const soIndividual = (k) => { const s = unTipos.get(k); return s && s.size === 1 && s.has("Individual"); };
const soPremises = (k) => { const s = unTipos.get(k); return s && [...s].every((t) => t === "Premises"); };
const pfUnits = new Set([...unTipos.keys()].filter(soIndividual));
const mixedUnits = new Set([...unTipos.keys()].filter((k) => !soIndividual(k) && !soPremises(k)));
console.log("unidades só Individual:", pfUnits.size, "| mistas:", mixedUnits.size);

// empresas: só PF se TODAS as suas unidades forem Individual
const pfBiz = new Set();
for (const [biz, keys] of bizUn) if ([...keys].every(soIndividual)) pfBiz.add(biz);
console.log("empresas só-PF:", pfBiz.size);

// mapa shop/place por bizId|endereco
const shops = db.prepare("select id,company_id,location,data from shops where campaign_id=?").all(CID);
const places = db.prepare("select id,shop_id,data from world_places where campaign_id=? and json_extract(data,'\$.fonte.dataset')='DCWP Issued Licenses'").all(CID);
const placePorShop = new Map(places.map((p) => [p.shop_id, p.id]));
const updShop = db.prepare("update shops set data=json_set(data,'\$.titularTipo',?) where id=?");
const updPlace = db.prepare("update world_places set data=json_set(data,'$.titularTipo',?,'$.natureza','estabelecimento') where id=?");
const updComp = db.prepare("update companies set data=json_set(data,'\$.titularTipo','pessoa_fisica') where id=? and campaign_id=?");

let sPf = 0, sOrg = 0, pOk = 0, cOk = 0, semEnd = 0;
const tx = db.transaction(() => {
  for (const s of shops) {
    let biz = null, end = "";
    try { const d = JSON.parse(s.data || "{}"); biz = d.origem?.businessUniqueId || d.businessUniqueId; } catch {}
    end = s.location || "";
    const key = biz + "|" + norm(end);
    const ehPf = pfUnits.has(key);
    if (!end) semEnd++;
    if (ehPf) { updShop.run("pessoa_fisica", s.id); sPf++; }
    else { updShop.run("organizacao", s.id); sOrg++; }
    const pid = placePorShop.get(s.id);
    if (pid) { updPlace.run(ehPf ? "pessoa_fisica" : "organizacao", pid); pOk++; }
  }
});
tx();
// empresas PF: casa por ref "dcwp-biz:<bizId>"
const comps = db.prepare("select id,data from companies where campaign_id=?").all(CID);
const updC = db.prepare("update companies set data=json_set(data,'\$.titularTipo',?) where id=?");
const tx2 = db.transaction(() => {
  for (const c of comps) {
    let biz = null;
    try { biz = JSON.parse(c.data || "{}").fonte?.ref?.replace("dcwp-biz:", ""); } catch {}
    if (biz && pfBiz.has(biz)) { updC.run("pessoa_fisica", c.id); cOk++; }
  }
});
tx2();
console.log(`shops PF:${sPf} org:${sOrg} | places:${pOk} | empresas PF:${cOk} | shops sem endereço:${semEnd}`);
writeFileSync("_nyc-fontes/manifest-dcwp-auditoria.json", JSON.stringify({ unidadesPF: pfUnits.size, unidadesMistas: mixedUnits.size, empresasPF: pfBiz.size, shopsPF: sPf, shopsOrg: sOrg, placesAtualizados: pOk, empresasMarcadasPF: cOk, shopsSemEndereco: semEnd, quando: new Date().toISOString() }));
