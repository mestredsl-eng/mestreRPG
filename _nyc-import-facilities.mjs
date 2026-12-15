// Importação cadastral NYC — Facilities Database (DCP, 34.446 instalações)
// → world_places. Idempotente via data.fonte.ref (fac:uid). Escrita direta
// SQLite (WAL). Uso: node _nyc-import-facilities.mjs [--dry] [--limit N]
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";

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

// ---------- órgãos ----------
const organs = db.prepare("select id, nome, sigla from public_organs where campaign_id=?").all(CID);
const orgPor = new Map();
for (const o of organs) { orgPor.set("n:" + norm(o.nome), o.id); if (o.sigla) orgPor.set("s:" + norm(o.sigla), o.id); }
// garante órgãos auxiliares que o facilities referencia
const EXTRA = [
  ["United States Courts — Southern & Eastern Districts of New York", "USCOURTS", "justica", "federal", "Tribunais federais (SDNY/EDNY) em NYC."],
];
for (const [nome, sigla, tipo, esfera, resumo] of EXTRA) {
  if (!orgPor.has("s:" + norm(sigla))) {
    const id = nid();
    if (!DRY) db.prepare(`insert into public_organs (id,campaign_id,territory_id,tipo,nome,sigla,data,status,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?)`).run(id, CID, NYC, tipo, nome, sigla,
      JSON.stringify({ esfera, resumo }), "ativo", agora, agora);
    orgPor.set("s:" + norm(sigla), id); orgPor.set("n:" + norm(nome), id);
    console.log("órgão auxiliar criado:", sigla);
  }
}
const orgId = (siglaOuNome) => orgPor.get("s:" + norm(siglaOuNome)) ?? orgPor.get("n:" + norm(siglaOuNome)) ?? null;

