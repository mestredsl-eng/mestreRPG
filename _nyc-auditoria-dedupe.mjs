// Auditoria cruzada: marca possíveis duplicidades por endereço
// normalizado entre Facilities (DCP) e DCWP. Não exclui nada.
import Database from "better-sqlite3";
import { readFileSync, writeFileSync } from "node:fs";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const db = new Database("banco/mestre-rpg.db");
db.pragma("busy_timeout = 60000");

const SUF = { STREET: "ST", AVENUE: "AVE", BOULEVARD: "BLVD", ROAD: "RD", DRIVE: "DR", LANE: "LN", PLACE: "PL", SQUARE: "SQ", TERRACE: "TER", CIRCLE: "CIR", HIGHWAY: "HWY", PARKWAY: "PKWY", PLAZA: "PLZ" };
const normEnd = (s) => (s || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/)
  .map((w) => SUF[w] || w).join(" ").replace(/\s+/g, " ").trim();

// mapa endereco -> facilities (somente as que têm endereço)
const facPorEnd = new Map();
const facRows = db.prepare("select id,data from world_places where campaign_id=? and json_extract(data,'\$.fonte.dataset')='NYC Facilities Database (DCP)'").all(CID);
for (const f of facRows) {
  let end = "", ref = "";
  try { const d = JSON.parse(f.data); end = d.endereco || ""; ref = d.fonte?.ref || ""; } catch {}
  const k = normEnd(end);
  if (!k) continue;
  if (!facPorEnd.has(k)) facPorEnd.set(k, []);
  facPorEnd.get(k).push({ id: f.id, ref });
}
console.log("facilities com endereço:", [...facPorEnd.values()].reduce((a, b) => a + b.length, 0), "endereços únicos:", facPorEnd.size);

// DCWP places: casa por endereço
const dcwp = db.prepare("select id,data from world_places where campaign_id=? and json_extract(data,'\$.fonte.dataset')='DCWP Issued Licenses'").all(CID);
const updPlace = db.prepare("update world_places set data=json_set(data,'$.possivelDuplicata',json('true'),'$.duplicataCom',?) where id=?");
const updFac = db.prepare("update world_places set data=json_set(data,'$.possivelDuplicata',json('true'),'$.duplicataCom',?) where id=?");
let match = 0, multi = 0;
const tx = db.transaction(() => {
  for (const p of dcwp) {
    let end = "", ref = "";
    try { const d = JSON.parse(p.data); end = d.endereco || ""; ref = d.fonte?.ref || ""; } catch {}
    const hits = facPorEnd.get(normEnd(end));
    if (!hits || !hits.length) continue;
    const alvo = hits.length === 1 ? hits[0] : null;
    if (alvo) { updPlace.run(alvo.ref, p.id); updFac.run(ref, alvo.id); match++; }
    else multi += hits.length;
  }
});
tx();
console.log(`DCWP com match único em facilities: ${match} | matches ambíguos (não marcados): ${multi}`);
// PLUTO x facilities: facility.bbl == lot.bbl => estabelecimento sobre o lote (não duplicata)
const comBbl = db.prepare("select count(*) c from world_places where campaign_id=? and json_extract(data,'\$.origem.bbl') is not null and json_extract(data,'\$.fonte.dataset')='NYC Facilities Database (DCP)'").get(CID).c;
console.log("facilities com BBL (vínculo lote):", comBbl);
writeFileSync("_nyc-fontes/manifest-dedupe.json", JSON.stringify({ dcwpMatchFacilities: match, matchesAmbiguos: multi, facilitiesComBBL: comBbl, quando: new Date().toISOString() }));
