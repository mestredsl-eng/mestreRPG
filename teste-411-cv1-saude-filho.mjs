// TDD FILHO — C-V1 SAÚDE (#411, contratos-I TG 7361594371)
// Realinhada à superfície real da PR #491: /saude/atendimentos,
// /saude/prontuario/:characterId, /saude/atendimentos/:bookingId/
// concluir — prontuário = bookings F1 world_place + dados.saude +
// dadosRestritos (zero migration, reuso procedures+ledger).
//
// Pinado: place de saúde por tipo/nome/unidade_saude; agendamento
// via bookings F1; conclusão só mestre/atendente (employment ativo
// na empresa dona do place via shop→company); 404 reserva
// inexistente, 422 place_nao_saude, 403 sem_atendimento/sem_
// titularidade; dados.saude{diagnostico,tratamento,status,custo_
// cents,concluido_em_mundo_ms} + dadosRestritos=true; cobrança
// custo restante via pernaFolha kind='atendimento' paciente→
// conta empresa → erário tesouraria (fail-closed saldo/sem destino);
// replay requestId em dados.saude.request_id; 409 atendimento_
// ja_concluido; evento saude.atendimento sanitizado (sem
// diagnóstico); listagem não vaza dados.saude; sigilo F1 herdado.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cv1-saude-filho");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);
  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "cv1_pac", j2: "cv1_ate", j3: "cv1_ter" } });
  const mestre = cenario.cookieMestre, campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);
  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();
  const dadosBk = (id) => { const d = sql1("select dados from bookings where id=?", id)?.dados; return d ? JSON.parse(d) : {}; };
  const saldo = (id) => sql1("select balance_cents b from financial_accounts where id=?", id)?.b;

  sec("setup C-V1: território, hospital, clínica c/ empresa+conta, praça, chars, contas");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade CV1F", slug: "cidade-cv1f" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const hosp = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Hospital CV1F", tipo: "hospital", territoryId: terrId } });
  const hospId = hosp.json?.lugar?.id ?? hosp.json?.id;
  const prac = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praca CV1F", tipo: "praca", territoryId: terrId } });
  const pracId = prac.json?.lugar?.id ?? prac.json?.id;
  const empresaId = crypto.randomUUID(), shopId = crypto.randomUUID(), contaEmpId = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    empresaId, campId, "Clinica CV1F", "saude", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,category,company_id,is_open,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    shopId, campId, "Clinica CV1F", "servicos", empresaId, 1, "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaEmpId, campId, empresaId, "banco", "Conta Clinica", 0, "BRL", "{}", agora, agora);
  const clinica = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Clinica CV1F", tipo: "clinica", territoryId: terrId, shopId } });
  const clinicaId = clinica.json?.lugar?.id ?? clinica.json?.id;
  const erarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    erarioId, campId, terrId, "tesouraria", "Erario CV1F", 0, "BRL", "{}", agora, agora);
  const charPac = cenario.novoPersonagem(j1.membershipId, "Paciente CV1F");
  const charAte = cenario.novoPersonagem(j2.membershipId, "Atendente CV1F");
  const charPobre = cenario.novoPersonagem(j3.membershipId, "Pobre CV1F");
  const contaPac = crypto.randomUUID(), contaPobre = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaPac, campId, charPac, "banco", "Conta Paciente", 120000, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaPobre, campId, charPobre, "banco", "Conta Pobre", 50, "BRL", "{}", agora, agora);
  exec(`insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, empresaId, charAte, j2.membershipId, "medico", null, null, agora, null, null, null, "ativo", agora, agora);
  const relogio = await R("GET", "/relogio", { cookie: mestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;
  const booking = (body, cookie) => R("POST", "/bookings", { cookie: cookie ?? j1.cookie, body });
  t("setup completo", !!hospId && !!clinicaId && !!pracId, `hosp=${hospId}`);

  sec("CV1-1. agendamento F1 + gates de conclusão");
  let r = await booking({ resourceType: "world_place", resourceId: hospId, customerType: "personagem", customerId: charPac, startMundoMs: mundo0 + 60000, endMundoMs: mundo0 + 3600000 });
  const bkHosp = r.json?.booking?.id;
  t("agendar hospital → ok", [200, 201].includes(r.status) && !!bkHosp, `${r.status}`);
  r = await booking({ resourceType: "world_place", resourceId: clinicaId, customerType: "personagem", customerId: charPac, startMundoMs: mundo0 + 7200000, endMundoMs: mundo0 + 10800000 });
  const bkClin = r.json?.booking?.id;
  t("agendar clínica → ok", !!bkClin, `${r.status}`);
  r = await booking({ resourceType: "world_place", resourceId: pracId, customerType: "personagem", customerId: charPac, startMundoMs: mundo0 + 14000000, endMundoMs: mundo0 + 18000000 });
  const bkPrac = r.json?.booking?.id;
  t("agendar praça → ok", !!bkPrac, `${r.status}`);
  r = await booking({ resourceType: "world_place", resourceId: clinicaId, customerType: "personagem", customerId: charPobre, startMundoMs: mundo0 + 20000000, endMundoMs: mundo0 + 24000000 }, j3.cookie);
  const bkPobre = r.json?.booking?.id;
  t("pobre agenda clínica", !!bkPobre, `${r.status}`);
  // gates
  r = await R("POST", "/saude/atendimentos/bk-fake/concluir", { cookie: mestre, body: { diagnostico: "x", tratamento: "y" } });
  t("reserva inexistente → 404", r.status === 404, `${r.status}`);
  r = await R("POST", `/saude/atendimentos/${bkPrac}/concluir`, { cookie: mestre, body: { diagnostico: "x", tratamento: "y" } });
  t("lugar não-saúde → 422 place_nao_saude", r.status === 422 && JSON.stringify(r.json).includes("place_nao_saude"), `${r.status}`);
  r = await R("POST", `/saude/atendimentos/${bkHosp}/concluir`, { cookie: j1.cookie, body: { diagnostico: "x", tratamento: "y" } });
  t("paciente conclui próprio (hospital s/ empresa) → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/saude/atendimentos/${bkHosp}/concluir`, { cookie: j3.cookie, body: { diagnostico: "x", tratamento: "y" } });
  t("intruso conclui → 403", r.status === 403, `${r.status}`);

  sec("CV1-2. conclusão — dados.saude, cobrança, replay, sigilo");
  const saldoPac0 = saldo(contaPac), saldoEmp0 = saldo(contaEmpId);
  r = await R("POST", `/saude/atendimentos/${bkClin}/concluir`, { cookie: j2.cookie, body: {
    diagnostico: "gripe", tratamento: "repouso+remedio", status: "concluido",
    custo_cents: 4500, requestId: "cv1-at-001",
  } });
  t("atendente conclui → 200/201", [200,201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const dClin = dadosBk(bkClin);
  const sClin = dClin?.saude;
  t("dados.saude gravado (diagnostico/status/custo)", sClin?.diagnostico === "gripe" && sClin?.status === "concluido" && sClin?.custo_cents === 4500, JSON.stringify(sClin).slice(0, 200));
  t("dadosRestritos=true", sql1("select dados_restritos dr from bookings where id=?", bkClin)?.dr === 1, `dr=${sql1("select dados_restritos dr from bookings where id=?", bkClin)?.dr}`);
  t("cobrança paciente→empresa (-4500/+4500)", saldo(contaPac) === saldoPac0 - 4500 && saldo(contaEmpId) === saldoEmp0 + 4500, `pac=${saldo(contaPac)} emp=${saldo(contaEmpId)}`);
  const pernas = sql("select kind, amount_cents from money_transactions where campaign_id=? and kind='atendimento'", campId);
  t("pernas kind='atendimento'", pernas.length === 2, JSON.stringify(pernas));
  // replay
  r = await R("POST", `/saude/atendimentos/${bkClin}/concluir`, { cookie: j2.cookie, body: {
    diagnostico: "outro", tratamento: "outro", custo_cents: 9999, requestId: "cv1-at-001",
  } });
  t("replay requestId → 200 sem duplicar", r.status === 200 && saldo(contaPac) === saldoPac0 - 4500, `${r.status}`);
  // já concluído com requestId diferente → 409
  r = await R("POST", `/saude/atendimentos/${bkClin}/concluir`, { cookie: mestre, body: {
    diagnostico: "segundo", tratamento: "x", requestId: "cv1-at-002",
  } });
  t("atendimento_ja_concluido → 409", r.status === 409, `${r.status}`);
  // hospital (sem empresa) → erário do território como destino
  const saldoEr0 = saldo(erarioId);
  r = await R("POST", `/saude/atendimentos/${bkHosp}/concluir`, { cookie: mestre, body: {
    diagnostico: "fratura", tratamento: "gesso", custo_cents: 8000, requestId: "cv1-at-hosp",
  } });
  t("mestre conclui hospital → 200/201", [200,201].includes(r.status), `${r.status}`);
  t("destino = erário do território", saldo(erarioId) === saldoEr0 + 8000, `erario=${saldo(erarioId)}`);
  // saldo insuficiente → fail-closed
  r = await R("POST", `/saude/atendimentos/${bkPobre}/concluir`, { cookie: mestre, body: {
    diagnostico: "x", tratamento: "y", custo_cents: 999999,
  } });
  t("saldo insuficiente → 422 fail-closed", r.status === 422, `${r.status}`);
  const dPobre = dadosBk(bkPobre);
  t("sem conclusão gravada no fracasso", !dPobre?.saude?.concluido_em_mundo_ms, JSON.stringify(dPobre?.saude ?? null).slice(0, 120));

  sec("CV1-3. prontuário + listagem + sigilo");
  // GET /atendimentos — escopo
  r = await R("GET", "/saude/atendimentos", { cookie: j1.cookie });
  const listaPac = JSON.stringify(r.json);
  t("paciente lista próprios atendimentos", r.status === 200 && listaPac.includes(bkClin), `${r.status}`);
  t("titular vê próprio prontuário na listagem", listaPac.includes("gripe"), "escopo titular OK");
  r = await R("GET", "/saude/atendimentos", { cookie: j3.cookie });
  const listaTer = JSON.stringify(r.json);
  t("terceiro não vê atendimento alheio", r.status === 200 && !listaTer.includes(bkClin) && !listaTer.includes("gripe"), `${r.status}`);
  r = await R("GET", "/saude/atendimentos", { cookie: mestre });
  t("mestre vê todos", r.status === 200 && JSON.stringify(r.json).includes(bkHosp), `${r.status}`);
  // GET /prontuario/:characterId — titularidade
  r = await R("GET", `/saude/prontuario/${charPac}`, { cookie: j1.cookie });
  t("titular lê próprio prontuário → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const prPac = JSON.stringify(r.json);
  t("prontuário contém diagnóstico", prPac.includes("gripe"), prPac.slice(0, 200));
  r = await R("GET", `/saude/prontuario/${charPac}`, { cookie: j3.cookie });
  t("terceiro lê prontuário alheio → 403", r.status === 403, `${r.status}`);
  r = await R("GET", `/saude/prontuario/${charPac}`, { cookie: mestre });
  t("mestre lê prontuário → 200", r.status === 200, `${r.status}`);
  // evento sanitizado
  const evs = sql("select acao, depois from civil_registry_events where campaign_id=? and acao like 'saude.%'", campId);
  t("evento saude.atendimento emitido", evs.length >= 1, `n=${evs.length}`);
  const evJson = JSON.stringify(evs);
  t("evento sanitizado (sem diagnóstico)", !evJson.includes("gripe") && !evJson.includes("fratura"), evJson.slice(0, 200));

  sec("CV1-4. ponte emergência→prontuário (adjudicação TG 7362279760)");
  // emergency_calls resolvida tipo='medica' → materialização lazy
  // idempotente em booking world_place dados.saude.origem='emergencia'.
  const callEmerg = crypto.randomUUID();
  exec(`insert into emergency_calls (id,campaign_id,place_id,character_id,tipo,status,custo_cents,descricao,aberto_mundo_ms,fim_mundo_ms,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    callEmerg, campId, hospId, charPobre, "medica", "resolvido", 5000, "crise hipertensiva", agora, agora + 60000, "{}", agora, agora);
  r = await R("GET", `/saude/prontuario/${charPobre}`, { cookie: j3.cookie });
  t("titular lê prontuário c/ atendimento emergência → 200", r.status === 200, `${r.status}`);
  const prEmerg = JSON.stringify(r.json);
  t("atendimento origem='emergencia' no prontuário", prEmerg.includes('"origem":"emergencia"') || prEmerg.includes('"origem": "emergencia"'), prEmerg.slice(0, 240));
  // ref_call_id vive em dados.saude (projeção detalhada só p/ mestre)
  const bkEmergRow = sql1("select dados from bookings where campaign_id=? and request_id=?", campId, `emergencia-prontuario:${callEmerg}`)?.dados;
  const bkEmergDados = bkEmergRow ? JSON.parse(bkEmergRow) : {};
  t("ref_call_id aponta p/ a chamada (dados.saude)", bkEmergDados?.saude?.ref_call_id === callEmerg, JSON.stringify(bkEmergDados?.saude ?? {}).slice(0, 200));
  r = await R("GET", `/saude/prontuario/${charPobre}`, { cookie: mestre });
  t("mestre vê ref_call_id na projeção detalhada", JSON.stringify(r.json).includes(callEmerg), `${r.status}`);
  // idempotência: segunda leitura não duplica o booking materializado
  const bkEmerg = sql1("select count(*) n from bookings where campaign_id=? and request_id=?", campId, `emergencia-prontuario:${callEmerg}`)?.n;
  t("exatamente 1 booking materializado", bkEmerg === 1, `n=${bkEmerg}`);
  await R("GET", `/saude/prontuario/${charPobre}`, { cookie: j3.cookie });
  const bkEmerg2 = sql1("select count(*) n from bookings where campaign_id=? and request_id=?", campId, `emergencia-prontuario:${callEmerg}`)?.n;
  t("releitura não duplica (idempotente)", bkEmerg2 === 1, `n=${bkEmerg2}`);

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
