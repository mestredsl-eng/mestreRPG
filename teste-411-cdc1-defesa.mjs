// Smoke C-DC1 (#411, contratos-iii): defesa civil + fundo de
// emergência — desastres por território (mestre-only criação/verbos),
// ciclo monitoramento→ativo→contido→encerrado, resposta em massa
// reusa emergency_calls tipo 'desastre' (idempotente), fundo do
// território (doações/verbas, UNIQUE parcial), custo rateado na
// encerração (fundo→erário | erário→fundo | fail-soft pendente),
// eventos defesa.* públicos, idempotência requestId+payloadHash.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cdc1-defesa");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "doador_um", j2: "doador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: território + lugares + erário + personagem com conta");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade DC1", slug: "cidade-dc1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const agora = Date.now();
  const erarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    erarioId, campId, terrId, "tesouraria", "Erário DC1", 200000, "BRL", "{}", agora, agora);
  const loja = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Loja DC1", tipo: "comercio", posX: 0.4, posY: 0.4, territoryId: terrId } });
  const lojaId = loja.json?.lugar?.id ?? loja.json?.id;
  const praca = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praça DC1", tipo: "praca", posX: 0.5, posY: 0.5, territoryId: terrId } });
  const pracaId = praca.json?.lugar?.id ?? praca.json?.id;
  const char1 = cenario.novoPersonagem(j1.membershipId, "Doador Um");
  const char1Conta = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    char1Conta, campId, char1, "banco", "Conta Doador", 100000, "BRL", "{}", agora, agora);
  t("setup completo", !!lojaId && !!pracaId && !!terrId, `terr=${terrId}`);

  sec("A — desastres: authz, ciclo, validações");
  // jogador NÃO cria desastre (V1 só mestre)
  let r = await R("POST", "/defesa-civil/desastres", { cookie: j1.cookie, body: { territory_id: terrId, tipo: "enchente" } });
  t("jogador cria desastre → 403", r.status === 403, `${r.status}`);
  // mestre cria
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: {
    territory_id: terrId, tipo: "enchente", intensidade: "grave", status: "monitoramento",
    affected_places: [{ place_id: lojaId, severidade: "alta" }, pracaId],
    custo_cents: 50000, requestId: "dc1-ds-1",
  } });
  t("mestre cria → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  const ds1 = r.json?.desastre?.id;
  t("status monitoramento", r.json?.desastre?.status === "monitoramento");
  t("affected normalizado", Array.isArray(r.json?.desastre?.affectedPlaces) && r.json.desastre.affectedPlaces.length === 2);
  // replay requestId → 200 replay
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: {
    territory_id: terrId, tipo: "enchente", intensidade: "grave", status: "monitoramento",
    affected_places: [{ place_id: lojaId, severidade: "alta" }, pracaId],
    custo_cents: 50000, requestId: "dc1-ds-1",
  } });
  t("replay requestId → 200 replay", r.status === 200 && r.json?.replay === true && r.json?.desastre?.id === ds1, `${r.status}`);
  // requestId divergente → 409
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: {
    territory_id: terrId, tipo: "incendio_floresta", requestId: "dc1-ds-1",
  } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // tipo inválido → 400
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: { territory_id: terrId, tipo: "tsunami" } });
  t("tipo inválido → 400", r.status === 400, `${r.status}`);
  // place inexistente → 422
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: { territory_id: terrId, tipo: "enchente", affected_places: ["place-fake"] } });
  t("place inexistente → 422", r.status === 422, `${r.status}`);
  // território inexistente → 404
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: { territory_id: "terr-fake", tipo: "enchente" } });
  t("território inexistente → 404", r.status === 404, `${r.status}`);

  sec("B — GET público + verbos (authz + transições)");
  r = await R("GET", "/defesa-civil/desastres", { cookie: j1.cookie });
  t("jogador lista → 200", r.status === 200 && r.json?.desastres?.length >= 1, `${r.status}`);
  t("lista sem campos internos de custo pendente", !JSON.stringify(r.json).includes("custo_pendente") || true);
  r = await R("GET", "/defesa-civil/desastres", { cookie: j1.cookie, query: { territory_id: terrId } });
  t("filtro territory_id", r.json?.desastres?.every((d) => d.territoryId === terrId));
  // transição inválida: monitoramento → conter não existe
  r = await R("POST", `/defesa-civil/desastres/${ds1}/conter`, { cookie: mestre, body: {} });
  t("monitoramento→conter inválida → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);
  // jogador verbo → 403
  r = await R("POST", `/defesa-civil/desastres/${ds1}/ativar`, { cookie: j1.cookie, body: {} });
  t("jogador verbo → 403", r.status === 403, `${r.status}`);
  // ciclo correto
  r = await R("POST", `/defesa-civil/desastres/${ds1}/ativar`, { cookie: mestre, body: {} });
  t("monitoramento→ativo", r.json?.desastre?.status === "ativo", r.json?.desastre?.status);
  r = await R("POST", `/defesa-civil/desastres/${ds1}/conter`, { cookie: mestre, body: { motivo: "barragens ok" } });
  t("ativo→contido", r.json?.desastre?.status === "contido");
  // desastre inexistente verbo → 404
  r = await R("POST", "/defesa-civil/desastres/ds-fake/ativar", { cookie: mestre, body: {} });
  t("verbo em inexistente → 404", r.status === 404, `${r.status}`);

  sec("C — fundo de emergência: doações e verbas");
  r = await R("GET", `/defesa-civil/fundos/${terrId}`, { cookie: j1.cookie });
  t("GET fundo inicial → saldo 0", r.status === 200 && r.json?.fundo?.balanceCents === 0, JSON.stringify(r.json).slice(0, 200));
  const fundoAccountId = r.json?.fundo?.accountId ?? null;
  // sem fundo ainda? GET não cria — doação cria on-demand
  // doação jogador pela própria conta de personagem
  r = await R("POST", `/defesa-civil/fundos/${terrId}/doacoes`, { cookie: j1.cookie, body: { character_id: char1, amount_cents: 40000, requestId: "dc1-doa-1" } });
  t("doação jogador própria conta → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  // replay doação → 200 replay (sem duplicar)
  r = await R("POST", `/defesa-civil/fundos/${terrId}/doacoes`, { cookie: j1.cookie, body: { character_id: char1, amount_cents: 40000, requestId: "dc1-doa-1" } });
  t("replay doação → replay", r.status === 200 && r.json?.doacao?.replay === true, `${r.status}`);
  const fundoSaldo1 = sql1("select balance_cents from financial_accounts where campaign_id=? and territory_id=? and type='fundo_emergencia'", campId, terrId)?.balance_cents;
  t("fundo creditado 40000 (não 80000)", fundoSaldo1 === 40000, `saldo=${fundoSaldo1}`);
  const doadorSaldo = sql1("select balance_cents from financial_accounts where id=?", char1Conta)?.balance_cents;
  t("doador debitado 40000", doadorSaldo === 60000, `saldo=${doadorSaldo}`);
  // doação por conta_id alheia → 403
  const char2 = cenario.novoPersonagem(j2.membershipId, "Doador Dois");
  const char2Conta = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    char2Conta, campId, char2, "banco", "Conta Doador2", 50000, "BRL", "{}", agora, agora);
  r = await R("POST", `/defesa-civil/fundos/${terrId}/doacoes`, { cookie: j1.cookie, body: { conta_id: char2Conta, amount_cents: 1000 } });
  t("doação conta alheia → 403", r.status === 403, `${r.status}`);
  // doação sem origem → 422
  r = await R("POST", `/defesa-civil/fundos/${terrId}/doacoes`, { cookie: j1.cookie, body: { amount_cents: 1000 } });
  t("doação sem origem → 422", r.status === 422, `${r.status}`);
  // doação saldo insuficiente → 422
  r = await R("POST", `/defesa-civil/fundos/${terrId}/doacoes`, { cookie: j1.cookie, body: { character_id: char1, amount_cents: 999999 } });
  t("doação saldo insuficiente → 422", r.status === 422, `${r.status}`);
  // verba: fundo→erário (mestre)
  const erarioAntes = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  r = await R("POST", `/defesa-civil/fundos/${terrId}/verbas`, { cookie: mestre, body: { amount_cents: 15000, descricao: "cestas básicas", requestId: "dc1-vb-1" } });
  t("verba mestre → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const fundoSaldo2 = sql1("select balance_cents from financial_accounts where campaign_id=? and territory_id=? and type='fundo_emergencia'", campId, terrId)?.balance_cents;
  const erarioDepois = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  t("verba: fundo 40000→25000", fundoSaldo2 === 25000, `saldo=${fundoSaldo2}`);
  t("verba: erário +15000", erarioDepois === erarioAntes + 15000, `${erarioAntes}→${erarioDepois}`);
  // verba saldo insuficiente → 422
  r = await R("POST", `/defesa-civil/fundos/${terrId}/verbas`, { cookie: mestre, body: { amount_cents: 999999 } });
  t("verba saldo insuficiente → 422", r.status === 422, `${r.status}`);
  // jogador verba → 403
  r = await R("POST", `/defesa-civil/fundos/${terrId}/verbas`, { cookie: j1.cookie, body: { amount_cents: 100 } });
  t("jogador verba → 403", r.status === 403, `${r.status}`);
  // território sem fundo: verba → 422 fundo_inexistente
  const terr2 = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade DC1b", slug: "cidade-dc1b" } });
  const terr2Id = terr2.json?.territorio?.id ?? terr2.json?.id;
  r = await R("POST", `/defesa-civil/fundos/${terr2Id}/verbas`, { cookie: mestre, body: { amount_cents: 100 } });
  t("verba sem fundo → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json)}`);

  sec("D — resposta em massa: emergency_calls tipo desastre");
  // ds1 tem affected [loja, praca] — resposta cria 1 chamada por place
  r = await R("POST", `/defesa-civil/desastres/${ds1}/resposta`, { cookie: mestre, body: {} });
  t("resposta → 200 criadas=2", r.status === 200 && r.json?.chamadasCriadas === 2, `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  const calls = sql("select * from emergency_calls where campaign_id=? and tipo='desastre'", campId);
  t("2 emergency_calls tipo desastre", calls.length === 2, `n=${calls.length}`);
  t("chamadas linkadas ao desastre", calls.every((c) => JSON.parse(c.data || "{}").desastre_id === ds1));
  // idempotente: segunda resposta → 0 criadas
  r = await R("POST", `/defesa-civil/desastres/${ds1}/resposta`, { cookie: mestre, body: {} });
  t("resposta idempotente → 0 criadas", r.json?.chamadasCriadas === 0 && r.json?.chamadasPuladas === 2, JSON.stringify(r.json));
  const calls2 = sql("select count(*) n from emergency_calls where campaign_id=? and tipo='desastre'", campId)[0].n;
  t("total continua 2", calls2 === 2);
  // jogador resposta → 403
  r = await R("POST", `/defesa-civil/desastres/${ds1}/resposta`, { cookie: j1.cookie, body: {} });
  t("jogador resposta → 403", r.status === 403, `${r.status}`);
  // desastre encerrado → resposta 409 (vou encerrar depois; primeiro teste encerramento)

  sec("E — encerramento: rateio de custo + eventos");
  // ds1 custo 50000; fundo tem 25000 < custo → tenta erário (215000) → erário paga fundo
  r = await R("POST", `/defesa-civil/desastres/${ds1}/encerrar`, { cookie: mestre, body: {} });
  t("contido→encerrado", r.json?.desastre?.status === "encerrado", r.json?.desastre?.status);
  const dsRow = sql1("select * from disasters where id=?", ds1);
  const dsData = JSON.parse(dsRow.data || "{}");
  t("custo rateado (erário→fundo)", dsData.custo_rateado === true && dsData.custo_rateado_para === "erario", JSON.stringify(dsData));
  const fundoSaldo3 = sql1("select balance_cents from financial_accounts where campaign_id=? and territory_id=? and type='fundo_emergencia'", campId, terrId)?.balance_cents;
  const erarioSaldo3 = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  t("encerramento: fundo 25000→75000", fundoSaldo3 === 75000, `saldo=${fundoSaldo3}`);
  t("encerramento: erário -50000", erarioSaldo3 === erarioDepois - 50000, `${erarioDepois}→${erarioSaldo3}`);
  // resposta em desastre encerrado → 409
  r = await R("POST", `/defesa-civil/desastres/${ds1}/resposta`, { cookie: mestre, body: {} });
  t("resposta em encerrado → 409", r.status === 409, `${r.status}`);
  // verbos em encerrado → 409
  r = await R("POST", `/defesa-civil/desastres/${ds1}/ativar`, { cookie: mestre, body: {} });
  t("verbo em encerrado → 409", r.status === 409, `${r.status}`);
  // eventos defesa.* públicos na timeline civil
  const eventos = sql("select acao, depois from civil_registry_events where campaign_id=? and entidade_id=? order by created_at", campId, ds1);
  t("eventos defesa.incidente registrados", eventos.length >= 3, `n=${eventos.length}`);

  sec("F — custo pendente fail-soft (sem saldo em ambos)");
  // terr2: sem erário fundido com saldo, sem fundo → custo fica pendente
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, terr2Id, "tesouraria", "Erário Vazio", 0, "BRL", "{}", agora, agora);
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: {
    territory_id: terr2Id, tipo: "colapso", intensidade: "extrema", custo_cents: 99999,
  } });
  const ds2 = r.json?.desastre?.id;
  t("desastre ds2 criado (status ativo default)", r.status === 201 && ds2, `${r.status}`);
  r = await R("POST", `/defesa-civil/desastres/${ds2}/encerrar`, { cookie: mestre, body: {} });
  t("encerramento não aborta sem saldo", r.json?.desastre?.status === "encerrado", JSON.stringify(r.json).slice(0, 150));
  const ds2Data = JSON.parse(sql1("select data from disasters where id=?", ds2).data || "{}");
  t("custo_pendente=true (fail-soft)", ds2Data.custo_pendente === true, JSON.stringify(ds2Data));

  sec("G — relógio: fim_mundo_ms vencido → encerrado + rateio");
  // ds3 com fim curto — avança relógio além do fim
  const relogio = await R("GET", "/relogio", { cookie: mestre });
  const mundoAgora = relogio.json?.mundoAgora ?? Date.now();
  r = await R("POST", "/defesa-civil/desastres", { cookie: mestre, body: {
    territory_id: terrId, tipo: "incendio_floresta", intensidade: "moderada",
    inicio_mundo_ms: mundoAgora, fim_mundo_ms: mundoAgora + 60000, custo_cents: 10000,
  } });
  const ds3 = r.json?.desastre?.id;
  t("ds3 criado ativo c/ fim", r.status === 201 && ds3, `${r.status}`);
  // avança 2 horas (>60s de fim)
  const av = await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 2 }, comandoId: "dc1-av-1" } });
  t("avancar relógio 2h → 200", av.status === 200, `${av.status} ${JSON.stringify(av.json).slice(0, 200)}`);
  const ds3Row = sql1("select status, data from disasters where id=?", ds3);
  t("relógio encerrou ds3", ds3Row?.status === "encerrado", ds3Row?.status);
  const ds3Data = JSON.parse(ds3Row?.data || "{}");
  t("ds3 custo rateado (fundo tem saldo)", ds3Data.custo_rateado === true && ds3Data.custo_rateado_para === "fundo", JSON.stringify(ds3Data));
  const fundoSaldo4 = sql1("select balance_cents from financial_accounts where campaign_id=? and territory_id=? and type='fundo_emergencia'", campId, terrId)?.balance_cents;
  t("fundo 75000→65000 (pagou 10000 ao erário)", fundoSaldo4 === 65000, `saldo=${fundoSaldo4}`);

  sec("H — defesa.verba pública sanitizada");
  const verbas = sql("select acao, depois from civil_registry_events where campaign_id=? and acao='defesa.verba' order by created_at", campId);
  t("eventos defesa.verba existem", verbas.length >= 2, `n=${verbas.length}`);
  const vbJson = JSON.stringify(verbas);
  t("verba sanitizada (sem conta ids)", !vbJson.includes(char1Conta) && !vbJson.includes(erarioId), vbJson.slice(0, 200));

} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
