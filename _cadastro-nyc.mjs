// Cadastro de órgãos públicos — campanha Caçadores & Caçados (NYC).
// Uso: node _cadastro-nyc.mjs [--dry]
import { readFileSync } from "node:fs";

const CID = "7a1c9c2e-3c7a-4805-9145-d8622d755a36";
const TERR = "3662cc91-ab17-4a31-893c-690b0011b83c"; // New York City
const API = "http://localhost:3001/api";
const DRY = process.argv.includes("--dry");
const token = readFileSync("_devin-token.txt", "utf8").trim();
const cookie = "mestre_rpg_session=" + encodeURIComponent(token);

const norm = (s) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");

// esfera: municipal|estadual|federal — gravada em data.esfera (campo mestre-only)
const M = "municipal", E = "estadual", F = "federal";
const orgaos = [
  // ---------- MUNICIPAIS — governo e controle ----------
  ["New York City Council", "NYCC", "outro", M, "Poder Legislativo municipal (51 membros)."],
  ["Office of the New York City Comptroller", "Comptroller", "outro", M, "Controle financeiro, auditoria e pensões da cidade."],
  ["Office of the Public Advocate", "Public Advocate", "outro", M, "Defensor dos interesses da população; fiscaliza agências."],
  ["Independent Budget Office", "IBO", "outro", M, "Análise orçamentária independente do Executivo e do Legislativo."],
  ["Offices of the Borough Presidents", "Borough Presidents", "outro", M, "Cinco administrações distritais (Bronx, Brooklyn, Manhattan, Queens, Staten Island)."],
  ["NYC Community Boards", "Community Boards", "outro", M, "Estrutura dos 59 conselhos comunitários consultivos."],
  ["Office of the City Clerk", "City Clerk", "outro", M, "Cartório oficial da cidade; registros, licenças e arquivo municipal."],
  ["Mayor's Office of Criminal Justice", "MOCJ", "outro", M, "Coordenação da política de justiça criminal do Executivo municipal."],
  ["Office of Collective Bargaining", "OCB", "outro", M, "Negociação coletiva entre a cidade e os sindicatos municipais."],
  ["NYC Economic Development Corporation", "NYCEDC", "outro", M, "Agência de desenvolvimento econômico municipal."],
  ["School Construction Authority", "SCA", "educacao", M, "Construção e reforma de escolas públicas municipais."],
  ["NYC Housing Development Corporation", "HDC", "outro", M, "Financiamento e desenvolvimento habitacional municipal."],
  // ---------- MUNICIPAIS — segurança, emergência e justiça ----------
  ["New York City Police Department", "NYPD", "policia", M, "Polícia municipal de Nova York; maior força policial urbana dos EUA."],
  ["Fire Department of the City of New York", "FDNY", "outro", M, "Corpo de bombeiros e resposta a emergências da cidade."],
  ["NYC Emergency Management", "NYCEM", "outro", M, "Gestão de emergências e desastres da cidade."],
  ["Department of Correction", "DOC", "justica", M, "Sistema prisional municipal (ilhas Rikers etc.)."],
  ["Department of Probation", "DOP", "justica", M, "Supervisão de probation e programas de reintegração."],
  ["Department of Investigation", "DOI", "justica", M, "Investigação de corrupção e má conduta de servidores municipais."],
  ["Law Department", "LAW", "justica", M, "Departamento jurídico da cidade; representação legal do município."],
  ["Office of Administrative Trials and Hearings", "OATH", "justica", M, "Julgamento administrativo de infrações municipais."],
  ["Civilian Complaint Review Board", "CCRB", "outro", M, "Órgão independente de revisão de conduta do NYPD."],
  // ---------- MUNICIPAIS — saúde e assistência ----------
  ["NYC Health + Hospitals", "H+H", "saude", M, "Sistema público hospitalar municipal."],
  ["Department of Homeless Services", "DHS", "outro", M, "Serviços a pessoas em situação de rua."],
  ["Administration for Children's Services", "ACS", "outro", M, "Proteção à infância e adoção."],
  ["Department for the Aging", "NYC Aging", "outro", M, "Serviços para idosos."],
  ["Department of Youth and Community Development", "DYCD", "outro", M, "Juventude, recreação e desenvolvimento comunitário."],
  ["Department of Veterans' Services", "DVS", "outro", M, "Serviços aos veteranos de guerra."],
  // ---------- MUNICIPAIS — educação, cultura e desenvolvimento ----------
  ["Department of Cultural Affairs", "DCLA", "outro", M, "Política cultural e financiamento das artes."],
  ["Department of Small Business Services", "SBS", "outro", M, "Apoio a pequenos negócios e licenças comerciais."],
  ["Department of Consumer and Worker Protection", "DCWP", "outro", M, "Proteção ao consumidor e direitos trabalhistas."],
  // ---------- MUNICIPAIS — infraestrutura e serviços urbanos ----------
  ["Department of Transportation", "DOT", "outro", M, "Transporte, vias públicas e sinalização."],
  ["Department of Environmental Protection", "DEP", "outro", M, "Água, esgoto, resíduos e proteção ambiental."],
  ["Department of Sanitation", "DSNY", "outro", M, "Coleta de lixo e limpeza urbana."],
  ["Department of Design and Construction", "DDC", "outro", M, "Construção de prédios e infraestrutura pública."],
  ["Department of Buildings", "DOB", "outro", M, "Licenças de construção, código de obras e inspeções."],
  ["Department of City Planning", "DCP", "outro", M, "Planejamento urbano e zoneamento."],
  ["Department of Housing Preservation and Development", "HPD", "outro", M, "Habitação, preservação e desenvolvimento imobiliário."],
  ["New York City Housing Authority", "NYCHA", "outro", M, "Autoridade de habitação pública; maior administradora pública dos EUA."],
  ["Department of Parks and Recreation", "NYC Parks", "outro", M, "Parques, praças e espaços públicos."],
  ["Taxi and Limousine Commission", "TLC", "outro", M, "Regulamentação de táxis e veículos de aplicativo."],
  ["Landmarks Preservation Commission", "LPC", "outro", M, "Preservação de prédios e distritos históricos."],
  // ---------- MUNICIPAIS — administração e finanças ----------
  ["Department of Finance", "DOF", "outro", M, "Receitas, cobranças, folha de pagamento e tesouraria municipal."],
  ["Department of Citywide Administrative Services", "DCAS", "outro", M, "Administração central: pessoal, contratos, compras, prédios públicos."],
  ["Office of Management and Budget", "OMB", "outro", M, "Orçamento executivo e análise fiscal."],
  ["Office of Technology and Innovation", "OTI", "outro", M, "Tecnologia da informação e inovação municipal."],
  ["Department of Records and Information Services", "DORIS", "outro", M, "Arquivos e gestão documental municipal."],
  ["Business Integrity Commission", "BIC", "outro", M, "Integridade em licenças de indústrias de descarte e construção."],
  ["Conflicts of Interest Board", "COIB", "outro", M, "Fiscalização de conflito de interesses de servidores."],
  ["Campaign Finance Board", "CFB", "outro", M, "Regulamentação do financiamento de campanhas municipais."],
  // ---------- ESTADUAIS (Estado de Nova York) ----------
  ["New York State Unified Court System", "UCS", "justica", E, "Sistema estadual de tribunais de Nova York."],
  ["New York State Department of Corrections and Community Supervision", "DOCCS", "justica", E, "Sistema prisional estadual e supervisão pós-libertação."],
  ["New York State Division of Criminal Justice Services", "DCJS", "justica", E, "Estatísticas, treinamento e coordenação da justiça criminal estadual."],
  ["New York State Police", "NYSP", "policia", E, "Polícia estadual de Nova York."],
  ["Office of the New York State Attorney General", "NYS AG", "outro", E, "Procurador-geral do Estado de Nova York."],
  ["New York State Department of Health", "NYSDOH", "saude", E, "Saúde pública estadual."],
  ["New York State Education Department", "NYSED", "educacao", E, "Educação estadual (inclui SUNY)."],
  ["New York State Department of Labor", "NYSDOL", "outro", E, "Trabalho, desemprego e segurança ocupacional estadual."],
  ["City University of New York", "CUNY", "educacao", E, "Universidade pública estadual com campus na cidade (sistema SUNY)."],
  // ---------- CONDAIS (District Attorneys — nível condado) ----------
  ["New York County District Attorney's Office", "NY County DA", "justica", E, "Promotor do condado de New York (Manhattan)."],
  ["Kings County District Attorney's Office", "Kings County DA", "justica", E, "Promotor do condado de Kings (Brooklyn)."],
  ["Queens County District Attorney's Office", "Queens County DA", "justica", E, "Promotor do condado de Queens."],
  ["Bronx County District Attorney's Office", "Bronx County DA", "justica", E, "Promotor do condado do Bronx."],
  ["Richmond County District Attorney's Office", "Richmond County DA", "justica", E, "Promotor do condado de Richmond (Staten Island)."],
  // ---------- FEDERAIS (Estados Unidos) ----------
  ["Federal Bureau of Investigation — New York Field Office", "FBI NY", "policia", F, "Escritório de campo do FBI em Nova York."],
  ["U.S. Attorney's Office, Southern District of New York", "USAO-SDNY", "justica", F, "Ministério Público federal do distrito sul de Nova York."],
  ["U.S. Immigration and Customs Enforcement", "ICE", "policia", F, "Imigração e alfândega; HSI atua em NYC."],
  ["Bureau of Alcohol, Tobacco, Firearms and Explosives", "ATF", "policia", F, "ATF — fiscalização federal de armas e explosivos."],
  ["Drug Enforcement Administration — New York Division", "DEA NY", "policia", F, "Divisão do DEA em Nova York."],
  ["Federal Bureau of Prisons", "BOP", "justica", F, "Sistema prisional federal; inclui MDC Brooklyn."],
  ["Social Security Administration", "SSA", "outro", F, "Previdência social federal."],
  ["U.S. Department of Veterans Affairs", "VA", "outro", F, "Benefícios federais a veteranos."],
  ["Federal Emergency Management Agency", "FEMA", "outro", F, "Gestão federal de emergências e desastres."],
  ["United States Postal Service", "USPS", "outro", F, "Serviço postal federal."],
];

