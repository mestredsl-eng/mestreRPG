// Smoke C-L2b+C-Z1 (#411, contrato fechamento TG 7365202040):
// gate de operação por licença (lei 'licenca_exigencia' liga;
// empresaOperaNaTx em PUT loja/production_jobs/bookings cobrados;
// licenca_exigida|licenca_vencida; audit licenca.gate_bloqueio) e
// zoneamento estruturado (zone_rules zod na escrita do território;
// gates em POST /properties e production_jobs; inerte sem zoneamento).
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cl2bz1");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "gestor_l2b" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: empresa, loja, personagem, contas, receita, territórios");
  const empresaId = crypto.randomUUID();
  const charOk = cenario.novoPersonagem(j1.membershipId, "Operador L2B");
  const agora = Date.now();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    empresaId, campId, "Indústria L2B", "industria", "ativo", "{}", agora, agora);
  const contaEmpId = crypto.randomUUID(), contaCharId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaEmpId, campId, empresaId, "banco", "Conta Ind", 0, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaCharId, campId, charOk, "banco", "Conta Op", 100000, "BRL", "{}", agora, agora);
  // territórios: A zoneamento uso=comercial, B max_lotes=1, C uso=rural, D sem zoneamento
  const mkTerr = async (nome, data) => {
    const r = await R("POST", "/territorios", { cookie: mestre, body: { nome, slug: nome.toLowerCase().replace(/\s+/g, "-"), data } });
    return r.json?.territorio?.id ?? r.json?.id;
  };
  const terrA = await mkTerr("Zona Comercial", { zoneamento: { zone_rules: [{ tipo: "uso", valor: "comercial" }] } });
  const terrB = await mkTerr("Zona Lotes", { zoneamento: { zone_rules: [{ tipo: "max_lotes", valor: 1 }] } });
  const terrC = await mkTerr("Zona Rural", { zoneamento: { zone_rules: [{ tipo: "uso", valor: "rural" }] } });
  const terrD = await mkTerr("Zona Livre", {});
  t("4 territórios criados", !!(terrA && terrB && terrC && terrD), `${terrA}|${terrB}|${terrC}|${terrD}`);
  // lugares nos territórios (place do job)
  const placeC = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Sítio Rural", tipo: "fazenda", posX: 0.1, posY: 0.1, territoryId: terrC } });
  const placeA = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Galpão A", tipo: "industria", posX: 0.2, posY: 0.2, territoryId: terrA } });
  const placeCId = placeC.json?.lugar?.id ?? placeC.json?.id;
  const placeAId = placeA.json?.lugar?.id ?? placeA.json?.id;
  // loja + vínculo empresa (sem lei → inerte)
  const loja = async (nome) => {
    const r = await R("POST", "/comercio/lojas", { cookie: mestre, body: { name: nome } });
    return r.json?.id ?? r.json?.loja?.id;
  };
  const shop1 = await loja("Loja Matriz L2B");
  const shop2 = await loja("Loja Norte L2B");
  const shop3 = await loja("Loja Sul L2B");
  const shop4 = await loja("Loja Leste L2B");
  let r = await R("PUT", `/companies/${empresaId}/lojas/${shop1}`, { cookie: mestre, body: {} });
  t("vínculo loja→empresa sem lei → 200 (gate inerte)", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
  // receita industrial + personagem
  r = await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "peca-ind", nome: "Peça Industrial", domain: "industrial",
    inputs: [], outputs: [], tempo_mundo_ms: 1000,
  } });
  const recInd = r.json?.id ?? r.json?.receita?.id;
  r = await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "colheita", nome: "Colheita", domain: "rural",
    inputs: [], outputs: [], tempo_mundo_ms: 1000,
  } });
  const recRural = r.json?.id ?? r.json?.receita?.id;
  t("receitas criadas", !!(recInd && recRural), `${recInd}|${recRural}`);
  const mundo0 = (await R("GET", "/relogio", { cookie: mestre })).json?.mundoAgora ?? 0;
  const bookingShop = (sid, ini) => R("POST", "/bookings", { cookie: j1.cookie, body: {
    resourceType: "shop", resourceId: sid, customerType: "personagem", customerId: charOk,
    startMundoMs: ini, endMundoMs: ini + 3600000, precoCentavos: 1000, sinalCentavos: 0,
  } });
  const jobEmp = (localType, localId, recipeId, tag) => R("POST", "/production-jobs", { cookie: mestre, body: {
    recipeId, executorType: "empresa", executorId: empresaId,
    ...(localType ? { localType, localId } : {}), requestId: `l2b-job-${tag}`,
  } });

  sec("A — gate INERTE sem lei licenca_exigencia");
  r = await jobEmp(null, null, recInd, "a1");
  t("job empresa sem lei → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await bookingShop(shop1, mundo0 + 100000);
  t("booking cobrada sem lei → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("PUT", `/companies/${empresaId}/lojas/${shop2}`, { cookie: mestre, body: {} });
  t("PUT loja sem lei → 200", r.status === 200, `${r.status}`);

  sec("B — lei licenca_exigencia liga o gate");
  r = await R("POST", "/leis", { cookie: mestre, body: {
    tipo: "licenca_exigencia", numero: "DEC-001/2025",
    ementa: "Exige licença para comércio, indústria e serviços",
    texto: "Fica exigida licença vigente para operação comercial, industrial e de serviços.",
    requestId: "l2b-lei-1",
  } });
  t("lei licenca_exigencia criada → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("C — licenca_exigida nos 3 pontos do gate");
  r = await R("PUT", `/companies/${empresaId}/lojas/${shop3}`, { cookie: mestre, body: {} });
  t("PUT loja sem licença → 422 licenca_exigida", r.status === 422 && r.json?.erro === "licenca_exigida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await jobEmp(null, null, recInd, "c1");
  t("job empresa sem licença → 422 licenca_exigida", r.status === 422 && r.json?.erro === "licenca_exigida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await bookingShop(shop1, mundo0 + 200000);
  t("booking cobrada sem licença → 422 licenca_exigida", r.status === 422 && r.json?.erro === "licenca_exigida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", "/bookings", { cookie: j1.cookie, body: {
    resourceType: "generico", resourceId: "gen-1", customerType: "personagem", customerId: charOk,
    startMundoMs: mundo0 + 300000, endMundoMs: mundo0 + 3060000, precoCentavos: 500,
  } });
  t("booking generico (mestre) fora do gate → não 422 licença", r.status !== 422 || !String(r.json?.erro).includes("licenca"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const gates = sql("select action, detail from audit_logs where campaign_id=? and action='licenca.gate_bloqueio'", campId);
  t("audit licenca.gate_bloqueio registrado (>=3)", gates.length >= 3, `n=${gates.length}`);
  t("gate_bloqueio NÃO vai p/ timeline pública", sql("select count(*) c from civil_registry_events where campaign_id=? and acao like 'licenca.gate%'", campId)[0].c === 0);

  sec("D — licença 'comercio' aprovada destrava loja+booking");
  const insLic = (tipo, status, validade) => {
    const id = crypto.randomUUID();
    exec(`insert into company_licenses (id,campaign_id,company_id,organ_id,tipo_licenca,numero,status,pedida_mundo_ms,decidida_mundo_ms,validade_mundo_ms,taxa_cents,procedure_id,motivo,dados,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, campId, empresaId, null, tipo, "L-" + tipo, status, agora, agora, validade, null, null, null, "{}", null, null, agora, agora);
    return id;
  };
  insLic("comercio", "aprovada", null);
  r = await R("PUT", `/companies/${empresaId}/lojas/${shop3}`, { cookie: mestre, body: {} });
  t("PUT loja c/ licença comercio → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await bookingShop(shop1, mundo0 + 5000000);
  t("booking shop c/ licença comercio → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await jobEmp(null, null, recInd, "d1");
  t("job ainda bloqueado (falta 'producao') → 422", r.status === 422 && r.json?.erro === "licenca_exigida", `${r.status}`);
  insLic("producao", "aprovada", null);
  r = await jobEmp(null, null, recInd, "d2");
  t("job c/ licença producao → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("E — licenca_vencida");
  exec(`update company_licenses set status='vencida' where campaign_id=? and company_id=? and tipo_licenca='comercio'`, campId, empresaId);
  r = await R("PUT", `/companies/${empresaId}/lojas/${shop4}`, { cookie: mestre, body: {} });
  t("PUT loja c/ licença vencida → 422 licenca_vencida", r.status === 422 && r.json?.erro === "licenca_vencida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await bookingShop(shop1, mundo0 + 500000);
  t("booking c/ licença vencida → 422 licenca_vencida", r.status === 422 && r.json?.erro === "licenca_vencida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  exec(`update company_licenses set status='aprovada' where campaign_id=? and company_id=? and tipo_licenca='comercio'`, campId, empresaId);

  sec("F — zoneamento: escrita validada + evento");
  r = await R("PATCH", `/territorios/${terrD}`, { cookie: mestre, body: { data: { zoneamento: "texto livre legado" } } });
  t("zoneamento texto livre → 400 zoneamento_invalido", r.status === 400 && r.json?.erro === "zoneamento_invalido", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("PATCH", `/territorios/${terrD}`, { cookie: mestre, body: { data: { zoneamento: { zone_rules: [{ tipo: "invalido", valor: 1 }] } } } });
  t("rule tipo inválido → 400", r.status === 400 && r.json?.erro === "zoneamento_invalido", `${r.status}`);
  r = await R("PATCH", `/territorios/${terrD}`, { cookie: mestre, body: { data: { zoneamento: { zone_rules: [{ tipo: "uso", valor: "comercial", descricao: "só comércio" }] } } } });
  t("zoneamento válido → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const evZona = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='territorio.zoneamento'", campId, terrD);
  t("evento territorio.zoneamento emitido", evZona.length >= 1, `n=${evZona.length}`);

  sec("G — zoneamento: gates em properties e production_jobs");
  // terrA: uso=comercial
  r = await R("POST", "/properties", { cookie: mestre, body: {
    tipo: "casa", territoryId: terrA, characterId: charOk, requestId: "l2b-prop-1",
  } });
  t("imóvel 'casa' em zona 'comercial' → 422 zoneamento_invalido", r.status === 422 && r.json?.erro === "zoneamento_invalido" && String(r.json?.motivo ?? "").includes("uso"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", "/properties", { cookie: mestre, body: {
    tipo: "comercial", territoryId: terrA, characterId: charOk, requestId: "l2b-prop-2",
  } });
  t("imóvel 'comercial' em zona 'comercial' → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // Território sem zoneamento → gate inerte.
  const terrE = await mkTerr("Zona Sem Regra", {});
  r = await R("POST", "/properties", { cookie: mestre, body: {
    tipo: "casa", territoryId: terrE, characterId: charOk, requestId: "l2b-prop-4",
  } });
  t("imóvel em território SEM zoneamento → 201 (inerte)", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // terrB: max_lotes=1
  r = await R("POST", "/properties", { cookie: mestre, body: {
    tipo: "terreno", territoryId: terrB, characterId: charOk, requestId: "l2b-prop-5",
  } });
  t("1º imóvel em max_lotes=1 → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", "/properties", { cookie: mestre, body: {
    tipo: "terreno", territoryId: terrB, characterId: charOk, requestId: "l2b-prop-6",
  } });
  t("2º imóvel excede max_lotes → 422 zoneamento_invalido", r.status === 422 && r.json?.erro === "zoneamento_invalido" && String(r.json?.motivo ?? "").includes("max_lotes"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // production_jobs: terrA uso=comercial bloqueia domain industrial; terrC uso=rural aceita rural e bloqueia industrial
  r = await jobEmp("world_place", placeAId, recInd, "g1");
  t("job industrial em zona 'comercial' → 422 zoneamento_invalido", r.status === 422 && r.json?.erro === "zoneamento_invalido", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await jobEmp("world_place", placeCId, recRural, "g2");
  t("job rural em zona 'rural' → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await jobEmp("world_place", placeCId, recInd, "g3");
  t("job industrial em zona 'rural' → 422", r.status === 422 && r.json?.erro === "zoneamento_invalido", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await jobEmp(null, null, recInd, "g4");
  t("job SEM local → zoneamento inerte → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
