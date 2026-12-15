// Smoke C-P1 (#411, contratos-I): custódia prisional — entrada por
// flag do mestre (V1), unidade prisional validada (flag
// data.unidade_prisional ou nome/tipo 'pris'), progressão de
// regime, soltura manual, fuga só mestre, ponte leve
// characters.data.custodia, materialização no relógio
// (faltam_dias-- por dia de mundo; fim_previsto/faltam=0 → soltura
// automática + evento prisao.liberacao), idempotência
// requestId+payloadHash, eventos civis prisao.* públicos.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cp1-prisional");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "detido_cp1", j2: "livre_cp1", j3: "fujido_cp1" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();

  sec("setup: território + prisão + lugar comum + personagens");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade P1", slug: "cidade-p1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const prisao = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Penitenciária Central", tipo: "unidade", territoryId: terrId, data: { unidade_prisional: true } } });
  const prisaoId = prisao.json?.lugar?.id ?? prisao.json?.id;
  const comum = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praça P1", tipo: "praca", territoryId: terrId } });
  const comumId = comum.json?.lugar?.id ?? comum.json?.id;
  const char1 = cenario.novoPersonagem(j1.membershipId, "Detido Um");
  const char2 = cenario.novoPersonagem(j2.membershipId, "Condenado Dois");
  const char3 = cenario.novoPersonagem(j3.membershipId, "Fujido Tres");
  t("setup completo", !!prisaoId && !!comumId && !!char1, `prisao=${prisaoId}`);

  const relogio = await R("GET", "/relogio", { cookie: mestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;

  sec("A. criação de custódia — gates");
  let r = await R("POST", "/prisional/custodias", { cookie: j1.cookie, body: { character_id: char2, unidade_place_id: prisaoId } });
  t("jogador → 403", r.status === 403, `${r.status}`);
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: "char-fake", unidade_place_id: prisaoId } });
  t("personagem inexistente → 404", r.status === 404, `${r.status}`);
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char1, unidade_place_id: comumId } });
  t("unidade comum → 422 unidade_prisional_invalida", r.status === 422 && r.json?.erro === "unidade_prisional_invalida", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char1, unidade_place_id: prisaoId, status: "bogus" } });
  t("status inválido → 400", r.status === 400, `${r.status}`);

  sec("B. criação válida + ponte characters.data.custodia");
  const reqId1 = "cp1-custodia-001";
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char1, unidade_place_id: prisaoId, faltam_dias: 5, requestId: reqId1 } });
  t("cria preventiva → 201", r.status === 201 && r.json?.custodia?.status === "preventiva", `${r.status} ${JSON.stringify(r.json)}`);
  const cus1 = r.json?.custodia?.id;
  t("faltam_dias=5", r.json?.custodia?.faltamDias === 5, JSON.stringify(r.json?.custodia));
  // replay idempotente
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char1, unidade_place_id: prisaoId, faltam_dias: 5, requestId: reqId1 } });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.custodia?.id === cus1, `${r.status}`);
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char1, unidade_place_id: comumId, faltam_dias: 9, requestId: reqId1 } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // já detido
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char1, unidade_place_id: prisaoId } });
  t("personagem já detido → 409", r.status === 409 && r.json?.erro === "personagem_ja_detido", `${r.status} ${JSON.stringify(r.json)}`);
  // ponte leve
  const ch1data = JSON.parse(sql1("select data from characters where id=?", char1)?.data ?? "{}");
  t("characters.data.custodia populada", ch1data?.custodia?.prisao_id === cus1 && ch1data?.custodia?.status === "preventiva" && ch1data?.custodia?.faltam_dias === 5, JSON.stringify(ch1data?.custodia));
  // evento civil
  const ev = sql("select acao, entidade, entidade_id from civil_registry_events where campaign_id=? and acao='prisao.registro'", campId);
  t("evento prisao.registro emitido", ev.length === 1 && ev[0].entidade === "prison_record" && ev[0].entidade_id === cus1, JSON.stringify(ev));

  sec("C. leitura — sanitização jogador vs mestre");
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char2, unidade_place_id: prisaoId, status: "condenado", faltam_dias: 10, data: { motivo: "furto qualificado" } } });
  const cus2 = r.json?.custodia?.id;
  t("segunda custódia condenado", r.status === 201 && r.json?.custodia?.status === "condenado", `${r.status}`);
  r = await R("GET", `/prisional/custodias/${cus2}`, { cookie: j2.cookie });
  t("jogador GET sem data interna", r.status === 200 && r.json?.custodia && !("data" in r.json.custodia), JSON.stringify(r.json?.custodia));
  r = await R("GET", `/prisional/custodias/${cus2}`, { cookie: mestre });
  t("mestre GET com data", r.status === 200 && r.json?.custodia?.data?.motivo === "furto qualificado", JSON.stringify(r.json?.custodia?.data));
  r = await R("GET", "/prisional/custodias", { cookie: j1.cookie });
  t("GET lista ampla", r.status === 200 && Array.isArray(r.json?.custodias) && r.json.custodias.length >= 2, `${r.status}`);

  sec("D. verbos — progredir/soltar/fugir");
  r = await R("POST", `/prisional/custodias/${cus1}/soltar`, { cookie: j1.cookie, body: {} });
  t("jogador soltar → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/prisional/custodias/${cus1}/bogus`, { cookie: mestre, body: {} });
  t("verbo desconhecido → 404", r.status === 404, `${r.status}`);
  r = await R("POST", `/prisional/custodias/${cus1}/progredir`, { cookie: mestre, body: { faltam_dias: 2, fim_previsto_mundo_ms: mundo0 + 2 * 24 * 3600000, motivo: "bom comportamento" } });
  t("progredir preventiva→progredido + faltam=2", r.status === 200 && r.json?.custodia?.status === "progredido" && r.json?.custodia?.faltamDias === 2, `${r.status} ${JSON.stringify(r.json?.custodia)}`);
  const evProg = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='prisao.progressao'", campId, cus1);
  t("evento prisao.progressao", evProg.length === 1, JSON.stringify(evProg));
  // soltar manual
  r = await R("POST", `/prisional/custodias/${cus1}/soltar`, { cookie: mestre, body: { motivo: "progressão de regime" } });
  t("soltar → status solto", r.status === 200 && r.json?.custodia?.status === "solto", `${r.status}`);
  const ch1data2 = JSON.parse(sql1("select data from characters where id=?", char1)?.data ?? "{}");
  t("ponte custodia removida após soltura", !("custodia" in (ch1data2 ?? {})), JSON.stringify(ch1data2?.custodia));
  r = await R("POST", `/prisional/custodias/${cus1}/fugir`, { cookie: mestre, body: {} });
  t("solto é terminal → 409", r.status === 409, `${r.status}`);
  // fuga — só mestre
  r = await R("POST", `/prisional/custodias/${cus2}/fugir`, { cookie: j2.cookie, body: {} });
  t("jogador fugir → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/prisional/custodias/${cus2}/fugir`, { cookie: mestre, body: { motivo: "arrombou o muro" } });
  t("mestre fugir → status fuga", r.status === 200 && r.json?.custodia?.status === "fuga", `${r.status} ${JSON.stringify(r.json)}`);
  const evFuga = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='prisao.fuga'", campId, cus2);
  t("evento prisao.fuga", evFuga.length === 1, JSON.stringify(evFuga));
  r = await R("POST", `/prisional/custodias/${cus2}/progredir`, { cookie: mestre, body: {} });
  t("fuga é terminal → 409", r.status === 409, `${r.status}`);

  sec("E. relógio — progressão e soltura automática");
  // char3: preventiva faltam_dias=2 → avança 1 dia → faltam=1
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char3, unidade_place_id: prisaoId, faltam_dias: 2 } });
  const cus3 = r.json?.custodia?.id;
  t("custódia char3 preventiva", r.status === 201, `${r.status}`);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 1 }, comandoId: "cp1-av-1" } });
  let row3 = sql1("select status, faltam_dias, data from prison_records where id=?", cus3);
  t("1 dia → faltam_dias 2→1 (ainda ativa)", row3?.status === "preventiva" && row3?.faltam_dias === 1, `${row3?.status} faltam=${row3?.faltam_dias}`);
  // avança mais 1 dia → faltam=0 → soltura automática
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 1 }, comandoId: "cp1-av-2" } });
  row3 = sql1("select status, faltam_dias from prison_records where id=?", cus3);
  t("faltam=0 → solto automático", row3?.status === "solto" && row3?.faltam_dias === 0, `${row3?.status} faltam=${row3?.faltam_dias}`);
  const evLib = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='prisao.liberacao'", campId, cus3);
  t("evento prisao.liberacao no relógio", evLib.length === 1, JSON.stringify(evLib));
  const ch3data = JSON.parse(sql1("select data from characters where id=?", char3)?.data ?? "{}");
  t("ponte custodia removida após liberação automática", !("custodia" in (ch3data ?? {})), JSON.stringify(ch3data?.custodia));
  // idempotência do relógio: avançar de novo não re-emite
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 1 }, comandoId: "cp1-av-3" } });
  const evLib2 = sql("select count(*) n from civil_registry_events where campaign_id=? and entidade_id=? and acao='prisao.liberacao'", campId, cus3);
  t("relógio idempotente (sem evento duplicado)", evLib2[0].n === 1, `n=${evLib2[0].n}`);

  sec("F. soltura por fim_previsto_mundo_ms");
  const char4 = cenario.novoPersonagem(j2.membershipId, "Prazo Quatro");
  const relogio2 = await R("GET", "/relogio", { cookie: mestre });
  const mundo1 = relogio2.json?.mundoAgora ?? 0;
  const fimPrev = mundo1 + 3600000; // fim_previsto é tempo de MUNDO
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char4, unidade_place_id: prisaoId, fim_previsto_mundo_ms: fimPrev } });
  const cus4 = r.json?.custodia?.id;
  t("custódia com fim_previsto", r.status === 201 && r.json?.custodia?.faltamDias >= 1, `${r.status} faltam=${r.json?.custodia?.faltamDias}`);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 3 }, comandoId: "cp1-av-4" } });
  const row4 = sql1("select status from prison_records where id=?", cus4);
  t("fim_previsto atingido → solto", row4?.status === "solto", `${row4?.status}`);

  sec("G. regressão: personagem novo pode ser detido após soltura");
  r = await R("POST", "/prisional/custodias", { cookie: mestre, body: { character_id: char1, unidade_place_id: prisaoId, status: "condenado" } });
  t("re-detém char1 solto", r.status === 201 && r.json?.custodia?.status === "condenado", `${r.status} ${JSON.stringify(r.json)}`);

  console.log(`\n==== ${pass} ok / ${fail} falhas ====`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