// PATCHes de nomenclatura + esfera nos 6 existentes (preserva ids)
const patches = [
  ["fc494a44-077d-4d52-ac24-068b32f5a30d", { nome: "New York City Department of Education", sigla: "DOE" }],
  ["5120ea71-e5af-4f68-80db-e5b7419e366a", { nome: "Department of Health and Mental Hygiene", sigla: "DOHMH" }],
  ["f47a1891-aa0e-411d-a336-b0cfc811ca64", { nome: "Human Resources Administration / Department of Social Services", sigla: "HRA/DSS" }],
  // esfera municipal nos demais preservados
  ["67aba34d-0ad0-4da2-a5e5-a71f4c847f66", {}], // Guarda Municipal
  ["e1d1fbcb-1da5-4571-bf4f-d0a2c8cfc763", {}], // Prefeitura
  ["b43e6c83-fd1d-4c61-910e-146809c02c93", {}], // SOI
];

async function api(metodo, path, body) {
  const r = await fetch(`${API}/campaigns/${CID}${path}`, {
    method: metodo,
    headers: { cookie, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const texto = await r.text();
  let json; try { json = JSON.parse(texto); } catch { json = texto; }
  return { status: r.status, json };
}

// 1) estado atual
const existentes = await api("GET", "/orgaos?limite=500");
if (existentes.status !== 200) { console.log("FALHA listagem", existentes.status, existentes.json); process.exit(1); }
const porNome = new Map((existentes.json.orgaos || []).map((o) => [norm(o.nome), o]));
const porSigla = new Map((existentes.json.orgaos || []).filter(o => o.sigla).map((o) => [norm(o.sigla), o]));
console.log("órgãos existentes:", existentes.json.orgaos.length);

// 2) patches (renomear + esfera)
for (const [id, patch] of patches) {
  const atual = existentes.json.orgaos.find((o) => o.id === id);
  const data = { ...(atual?.data || {}), esfera: "municipal" };
  const body = { ...patch, data };
  if (DRY) { console.log("DRY patch", id, JSON.stringify(body)); continue; }
  const r = await api("PATCH", `/orgaos/${id}`, body);
  console.log("PATCH", atual?.nome, "->", patch.nome ?? atual?.nome, r.status, r.status === 200 ? "ok" : JSON.stringify(r.json));
}

// 3) novos órgãos
let criados = 0, pulados = 0, falhas = 0;
for (const [nome, sigla, tipo, esfera, resumo] of orgaos) {
  if (porNome.has(norm(nome)) || porSigla.has(norm(sigla))) {
    console.log("SKIP (já existe)", nome, sigla);
    pulados++;
    continue;
  }
  const body = { nome, sigla, tipo, territoryId: TERR, data: { esfera, resumo } };
  if (DRY) { console.log("DRY post", nome, "|", sigla, "|", tipo, "|", esfera); criados++; continue; }
  const r = await api("POST", "/orgaos", body);
  if (r.status === 201) { criados++; console.log("OK", nome, "->", r.json.orgao?.id); }
  else { falhas++; console.log("FALHA", nome, r.status, JSON.stringify(r.json)); }
}
console.log(`\nResumo: ${criados} criados, ${pulados} já existiam, ${falhas} falhas`);
