// Preparação cadastral NYC — boroughs (territórios reais) + órgãos públicos
// faltantes. Idempotente. Escrita direta no SQLite (mesma base do servidor,
// WAL + busy_timeout). Uso: node _nyc-preparar-organs.mjs [--dry]
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const NYC = "3662cc91-ab17-4a31-893c-690b0011b83c";
const DRY = process.argv.includes("--dry");
const db = new Database("banco/mestre-rpg.db");
db.pragma("busy_timeout = 60000");

const agora = Date.now();
const nid = () => randomUUID();

// ---------- 1) Boroughs de NYC (divisões oficiais — dados verificáveis) ----------
const BOROUGHS = [
  ["1", "Manhattan", "manhattan"],
  ["2", "Bronx", "bronx"],
  ["3", "Brooklyn", "brooklyn"],
  ["4", "Queens", "queens"],
  ["5", "Staten Island", "staten-island"],
];
const terrExist = new Map(
  db.prepare("select id, slug, nome from territories where campaign_id=?").all(CID)
    .map((t) => [t.slug, t])
);
const boroTerr = {}; // borocode -> territory id
for (const [code, nome, slug] of BOROUGHS) {
  const ex = terrExist.get(slug);
  if (ex) { boroTerr[code] = ex.id; console.log("território já existe:", nome, ex.id); continue; }
  const id = nid();
  if (!DRY) db.prepare(`insert into territories (id,campaign_id,parent_id,nome,slug,tipo,data,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?)`).run(id, CID, NYC, nome, slug, "borough",
    JSON.stringify({ fonte: "NYC Open Data — Boroughs (data.cityofnewyork.us)", borocode: code }), agora, agora);
  boroTerr[code] = id;
  console.log("território criado:", nome, id);
}
// NYC fallback para registros sem borough identificado
boroTerr["0"] = NYC;

// ---------- 2) Órgãos públicos faltantes ----------
// esfera: municipal|estadual|federal|bi-estadual (campo livre em data)
const ORGAOS = [
  // transporte / autoridades
  ["Metropolitan Transportation Authority", "MTA", "outro", "estadual", "Autoridade de trânsito metropolitana (metrô, ônibus, LIRR, Metro-North)."],
  ["Port Authority of New York and New Jersey", "PANYNJ", "outro", "bi-estadual", "Autoridade portuária biestadual (túneis, pontes, aeroportos, terminais)."],
  ["Amtrak — National Railroad Passenger Corporation", "Amtrak", "outro", "federal", "Ferrovia ferroviária de passageiros interestadual ( Penn Station )."],
  ["Roosevelt Island Operating Corporation", "RIOC", "outro", "municipal", "Corporação municipal de Roosevelt Island."],
  ["Trust for Governors Island", "TGI", "outro", "municipal", "Trust público de Governors Island."],
  ["Brooklyn Bridge Park Corporation", "BBPC", "outro", "municipal", "Corporação do Brooklyn Bridge Park."],
  ["Hudson River Park Trust", "HRPT", "outro", "municipal", "Trust do Hudson River Park."],
  // federal
  ["National Park Service", "NPS", "outro", "federal", "Parques nacionais e monumentos federais em NYC."],
  ["U.S. Department of Transportation", "USDOT", "outro", "federal", "Aviação civil e transporte federal (aeroportos, heliportos)."],
  // estadual NY
  ["NYS Office of Mental Health", "NYOMH", "saude", "estadual", "Saúde mental estadual de Nova York."],
  ["NYS Department of Environmental Conservation", "NYDEC", "outro", "estadual", "Conservação ambiental estadual."],
  ["NYS Department of Transportation", "NYSDOT", "outro", "estadual", "Transportes estadual de Nova York."],
  ["NYS Office of Parks, Recreation and Historic Preservation", "NYOPRHP", "outro", "estadual", "Parques e sítios históricos estaduais."],
  ["State University of New York (SUNY)", "SUNY", "educacao", "estadual", "Universidade estadual de Nova York (inclui SUNY Downstate, Brooklyn)."],
  // municipal — justiça/administração complementar
  ["NYC Office of Court Administration", "NYCOCA", "justica", "municipal", "Administração dos tribunais municipais."],
  ["NYC Board of Elections", "BOE", "outro", "municipal", "Junta eleitoral municipal."],
  ["NYC Commission on Human Rights", "CCHR", "outro", "municipal", "Comissão de direitos humanos municipal."],
  ["NYC Office of the Medical Examiner", "OCME", "justica", "municipal", "Medicina legal municipal."],
  ["NYC Public Administrators", "PublicAdmins", "justica", "municipal", "Administradores públicos (sucessões e heranças municipais)."],
  ["County Clerk", "CountyClerk", "outro", "estadual", "Cartório de registros do condado."],
  ["NYC Office of Labor Relations", "OLR", "outro", "municipal", "Relações trabalhistas municipais."],
  ["NYC Civil Service Commission", "NYCSC", "outro", "municipal", "Comissão de serviço civil municipal."],
  ["NYC Board of Standards and Appeals", "BSA", "outro", "municipal", "Junta de padrões e recursos de zoneamento."],
  ["NYC Board of Correction", "BOC", "justica", "municipal", "Conselho de correção (fiscalização prisional municipal)."],
  ["NYC Center for Economic Opportunity", "CEO", "outro", "municipal", "Centro de oportunidade econômica municipal."],
  ["NYC Office of the Actuary", "Actuary", "outro", "municipal", "Atuária municipal (previdência)."],
  ["NYC Tax Commission", "TaxComm", "outro", "municipal", "Comissão fiscal municipal."],
  // bibliotecas públicas (sistemas distintos)
  ["New York Public Library", "NYPL", "educacao", "municipal", "Sistema de bibliotecas públicas de Manhattan, Bronx e Staten Island."],
  ["Brooklyn Public Library", "BPL", "educacao", "municipal", "Sistema de bibliotecas públicas de Brooklyn."],
  ["Queens Public Library", "QPL", "educacao", "municipal", "Sistema de bibliotecas públicas de Queens."],
];

const orgs = db.prepare("select id, nome, sigla, data from public_organs where campaign_id=?").all(CID);
const norm = (s) => (s || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
const porNome = new Map(orgs.map((o) => [norm(o.nome), o]));
const porSigla = new Map(orgs.filter((o) => o.sigla).map((o) => [norm(o.sigla), o]));

let criados = 0, existentes = 0;
for (const [nome, sigla, tipo, esfera, resumo] of ORGAOS) {
  if (porNome.has(norm(nome)) || porSigla.has(norm(sigla))) { existentes++; continue; }
  const id = nid();
  if (!DRY) db.prepare(`insert into public_organs (id,campaign_id,territory_id,tipo,nome,sigla,data,status,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?)`).run(id, CID, NYC, tipo, nome, sigla,
    JSON.stringify({ esfera, resumo, fonte: "Cadastro NYC — levantamento inicial" }), "ativo", agora, agora);
  porNome.set(norm(nome), { id }); porSigla.set(norm(sigla), { id });
  criados++;
  console.log("órgão criado:", sigla, "-", nome);
}
console.log(`\nBoroughs: ${Object.keys(boroTerr).length} | órgãos: ${criados} criados, ${existentes} já existiam`);
// grava mapa de boroughs p/ scripts seguintes
import { writeFileSync } from "node:fs";
writeFileSync("_nyc-fontes/boroughs.json", JSON.stringify(boroTerr, null, 2));
