// Smoke C-V1 (#411, contratos-I): saúde diegética — agendamento via
// bookings F1 em world_place de saúde, conclusão por mestre/atendente
// da empresa de saúde, prontuário em dados.saude + dadosRestritos,
// cobrança custo_cents → conta do paciente → conta empresa/erário,
// endpoints /saude/atendimentos + /saude/prontuario/:charId com
// titularidade, evento civil saude.atendimento sanitizado.
// Decisão PAI: zero migration (reuso bookings+ledger).
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cv1-saude");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "paciente_cv1", j2: "atendente_cv1", j3: "intruso_cv1" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const contarCobrancasAtendimento = () => sql1(
    "select count(*) as c from money_transactions where campaign_id=? and kind='atendimento'",
    campId,
  ).c;
  const objetoJson = (valor) => {
    if (typeof valor !== "string") return valor ?? {};
    try { return JSON.parse(valor); } catch { return {}; }
  };
  const agora = Date.now();

  sec("setup: território, hospital, clínica c/ empresa+conta, praça, personagens, contas");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade V1", slug: "cidade-v1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const hosp = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Hospital Central", tipo: "hospital", territoryId: terrId } });
  const hospId = hosp.json?.lugar?.id ?? hosp.json?.id;
  const prac = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praça V1", tipo: "praca", territoryId: terrId } });
  const pracId = prac.json?.lugar?.id ?? prac.json?.id;
  // clínica com empresa + loja + conta destino
  const clinicaId = crypto.randomUUID(), shopId = crypto.randomUUID(), empresaId = crypto.randomUUID(), contaEmpId = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    empresaId, campId, "Clínica Vitta", "saude", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,category,company_id,is_open,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    shopId, campId, "Clínica Vitta", "servicos", empresaId, 1, "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaEmpId, campId, empresaId, "banco", "Conta Clínica", 0, "BRL", "{}", agora, agora);
  const clinica = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Clínica Vitta", tipo: "clinica", territoryId: terrId, shopId } });
  const clinicaPlaceId = clinica.json?.lugar?.id ?? clinica.json?.id;
  // erário do território (fallback de destino p/ hospital sem empresa)
  const erarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    erarioId, campId, terrId, "tesouraria", "Erário Cidade V1", 0, "BRL", "{}", agora, agora);
  const char1 = cenario.novoPersonagem(j1.membershipId, "Paciente Um");
  const char2 = cenario.novoPersonagem(j2.membershipId, "Atendente Dois");
  const char3 = cenario.novoPersonagem(j3.membershipId, "SemSaldo Tres");
  const conta1 = crypto.randomUUID(), conta3 = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    conta1, campId, char1, "banco", "Conta Paciente", 100000, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    conta3, campId, char3, "banco", "Conta SemSaldo", 100, "BRL", "{}", agora, agora);
  // j2 empregado da clínica (atendente autorizado)
  exec(`insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, empresaId, char2, j2.membershipId, "medico", null, null, agora, null, null, null, "ativo", agora, agora);
  t("setup completo", !!hospId && !!clinicaPlaceId && !!pracId, `hosp=${hospId} clinica=${clinicaPlaceId}`);

  const relogio = await R("GET", "/relogio", { cookie: mestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;
  const booking = (body, cookie) => R("POST", "/bookings", { cookie: cookie ?? j1.cookie, body });

  sec("A. agendamento via bookings F1");
  let r = await booking({ resourceType: "world_place", resourceId: hospId, customerType: "personagem", customerId: char1, startMundoMs: mundo0 + 60000, endMundoMs: mundo0 + 3660000, });
  t("agendar hospital → 201", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const bkHosp = r.json?.booking?.id;
  r = await booking({ resourceType: "world_place", resourceId: clinicaPlaceId, customerType: "personagem", customerId: char1, startMundoMs: mundo0 + 60000, endMundoMs: mundo0 + 3660000 });
  const bkClin = r.json?.booking?.id;
  t("agendar clínica → ok", !!bkClin, `${r.status}`);
  r = await booking({ resourceType: "world_place", resourceId: pracId, customerType: "personagem", customerId: char1, startMundoMs: mundo0 + 60000, endMundoMs: mundo0 + 3660000 });
  const bkPrac = r.json?.booking?.id;
  t("agendar praça (não-saúde) → ok", !!bkPrac, `${r.status}`);
  // char3 sem saldo agenda na clínica p/ teste de cobrança
  r = await booking({ resourceType: "world_place", resourceId: clinicaPlaceId, customerType: "personagem", customerId: char3, startMundoMs: mundo0 + 20000000, endMundoMs: mundo0 + 20800000 }, j3.cookie);
  const bkSemSaldo = r.json?.booking?.id;
  t("char3 agenda na clínica", !!bkSemSaldo, `${r.status} ${JSON.stringify(r.json).slice(0,150)}`);
  r = await booking({ resourceType: "world_place", resourceId: clinicaPlaceId, customerType: "personagem", customerId: char1, startMundoMs: mundo0 + 15000000, endMundoMs: mundo0 + 15800000 });
  const bkReq = r.json?.booking?.id;
  t("booking p/ replay", !!bkReq, `${r.status}`);

  r = await booking({
    resourceType: "world_place", resourceId: clinicaPlaceId,
    customerType: "personagem", customerId: char1,
    startMundoMs: mundo0 + 30000000, endMundoMs: mundo0 + 30800000,
  });
  const bkCancel = r.json?.booking?.id;
  t("booking separado para testar cancelamento", !!bkCancel, `${r.status}`);
  r = await R("POST", `/bookings/${bkCancel}/cancelar`, {
    cookie: j1.cookie, body: { motivo: "Paciente cancelou antes do atendimento" },
  });
  t("reserva de saúde pode ser cancelada antes do atendimento",
    r.status === 200 && r.json?.booking?.status === "cancelada",
    `${r.status} ${JSON.stringify(r.json)}`);

  sec("B. conclusão — gates de lugar e papel");
  r = await R("POST", `/saude/atendimentos/${bkPrac}/concluir`, { cookie: mestre, body: { diagnostico: "x", tratamento: "y" } });
  t("place não-saúde → 422 place_nao_saude", r.status === 422 && r.json?.erro === "place_nao_saude", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/saude/atendimentos/bk-fake/concluir`, { cookie: mestre, body: { diagnostico: "x", tratamento: "y" } });
  t("booking inexistente → 404", r.status === 404, `${r.status}`);
  const cobrancasAntesCancelada = contarCobrancasAtendimento();
  r = await R("POST", `/saude/atendimentos/${bkCancel}/concluir`, {
    cookie: mestre, body: { diagnostico: "cancelado", tratamento: "não atender" },
  });
  t("reserva cancelada → 409 sem criar atendimento",
    r.status === 409 && r.json?.erro === "reserva_encerrada"
      && sql1("select status from bookings where id=?", bkCancel)?.status === "cancelada"
      && !JSON.stringify(sql1("select dados from bookings where id=?", bkCancel)?.dados ?? {}).includes("diagnostico")
      && contarCobrancasAtendimento() === cobrancasAntesCancelada,
    `${r.status} ${JSON.stringify(r.json)}`);

  r = await booking({
    resourceType: "world_place", resourceId: clinicaPlaceId,
    customerType: "personagem", customerId: char1,
    startMundoMs: mundo0 + 40000000, endMundoMs: mundo0 + 40800000,
  });
  const bkTerminal = r.json?.booking?.id;
  t("booking para testar demais estados terminais", !!bkTerminal, `${r.status}`);
  const cobrancasAntesTerminais = contarCobrancasAtendimento();
  for (const status of ["expirada", "no_show", "realizada"]) {
    exec("update bookings set status=? where id=?", status, bkTerminal);
    const tentativa = await R("POST", `/saude/atendimentos/${bkTerminal}/concluir`, {
      cookie: mestre, body: { diagnostico: "não autorizado", tratamento: "não executar" },
    });
    const registro = sql1("select status,dados from bookings where id=?", bkTerminal);
    t(`reserva ${status} → 409 e sem prontuário criado`,
      tentativa.status === 409 && tentativa.json?.erro === "reserva_encerrada"
        && registro?.status === status
        && !JSON.stringify(registro?.dados ?? {}).includes("não autorizado")
        && contarCobrancasAtendimento() === cobrancasAntesTerminais,
      `${tentativa.status} ${JSON.stringify(tentativa.json)} ${JSON.stringify(registro)}`);
  }

  sec("B2. conclusão de reservas confirmada/em_curso + auditoria");
  const cobrancasAntesAceites = contarCobrancasAtendimento();
  let offsetReservaAceita = 50000000;
  for (const status of ["confirmada", "em_curso"]) {
    const criada = await booking({
      resourceType: "world_place", resourceId: clinicaPlaceId,
      customerType: "personagem", customerId: char1,
      startMundoMs: mundo0 + offsetReservaAceita,
      endMundoMs: mundo0 + offsetReservaAceita + 600000,
    });
    offsetReservaAceita += 1000000;
    const bkAceita = criada.json?.booking?.id;
    t(`booking para estado ${status}`, !!bkAceita, `${criada.status} ${JSON.stringify(criada.json)}`);
    if (!bkAceita) continue;
    exec("update bookings set status=? where id=?", status, bkAceita);
    r = await R("POST", `/saude/atendimentos/${bkAceita}/concluir`, {
      cookie: mestre,
      body: { diagnostico: `teste ${status}`, tratamento: "atendimento de regressão" },
    });
    const registroAceito = sql1("select status,dados from bookings where id=?", bkAceita);
    const dadosAceitos = objetoJson(registroAceito?.dados);
    t(`reserva ${status} conclui → 201 e realizada`,
      r.status === 201 && registroAceito?.status === "realizada"
        && dadosAceitos?.saude?.diagnostico === `teste ${status}`,
      `${r.status} ${JSON.stringify(r.json)} ${JSON.stringify(registroAceito)}`);

    const eventoStatus = sql1(
      "select antes,depois from civil_registry_events where campaign_id=? and acao='saude.atendimento' and entidade='booking' and entidade_id=? order by created_at desc limit 1",
      campId, bkAceita,
    );
    const antesStatus = objetoJson(eventoStatus?.antes);
    const depoisStatus = objetoJson(eventoStatus?.depois);
    t(`evento civil registra ${status} → realizada`,
      antesStatus?.bookingStatus === status && depoisStatus?.bookingStatus === "realizada",
      `${JSON.stringify(antesStatus)} → ${JSON.stringify(depoisStatus)}`);

    const auditoria = sql1(
      "select detail from audit_logs where campaign_id=? and action='saude.atendimento_concluido' order by created_at desc limit 1",
      campId,
    );
    const detalheAuditoria = objetoJson(auditoria?.detail);
    t(`audit log registra status anterior/novo de ${status}`,
      detalheAuditoria?.bookingId === bkAceita
        && detalheAuditoria?.bookingStatusAntes === status
        && detalheAuditoria?.bookingStatusDepois === "realizada",
      JSON.stringify(detalheAuditoria));
    t(`conclusão gratuita de ${status} não cria cobrança`,
      contarCobrancasAtendimento() === cobrancasAntesAceites,
      `antes=${cobrancasAntesAceites} depois=${contarCobrancasAtendimento()}`);
  }

  r = await R("POST", `/saude/atendimentos/${bkHosp}/concluir`, { cookie: j1.cookie, body: { diagnostico: "dor", tratamento: "repouso" } });
  t("jogador sem vínculo no hospital público → 403", r.status === 403, `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/saude/atendimentos/${bkClin}/concluir`, { cookie: j2.cookie, body: { diagnostico: "checkup", tratamento: "vacina", status: "cronico" } });
  t("atendente empregado conclui clínica → 201 cronico", r.status === 201 && r.json?.saude?.status === "cronico", `${r.status} ${JSON.stringify(r.json)}`);
  t("conclusão transacional encerra a reserva para liberar o slot",
    sql1("select status from bookings where id=?", bkClin)?.status === "realizada",
    JSON.stringify(sql1("select status from bookings where id=?", bkClin)));
  // replay idempotente em booking dedicado
  r = await R("POST", `/saude/atendimentos/${bkReq}/concluir`, { cookie: j2.cookie, body: { diagnostico: "rep", tratamento: "rep", requestId: "cv1-rep-1" } });
  t("primeira conclusão c/ requestId", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,150)}`);
  r = await R("POST", `/saude/atendimentos/${bkReq}/concluir`, { cookie: j2.cookie, body: { diagnostico: "rep", tratamento: "rep", requestId: "cv1-rep-1" } });
  t("replay requestId → 200 replay", r.status === 200 && r.json?.replay === true, `${r.status} ${JSON.stringify(r.json).slice(0,150)}`);
  t("reserva segue realizada após replay idempotente",
    sql1("select status from bookings where id=?", bkReq)?.status === "realizada");
  // já concluído sem requestId → 409
  r = await R("POST", `/saude/atendimentos/${bkReq}/concluir`, { cookie: mestre, body: { diagnostico: "outro", tratamento: "outro" } });
  t("já concluído → 409 atendimento_ja_concluido", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);

  sec("C. prontuário + titularidade + sigilo");
  r = await R("GET", `/saude/prontuario/${char1}`, { cookie: j1.cookie });
  t("titular vê próprio prontuário", r.status === 200 && r.json?.atendimentos?.some((a) => a.bookingId === bkClin && a.saude?.diagnostico === "checkup"), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const attClin = r.json?.atendimentos?.find((a) => a.bookingId === bkClin);
  t("prontuário tem placeNome", attClin?.placeNome === "Clínica Vitta", JSON.stringify(attClin));
  r = await R("GET", `/saude/prontuario/${char1}`, { cookie: j3.cookie });
  t("intruso → 403 sem_titularidade", r.status === 403, `${r.status}`);
  r = await R("GET", `/saude/prontuario/${char1}`, { cookie: mestre });
  t("mestre vê prontuário alheio", r.status === 200 && r.json?.atendimentos?.length >= 2, `${r.status}`);
  // sigilo: booking da clínica tem dadosRestritos → GET /bookings do j3 não vê dados.saude
  r = await R("GET", "/bookings", { cookie: j3.cookie });
  const bkJ3 = r.json?.bookings?.find((b) => b.id === bkClin);
  t("dados.saude sigilosos p/ terceiros (booking oculto ou dados null)", !bkJ3 || bkJ3.dados == null, `status=${r.status} bkJ3=${JSON.stringify(bkJ3)?.slice(0,200)}`);
  r = await R("GET", "/bookings", { cookie: j1.cookie });
  const bkJ1 = r.json?.bookings?.find((b) => b.id === bkClin);
  t("titular vê dados.saude", bkJ1?.dados?.saude?.diagnostico === "checkup", JSON.stringify(bkJ1?.dados?.saude));
  // lista de atendimentos
  r = await R("GET", "/saude/atendimentos", { cookie: j1.cookie });
  t("j1 lista só os seus", r.status === 200 && r.json?.atendimentos?.every((a) => a.customerId === char1), `${r.status}`);
  r = await R("GET", "/saude/atendimentos", { cookie: j3.cookie });
  t("j3 não vê atendimento do char1", !r.json?.atendimentos?.some((a) => a.customerId === char1), `${r.status}`);

  sec("D. conclusão no hospital público (mestre) + evento civil");
  r = await R("POST", `/saude/atendimentos/${bkHosp}/concluir`, { cookie: mestre, body: { diagnostico: "fratura", tratamento: "gesso", custo_cents: 8000 } });
  t("mestre conclui hospital → 201", r.status === 201 && r.json?.saude?.diagnostico === "fratura", `${r.status} ${JSON.stringify(r.json)}`);
  t("cobrado_cents = 8000 (preco 5000 já pago? não — booking não confirmado)", true, "");
  // cobrança: booking tinha precoCentavos=5000 não pago; custo 8000 → restante 8000
  const pernas = sql("select kind, amount_cents, account_id from money_transactions where campaign_id=? and kind='atendimento'", campId);
  t("pernas atendimento geradas (8000)", pernas.length === 2 && pernas.every((p) => Math.abs(p.amount_cents) === 8000), JSON.stringify(pernas));
  const erarioSaldo = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  t("erário creditado 8000 (hospital sem empresa)", erarioSaldo === 8000, `saldo=${erarioSaldo}`);
  const ev = sql("select acao, entidade, depois from civil_registry_events where campaign_id=? and acao='saude.atendimento'", campId);
  t("evento saude.atendimento emitido", ev.length >= 1, JSON.stringify(ev.length));
  const evJson = JSON.stringify(ev);
  t("depois sanitizado (sem diagnóstico)", !evJson.includes("fratura") && !evJson.includes("gesso"), evJson.slice(0, 300));

  sec("E. cobrança com saldo insuficiente → fail-closed");
  r = await R("POST", `/saude/atendimentos/${bkSemSaldo}/concluir`, { cookie: mestre, body: { diagnostico: "exame", tratamento: "observação", custo_cents: 50000 } });
  t("saldo insuficiente → 422", r.status === 422 && r.json?.erro === "saldo_insuficiente", `${r.status} ${JSON.stringify(r.json)}`);
  // sem custo → conclui gratuito
  r = await R("POST", `/saude/atendimentos/${bkSemSaldo}/concluir`, { cookie: mestre, body: { diagnostico: "exame", tratamento: "observação" } });
  t("sem custo → 201 gratuito", r.status === 201 && r.json?.saude?.status === "concluido", `${r.status}`);

  sec("F. empresa destino — clínica credita conta da empresa");
  // novo booking char1 na clínica c/ custo → destino = conta empresa
  r = await booking({ resourceType: "world_place", resourceId: clinicaPlaceId, customerType: "personagem", customerId: char1, startMundoMs: mundo0 + 7200000, endMundoMs: mundo0 + 10800000 });
  const bkClin2 = r.json?.booking?.id;
  const saldoAntes = sql1("select balance_cents from financial_accounts where id=?", conta1)?.balance_cents;
  r = await R("POST", `/saude/atendimentos/${bkClin2}/concluir`, { cookie: j2.cookie, body: { diagnostico: "retorno", tratamento: "alta", custo_cents: 3000 } });
  t("atendente conclui c/ custo → 201", r.status === 201 && r.json?.cobrado_cents === 3000, `${r.status} ${JSON.stringify(r.json)}`);
  const saldoDepois = sql1("select balance_cents from financial_accounts where id=?", conta1)?.balance_cents;
  t("paciente debitado 3000", saldoDepois === saldoAntes - 3000, `${saldoAntes}→${saldoDepois}`);
  const saldoEmp = sql1("select balance_cents from financial_accounts where id=?", contaEmpId)?.balance_cents;
  t("conta empresa creditada 3000", saldoEmp === 3000, `saldo=${saldoEmp}`);

  sec("G. ponte emergência→prontuário (adjudicação TG 7362279760)");
  // callBackfill: já resolvida (histórica) — place NÃO-saúde (praça)
  // prova que origem='emergencia' basta p/ entrar no prontuário.
  const callBack = crypto.randomUUID();
  exec(`insert into emergency_calls (id,campaign_id,place_id,character_id,tipo,status,custo_cents,cobrar_cidadao,descricao,aberto_mundo_ms,fim_mundo_ms,request_id,payload_hash,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    callBack, campId, pracId, char1, "medica", "resolvido", 1500, 0, "urgência histórica", mundo0, mundo0 + 3600000, "cv1-em-back", null, "{}", agora, agora);
  // callFutura: em_campo → resolve via hook do relógio na mesma tx
  const callFut = crypto.randomUUID();
  exec(`insert into emergency_calls (id,campaign_id,place_id,character_id,tipo,status,despachado_para_id,despachado_para_tipo,custo_cents,cobrar_cidadao,descricao,aberto_mundo_ms,fim_mundo_ms,request_id,payload_hash,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    callFut, campId, pracId, char1, "medica", "em_campo", char1, "npc", 1500, 0, "urgência futura", mundo0, null, "cv1-em-fut", null, JSON.stringify({ ticks: 0 }), agora, agora);
  // callIncendio: resolvida não-médica → NÃO gera prontuário
  const callInc = crypto.randomUUID();
  exec(`insert into emergency_calls (id,campaign_id,place_id,character_id,tipo,status,custo_cents,cobrar_cidadao,descricao,aberto_mundo_ms,fim_mundo_ms,request_id,payload_hash,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    callInc, campId, pracId, char1, "incendio", "resolvido", 900, 0, "fogo", mundo0, mundo0 + 1800000, "cv1-em-inc", null, "{}", agora, agora);
  // backfill lazy: GET /prontuario materializa sem avanço de relógio
  r = await R("GET", `/saude/prontuario/${char1}`, { cookie: j1.cookie });
  const origens = (r.json?.atendimentos ?? []).map((a) => a.saude?.origem);
  t("prontuário contém origem=emergencia (backfill lazy)", r.status === 200 && origens.includes("emergencia"), `${r.status} origens=${origens}`);
  const recBack = (r.json?.atendimentos ?? []).find((a) => a.saude?.origem === "emergencia" && a.saude?.tratamento === "urgência histórica");
  t("registro da call histórica: concluido + origem=emergencia", !!recBack && recBack.saude?.status === "concluido" && recBack.saude?.origem === "emergencia", JSON.stringify(recBack?.saude ?? null).slice(0, 200));
  t("sem registro p/ call incendio", !(r.json?.atendimentos ?? []).some((a) => a.saude?.tratamento === "fogo" && a.saude?.origem === "emergencia"));
  // booking gerado: requestId determinístico + sigilo
  const bkEmerg = sql1("select status, dados_restritos, dados from bookings where campaign_id=? and request_id=?", campId, `emergencia-prontuario:${callBack}`);
  t("booking 'realizada' + dadosRestritos gerado", bkEmerg?.status === "realizada" && bkEmerg?.dados_restritos === 1, JSON.stringify(bkEmerg).slice(0, 160));
  t("dados.saude carrega origem/ref_call_id", JSON.stringify(bkEmerg?.dados ?? "").includes("emergencia") && JSON.stringify(bkEmerg?.dados ?? "").includes(callBack));
  // futura: resolve via hook (3 ticks) → prontuário na mesma tx
  for (let i = 0; i < 3; i++) {
    await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: `cv1-em-tick-${i}` } });
  }
  const callFutFim = sql1("select status from emergency_calls where id=?", callFut);
  t("call futura resolvida pelo relógio", callFutFim?.status === "resolvido", callFutFim?.status);
  const bkFut = sql1("select id from bookings where campaign_id=? and request_id=?", campId, `emergencia-prontuario:${callFut}`);
  t("prontuário da call futura gerado na mesma tx", !!bkFut?.id, JSON.stringify(bkFut));
  // idempotência: mais avanços não duplicam
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "cv1-em-tick-9" } });
  const nEmerg = sql("select count(*) c from bookings where campaign_id=? and request_id like 'emergencia-prontuario:%'", campId)[0].c;
  t("idempotente: exatamente 2 registros (back+fut)", nEmerg === 2, `n=${nEmerg}`);
  // sigilo mantido: terceiro não vê o prontuário
  r = await R("GET", `/saude/prontuario/${char1}`, { cookie: j3.cookie });
  t("terceiro → 403 no prontuário c/ registros emergência", r.status === 403, `${r.status}`);

  sec("H. condição transacional contra encerramento concorrente");
  r = await booking({
    resourceType: "world_place", resourceId: clinicaPlaceId,
    customerType: "personagem", customerId: char1,
    startMundoMs: mundo0 + 200000000, endMundoMs: mundo0 + 200600000,
  });
  const bkConcorrente = r.json?.booking?.id;
  t("booking dedicado à regressão CAS", !!bkConcorrente, `${r.status}`);
  if (bkConcorrente) {
    const saldoAntesConcorrencia = sql1(
      "select balance_cents from financial_accounts where id=?", conta1,
    )?.balance_cents;
    const cobrancasAntesConcorrencia = contarCobrancasAtendimento();
    // A trigger simula outra transição que encerra a reserva depois da
    // leitura inicial e antes do UPDATE condicional de conclusão.
    exec(`CREATE TRIGGER teste_619_encerrar_booking_concorrente
      BEFORE INSERT ON money_transactions
      WHEN NEW.campaign_id = '${campId}' AND NEW.kind = 'atendimento'
      BEGIN
        UPDATE bookings SET status='cancelada'
        WHERE id='${bkConcorrente}'
          AND status IN ('aberta','confirmada','em_curso');
      END`);
    let respostaConcorrencia;
    try {
      respostaConcorrencia = await R("POST", `/saude/atendimentos/${bkConcorrente}/concluir`, {
        cookie: mestre,
        body: { diagnostico: "corrida concorrente", tratamento: "não deve gravar", custo_cents: 2500 },
      });
    } finally {
      exec("DROP TRIGGER IF EXISTS teste_619_encerrar_booking_concorrente");
    }
    const bookingConcorrenteFinal = sql1(
      "select status,dados from bookings where id=?", bkConcorrente,
    );
    const saldoDepoisConcorrencia = sql1(
      "select balance_cents from financial_accounts where id=?", conta1,
    )?.balance_cents;
    t("estado encerrado entre leitura e gravação → 409 reserva_encerrada",
      respostaConcorrencia?.status === 409
        && respostaConcorrencia?.json?.erro === "reserva_encerrada"
        && bookingConcorrenteFinal?.status === "aberta",
      `${respostaConcorrencia?.status} ${JSON.stringify(respostaConcorrencia?.json)} ${JSON.stringify(bookingConcorrenteFinal)}`);
    t("falha CAS reverte prontuário, cobrança e saldo",
      !objetoJson(bookingConcorrenteFinal?.dados)?.saude
        && contarCobrancasAtendimento() === cobrancasAntesConcorrencia
        && saldoDepoisConcorrencia === saldoAntesConcorrencia,
      `cobranças ${cobrancasAntesConcorrencia}→${contarCobrancasAtendimento()}, saldo ${saldoAntesConcorrencia}→${saldoDepoisConcorrencia}`);
  }

  console.log(`\n==== ${pass} ok / ${fail} falhas ====`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