// overagency/opabbrev → órgão (regras explícitas; fallback por nome/sigla)
const AGENCIA_ORGAO = [
  [/police department/i, "NYPD"], [/fire department/i, "FDNY"],
  [/transportation authority/i, "MTA"], [/department of transportation/i, "DOT"],
  [/housing authority/i, "NYCHA"], [/sanitation/i, "DSNY"],
  [/environmental protection/i, "DEP"], [/small business/i, "SBS"],
  [/human resources/i, "HRA/DSS"], [/citywide administrative/i, "DCAS"],
  [/court administration/i, "NYCOCA"], [/children'?s services/i, "ACS"],
  [/health and hospitals/i, "H+H"], [/health and mental hygiene/i, "DOHMH"],
  [/new york public library/i, "NYPL"], [/brooklyn public library/i, "BPL"], [/queens public library/i, "QPL"],
  [/department of correction/i, "DOC"], [/environmental conservation/i, "NYDEC"],
  [/information technology/i, "OTI"], [/law department/i, "LAW"],
  [/probation/i, "DOP"], [/economic development/i, "NYCEDC"],
  [/office of the mayor/i, "Prefeitura"], [/roosevelt island/i, "RIOC"],
  [/department of finance/i, "DOF"], [/board of elections/i, "BOE"],
  [/corrections and community/i, "DOCCS"], [/port authority/i, "PANYNJ"],
  [/state department of transportation/i, "NYSDOT"], [/business integrity/i, "BIC"],
  [/labor relations/i, "OLR"], [/landmarks preservation/i, "LPC"],
  [/management and budget/i, "OMB"], [/for the aging/i, "NYC Aging"],
  [/department of investigation/i, "DOI"], [/borough president/i, "Borough Presidents"],
  [/city council/i, "NYCC"], [/community board/i, "Community Boards"],
  [/public administrators/i, "PublicAdmins"], [/economic opportunity/i, "CEO"],
  [/brooklyn bridge park/i, "BBPC"], [/actuary/i, "Actuary"],
  [/public advocate/i, "Public Advocate"], [/civil service/i, "NYCSC"],
  [/independent budget/i, "IBO"], [/tax commission/i, "TaxComm"],
  [/conflict of interest/i, "COIB"], [/records and information/i, "DORIS"],
  [/board of correction/i, "BOC"], [/comptroller/i, "Comptroller"],
  [/collective bargaining/i, "OCB"], [/hudson river park/i, "HRPT"],
  [/governors island/i, "TGI"], [/bureau of prisons/i, "BOP"],
  [/national park service/i, "NPS"], [/department of transportation$/i, "USDOT"],
  [/unified court/i, "UCS"], [/county clerk/i, "CountyClerk"],
  [/medical examiner/i, "OCME"], [/human rights/i, "CCHR"],
  [/administrative trials/i, "OATH"], [/youth and community/i, "DYCD"],
  [/homeless/i, "DHS"], [/design and construction/i, "DDC"],
  [/department of buildings/i, "DOB"], [/city planning/i, "DCP"],
  [/housing preservation/i, "HPD"], [/consumer affairs|consumer and worker/i, "DCWP"],
  [/cultural affairs/i, "DCLA"], [/city clerk/i, "City Clerk"],
  [/taxi and limousine/i, "TLC"], [/department of education/i, "DOE"],
  [/city university/i, "CUNY"], [/state university|\bsuny\b/i, "SUNY"],
  [/office of mental health/i, "NYOMH"], [/parks, recreation and historic/i, "NYOPRHP"],
  [/district attorney/i, "MANUAL_DA"], [/us courts|united states courts|uscourts/i, "USCOURTS"],
  [/parks, recreation and historic/i, "NYOPRHP"], [/department of parks|parks and recreation/i, "NYC Parks"],
  [/nys department of health|state department of health/i, "NYSDOH"], [/nyc department of health(?!.*mental)/i, "DOHMH"],
  [/office of the mayor/i, "P.N.Y"],
];
function organPara(r) {
  const ab = r.opabbrev || "", ag = r.overagency || "", ds = r.datasource || "";
  if (ds === "hhc_hospitals") return orgId("H+H");
  if (ab === "CUNY") return orgId("CUNY");
  if (ab === "SUNY") return orgId("SUNY");
  if (/NYCHHC/.test(ab) && /health/i.test(ag)) return orgId("H+H");
  if (/NYSDOH/.test(ab)) return orgId("NYSDOH");
  if (/NYCHHC/.test(ab)) return orgId("H+H");
  if (/NYSOMH/.test(ab)) return orgId("NYOMH");
  if (/NYSDOH/.test(ab)) return orgId("NYSDOH");
  const da = ag.match(/district attorney\s*-\s*(\w+)/i);
  if (da) {
    const b = da[1].toLowerCase();
    const mapa = { bronx: "Bronx County DA", manhattan: "NY County DA", new: "NY County DA", queens: "Queens County DA", brooklyn: "Kings County DA", kings: "Kings County DA", "staten": "Richmond County DA", richmond: "Richmond County DA", special: "NY County DA" };
    for (const [k, v] of Object.entries(mapa)) if (b.includes(k)) return orgId(v);
  }
  for (const [re, alvo] of AGENCIA_ORGAO) {
    if (re.test(ag)) { const id = orgId(alvo === "MANUAL_DA" ? "" : alvo); if (id) return id; }
  }
  // fallback: match por nome/sigla normalizada do operador
  return orgId(ab) ?? orgId(ag) ?? null;
}

// ---------- tipo + placeType ----------
// [regex em factype+facgroup (MAIÚSC), tipo, placeTypeId]
const TIPO_PT = [
  [/POLICE (STATION|PRECINCT|FACILITY)|PUBLIC SAFETY FACILITY/, "delegacia", 94],
  [/FIREHOUSE|FIRE STATION|FIRE COMPANY/, "quartel", 95],
  [/AMBULANCE|EMS STATION|EMERGENCY MEDIC/, "base_emergencia", 45],
  [/COURTHOUSE|COURT FACILITY/, "tribunal", 96],
  [/PRISON|CORRECTION|DETENTION|JAIL|LOCKUP/, "prisao", 97],
  [/HOSPITAL(?!.*EXTENSION)/, "hospital", 41],
  [/CLINIC|EXTENSION CLINIC|DIAGNOSTIC|TREATMENT|HEALTH CENTER|WELLNESS|MEDICAL|CARE CENTER|NURSING/, "clinica", 42],
  [/PHARMACY|DRUG/, "farmacia", 43],
  [/LABORATOR/, "laboratorio", 44],
  [/PUBLIC LIBRARY|LIBRARY/, "biblioteca", 49],
  [/DAY CARE|PRE-K|PRE-KINDERGARTEN|PRE-SCHOOL|EARLY EDUCATION|HEAD START|INFANT/, "creche", 47],
  [/COLLEGE|UNIVERSITY|INSTITUTE OF TECH|MEDICAL SCHOOL|LAW SCHOOL|GRADUATE|VETERINARY/, "universidade", 48],
  [/SCHOOL|ELEMENTARY|HIGH SCHOOL|MIDDLE|JUNIOR HIGH|CHARTER|GED|VOCATIONAL|PROPRIETARY|ACADEMY|INSTITUTE/, "escola", 46],
  [/PLAYGROUND|PARK|GARDEN|PLAZA|TRIANGLE|NATURE|WATERFRONT|BOARDWALK|BEACH|MEADOW/, "parque", 24],
  [/MUSEUM|GALLERY|EXHIBITION/, "museu", null],
  [/THEATER|PERFORMING|DANCE|MUSIC|CONCERT|OPERA|BALLET|MULTI-DISCIPLINE|CULTURAL|SYMPHONY|ORCHESTRA/, "casa_shows", 27],
  [/FILM|VIDEO|AUDIO|MEDIA/, "cinema", 28],
  [/STADIUM|ARENA|BALLPARK|ATHLETIC FIELD|TRACK AND FIELD/, "estadio", 29],
  [/POOL|GYM|FITNESS|SPORTS|RECREATION|ICE RINK|SKATING/, "clube", 25],
  [/CAMP/, "centro_comunitario", 51],
  [/FOOD PANTRY|SOUP|KITCHEN|NUTRITION|FEEDING|HOMELESS|SHELTER|PANTRY/, "assistencia", 98],
  [/SENIOR|ADULT|DISABILIT|CHILD|YOUTH|FAMILY|COMMUNITY|SOCIAL|HUMAN SERVICE|LITERACY|JOB|WORKFORCE|AFTER-SCHOOL|COMPASS|BEACON|CORNERSTONE|MENTAL|COUNSEL|CASE MANAGEMENT|VIOLENCE|PROGRAM|CENTER|CENTRE|SERVICES|WELFARE|ELDER|TOY|SRO|NORC|SYP|SYEP/, "centro_comunitario", 51],
  [/TRANSIT|SUBWAY|RAIL|FERRY|BUS|TERMINAL|STATION|DEPOT|TRANSPORT/, "transporte", 91],
  [/BRIDGE|TUNNEL|CAUSEWAY|OVERPASS/, "infraestrutura", null],
  [/TOW TRUCK/, "guincho", 58],
  [/PARKING|GARAGE/, "estacionamento", 59],
  [/PUMPING|WASTEWATER|SEWAGE|SLUDGE|STORMWATER|WATER POLLUTION|EFFLUENT/, "esgoto", 85],
  [/WATER(?!.*WASTE|POLLUTION)/, "agua", 84],
  [/SOLID WASTE|SANITATION|COMPOST|TEXTILE|ELECTRONICS|SCRAP|RECYCL|TRANSFER|GARBAGE|LITTER|LEAF|DROP-OFF|DROP OFF|WASTE/, "residuos", 86],
  [/ENERGY|POWER|ELECTRIC|SUBSTATION|UTILITY/, "energia", 83],
  [/TELECOM|ANTENNA|CCTV|COMMUNICATION/, "telecom", 87],
  [/ASPHALT|MATERIAL|SUPPL|MARKET|WAREHOUSE|STORAGE|DEPOT|MAINTENANCE|PLANT|FACTORY|INDUSTR|MANUFACTUR|FABRICAT|MILL/, "industria", 70],
  [/HISTORIC|MONUMENT|MEMORIAL|LANDMARK|HERITAGE|ARCHAEOLOG/, "patrimonio", null],
  [/POST OFFICE|POSTAL/, "correio", 89],
  [/HOTEL|MOTEL|INN|LODGING|HOSTEL/, "hotel", 31],
  [/RESTAURANT|CAFE|BAKERY|DELI|PIZZA|GRILL|EATERY|DINER|KITCHEN|CAFETERIA|CATER/, "restaurante", 17],
  [/BAR\b|TAVERN|PUB|NIGHTCLUB|LOUNGE/, "bar", 20],
  [/STORE|SHOP|MARKET|RETAIL|DEALER|OUTLET|BOUTIQUE|EMPORIUM|VENDOR/, "comercio", 23],
  [/GAS|FUEL|PETROLEUM|OIL/, "posto", 52],
  [/DOCK|PIER|HARBOR|PORT|MARINA|WHARF|SHIP|FERRY/, "transporte", 91],
  [/AIRPORT|HELIPORT|AVIATION/, "aeroporto", null],
  [/CHURCH|TEMPLE|MOSQUE|SYNAGOGUE|PARISH|CONGREGATION|MINISTRY|RELIGIO/, "templo", 50],
  [/BANK|CREDIT UNION|FINANCIAL/, "banco", 74],
];
function tipoPt(r) {
  const t = `${r.factype || ""} ${r.facsubgrp || ""} ${r.facgroup || ""}`.toUpperCase();
  const publico = r.optype === "Public" || (/PUBLIC/.test(t) && !/NON-?PUBLIC/.test(t));
  for (const [re, tipo, pt] of TIPO_PT) if (re.test(t)) return { tipo, pt };
  // fallback por facgroup
  const g = (r.facgroup || "").toUpperCase();
  if (/SCHOOL/.test(g)) return { tipo: "escola", pt: 46 };
  if (/DAY CARE|PRE-K/.test(g)) return { tipo: "creche", pt: 47 };
  if (/HIGHER/.test(g)) return { tipo: "universidade", pt: 48 };
  if (/LIBRAR/.test(g)) return { tipo: "biblioteca", pt: 49 };
  if (/HEALTH/.test(g)) return { tipo: "clinica", pt: 42 };
  if (/EMERGENCY/.test(g)) return { tipo: "quartel", pt: 95 };
  if (/PUBLIC SAFETY/.test(g)) return { tipo: "delegacia", pt: 94 };
  if (/JUSTICE/.test(g)) return { tipo: "tribunal", pt: 96 };
  if (/PARK/.test(g)) return { tipo: "parque", pt: 24 };
  if (/CULTURAL/.test(g)) return { tipo: "casa_shows", pt: 27 };
  if (/HISTORICAL/.test(g)) return { tipo: "patrimonio", pt: null };
  if (/TRANSPORT/.test(g)) return { tipo: "transporte", pt: 91 };
  if (/WASTE|SANITATION/.test(g)) return { tipo: "residuos", pt: 86 };
  if (/WATER/.test(g)) return { tipo: "esgoto", pt: 85 };
  if (/OFFICE|AGENCY/.test(g)) return publico ? { tipo: "orgao", pt: 93 } : { tipo: "escritorio", pt: 38 };
  if (/PARKING|STORAGE/.test(g)) return { tipo: "estacionamento", pt: 59 };
  if (/SERVICE|HUMAN|CHILD|ADULT|YOUTH/.test(g)) return { tipo: "centro_comunitario", pt: 51 };
  return { tipo: "outro", pt: null };
}

// ---------- parse CSV ----------
function parseCSV(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}
const lines = readFileSync("_nyc-fontes/facilities.csv", "utf8").split("\n");
const H = lines[0].split(",");
const IX = Object.fromEntries(H.map((h, i) => [h, i]));

// dedupe: nomes já cadastrados (nome puro só p/ os 71 registros manuais)
const existentes = db.prepare("select nome, data from world_places where campaign_id=?").all(CID);
const nomesExist = new Set(existentes.map((e) => norm(e.nome)));
const GENERICOS = new Set(["park", "offices", "office", "storage", "garage", "lot", "site", "building", "center", "centre", "facility", "station", "depot", "terminal", "plant", "yard", "field", "shop", "store", "school", "clinic", "office space"]);
const chaveDup = new Set(); // norm(nome)|norm(endereco) dentro do arquivo
const jáImportados = new Set(
  db.prepare("select data from world_places where campaign_id=?").all(CID)
    .map((r) => { try { const d = JSON.parse(r.data || "{}"); return d?.fonte?.ref; } catch { return null; } })
    .filter(Boolean)
);

const insert = db.prepare(`insert into world_places
  (id,campaign_id,nome,tipo,place_type_id,organ_id,territory_id,parent_id,acesso,data,arquivado,created_at,updated_at)
  values (?,?,?,?,?,?,?,?,?,?,?,?,?)`);

let n = 0, inseridos = 0, pulados = 0, falhas = 0, semBairro = 0;
const naoMapeados = new Map();
const lote = [];
const flush = () => {
  if (!lote.length) return;
  if (DRY) { inseridos += lote.length; lote.length = 0; return; }
  db.transaction(() => { for (const r of lote) insert.run(...r); })();
  inseridos += lote.length; lote.length = 0;
};

for (let i = 1; i < lines.length && inseridos < LIM; i++) {
  const line = lines[i]; if (!line) continue;
  const r = parseCSV(line);
  const g = (k) => r[IX[k]] ?? "";
  const uid = g("uid"), facname = g("facname"), address = g("address");
  if (!uid || !facname) continue;
  const ref = "fac:" + uid;
  if (jáImportados.has(ref)) { pulados++; continue; }
  const borocode = g("borocode") || "0";
  const endereco = address || [g("addressnum"), g("streetname")].filter(Boolean).join(" ");
  const enderecoCurto = endereco.length > 60 ? endereco.slice(0, 57) + "…" : endereco;
  let nome = facname.trim();
  if (GENERICOS.has(norm(nome)) || norm(nome).length < 5)
    nome = `${nome} — ${enderecoCurto}`;
  const dupKey = norm(nome) + "|" + norm(endereco);
  if (chaveDup.has(dupKey)) { pulados++; continue; }
  if (nomesExist.has(norm(nome)) && !GENERICOS.has(norm(nome))) { pulados++; continue; }
  chaveDup.add(dupKey);
  const terr = boroTerr[borocode] ?? NYC;
  if (!boroTerr[borocode]) semBairro++;
  const ehPublico = g("optype") === "Public" || (/PUBLIC/.test((g("factype") + " " + g("facsubgrp") + " " + g("facgroup")).toUpperCase()) && !/NON-?PUBLIC/.test((g("factype") + " " + g("facsubgrp") + " " + g("facgroup")).toUpperCase()));
  let organ = null;
  if (ehPublico) {
    organ = organPara({ overagency: g("overagency"), opabbrev: g("opabbrev"), datasource: g("datasource") });
    if (!organ) {
      const k = `${g("overagency")}|${g("opabbrev")}`;
      naoMapeados.set(k, (naoMapeados.get(k) || 0) + 1);
    }
  }
  const { tipo, pt } = tipoPt({ factype: g("factype"), facsubgrp: g("facsubgrp"), facgroup: g("facgroup"), optype: g("optype") });
  const data = {
    endereco: endereco || null,
    descricao: g("factype") ? `${g("facsubgrp")} — ${g("factype")}` : null,
    fonte: { dataset: "NYC Facilities Database (DCP)", id: "ji82-xba5", ref, url: "https://data.cityofnewyork.us/d/ji82-xba5", consultadoEm: "2026-12-03" },
    origem: {
      uid, facgroup: g("facgroup") || null, facsubgrp: g("facsubgrp") || null, factype: g("factype") || null,
      operador: g("opname") || null, operadorTipo: g("optype") || null,
      overagency: g("overagency") || null, datasource: g("datasource") || null,
      boro: g("boro") || null, zipcode: g("zipcode") || null, bin: g("bin") || null, bbl: g("bbl") || null,
      latitude: g("latitude") || null, longitude: g("longitude") || null,
    },
  };
  lote.push([nid(), CID, nome, tipo, pt, organ, terr, null, "livre", JSON.stringify(data), 0, agora, agora]);
  n++;
  if (lote.length >= 2000) flush();
}
flush();
console.log(`facilities: ${n} lidas | ${inseridos} inseridas | ${pulados} puladas | ${falhas} falhas | semBairro=${semBairro}`);
if (naoMapeados.size) {
  console.log("\nOperadores públicos SEM órgão mapeado:");
  for (const [k, v] of [...naoMapeados.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(" ", v, k);
}
if (!DRY) writeFileSync("_nyc-fontes/manifest-facilities.json", JSON.stringify({ inseridos, pulados, quando: new Date().toISOString() }));
