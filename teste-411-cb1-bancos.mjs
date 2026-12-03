// Smoke C-B1 (#411, contrato TG 7361605249): empréstimos — banco
// app_banco, mutuário empresa XOR personagem, desembolso NaTx,
// parcelas mensais de mundo no relógio, inadimplência→vencido,
// quitação antecipada, perdão, privacidade (mestre-only), eventos
// civis SEMPRE restritos, idempotência.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cb1-bancos");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "gestor_banco", j2: "mutuario_pj", j3: "mutuario_pf" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: banco app_banco + mutuários + contas");
  const agora = Date.now();
  const bancoId = crypto.randomUUID(), empresaMutId = crypto.randomUUID(), empresaSemContaId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const ins = db.prepare("insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)");
    ins.run(bancoId, campId, "Banco Central L1", "servicos", "ativo", JSON.stringify({ app_banco: true }), agora, agora);
    ins.run(empresaMutId, campId, "Loja Mutuária", "comercio", "ativo", "{}", agora, agora);
    ins.run(empresaSemContaId, campId, "Empresa Zerada", "comercio", "ativo", "{}", agora, agora);
    db.close();
  }
  const contaBancoId = crypto.randomUUID(), contaEmpresaId = crypto.randomUUID(), contaEmpresaZeroId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaBancoId, campId, bancoId, "banco", "Banco Central", 1000000, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaEmpresaId, campId, empresaMutId, "banco", "Conta Loja", 50000, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaEmpresaZeroId, campId, empresaSemContaId, "banco", "Conta Zerada", 0, "BRL", "{}", agora, agora);
  const charA = cenario.novoPersonagem(j3.membershipId, "Mutuario PF");
  const contaCharId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaCharId, campId, charA, "banco", "Conta PF", 80000, "BRL", "{}", agora, agora);
  // gestor do banco = j1
  exec(`insert into company_managers (id,company_id,campaign_id,membership_id,role,created_at) values (?,?,?,?,?,?)`,
    crypto.randomUUID(), bancoId, campId, j1.membershipId, "gestor", agora);
  // conta pix (não-banco) para teste de tipo inválido
  const contaPixId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaPixId, campId, empresaMutId, "pix", "Pix Loja", 1000, "BRL", "{}", agora, agora);
  t("setup completo", !!charA && !!contaBancoId, `banco=${bancoId}`);

  const conceder = (body, cookie) => R("POST", "/emprestimos", { cookie: cookie ?? mestre, body });
  const loanId = (r) => r.json?.emprestimo?.id ?? r.json?.id;

  sec("A — concessão: auth, validações, desembolso, idempotência");
  t("jogador não-gestor → 403", (await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 1000, parcelas: 1 }, j2.cookie)).status === 403);
  t("sem mutuário (XOR) → 422", (await conceder({ conta_id: contaEmpresaId, principal_cents: 1000, parcelas: 1 })).status === 422);
  t("dois mutuários → 422", (await conceder({ company_id: empresaMutId, character_id: charA, conta_id: contaEmpresaId, principal_cents: 1000, parcelas: 1 })).status === 422);
  t("conta não-banco → 422", (await conceder({ company_id: empresaMutId, conta_id: contaPixId, principal_cents: 1000, parcelas: 1 })).status === 422);
  t("conta de outro mutuário → 422", (await conceder({ company_id: empresaMutId, conta_id: contaCharId, principal_cents: 1000, parcelas: 1 })).status === 422);
  t("empresa inexistente → 404", (await conceder({ company_id: "emp-fake", conta_id: contaEmpresaId, principal_cents: 1000, parcelas: 1 })).status === 404);
  t("principal acima do banco → 422", (await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 99999999, parcelas: 1 })).status === 422);

  let r = await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 12000, juros_bp_ao_periodo: 1000, parcelas: 2, requestId: "b1-emp-1" });
  t("mestre concede → 201 ativo", [200, 201].includes(r.status) && r.json?.emprestimo?.status === "ativo", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const loan1 = loanId(r);
  // desembolso: banco -12000, loja +12000
  t("banco debitado 12000", sql1("select balance_cents from financial_accounts where id=?", contaBancoId).balance_cents === 988000);
  t("mutuário creditado 12000", sql1("select balance_cents from financial_accounts where id=?", contaEmpresaId).balance_cents === 62000);
  const txsCon = sql("select kind, amount_cents from money_transactions where campaign_id=? and kind='emprestimo_concessao'", campId);
  t("2 pernas concessao", txsCon.length === 2 && txsCon.some((x) => x.amount_cents === -12000) && txsCon.some((x) => x.amount_cents === 12000));
  const rRep = await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 12000, juros_bp_ao_periodo: 1000, parcelas: 2, requestId: "b1-emp-1" });
  t("replay requestId → replay:true", rRep.status === 200 && rRep.json?.replay === true && loanId(rRep) === loan1);
  t("requestId divergente → 409", (await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 5000, parcelas: 1, requestId: "b1-emp-1" })).status === 409);
  const evsCon = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, loan1).map((e) => e.acao);
  t("evento emprestimo.concedido", evsCon.includes("emprestimo.concedido"));

  // gestor do banco também concede (personagem)
  r = await conceder({ character_id: charA, conta_id: contaCharId, principal_cents: 3000, parcelas: 1 }, j1.cookie);
  t("gestor do banco concede p/ PF → 201", [200, 201].includes(r.status), `${r.status}`);
  const loanPf = loanId(r);

  sec("B — amortização mensal no relógio (quitado)");
  // loan1: 12000 em 2x @10%/mês → p0=7200 (6000+1200), p1=6600 (6000+600)
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 30 }, comandoId: "b1-av-1" } });
  let loan = sql1("select status, pago_cents, dados from bank_loans where id=?", loan1);
  t("após 31d → parcela 0 paga (7200)", loan.status === "ativo" && loan.pago_cents === 7200, JSON.stringify(loan));
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 30 }, comandoId: "b1-av-2" } });
  loan = sql1("select status, pago_cents, dados from bank_loans where id=?", loan1);
  // saldo era 62000 → após p0 54800; p1=6600 → 48200 ≥ ok → quitado
  t("após 62d → quitado (pago 13800)", loan.status === "quitado" && loan.pago_cents === 13800, JSON.stringify(loan));
  const evsQ = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, loan1).map((e) => e.acao);
  t("eventos parcela+quitado", evsQ.includes("emprestimo.parcela") && evsQ.includes("emprestimo.quitado"), evsQ.join(","));

  sec("C — inadimplência → vencido");
  // loanPf: 3000 em 1x @0% → parcela 3000 vence em 30d; saldo PF=83000 → paga ok? 83000>=3000 → quitado também.
  // Para inadimplência uso empresa zerada: concede e esvazia.
  // empresaSemConta TEM conta com 0 — emprestimo de 100 → banco credita 100.
  r = await conceder({ company_id: empresaSemContaId, conta_id: contaEmpresaZeroId, principal_cents: 100, parcelas: 1 });
  const loanZero = loanId(r);
  // retirar o dinheiro: transfere via SQL direto (simula gasto)
  exec(`update financial_accounts set balance_cents=0 where id=?`, contaEmpresaZeroId);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 30 }, comandoId: "b1-av-3" } });
  const stZero = sql1("select status from bank_loans where id=?", loanZero).status;
  t("saldo zerado → vencido", stZero === "vencido", stZero);
  const evsV = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, loanZero).map((e) => e.acao);
  t("evento emprestimo.vencido", evsV.includes("emprestimo.vencido"), evsV.join(","));
  // visibilidade restrita (privado)
  const vis = sql1(`select t.visibilidade from campaign_timeline t join civil_registry_events e on e.id=t.fonte_id where e.campaign_id=? and e.entidade_id=? and e.acao='emprestimo.vencido' limit 1`, campId, loanZero);
  t("emprestimo.* SEMPRE restrita", !vis || vis.visibilidade === "restrita", JSON.stringify(vis));
  // não re-tenta: avança mais 30d → continua vencido (não ativo)
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 30 }, comandoId: "b1-av-4" } });
  t("vencido não reprocessa", sql1("select status from bank_loans where id=?", loanZero).status === "vencido");

  sec("D — quitação antecipada e perdão");
  // loanPf deve ter quitado sozinho (1x de 3000 em 30d — já avançamos 93d)
  const stPf = sql1("select status from bank_loans where id=?", loanPf).status;
  t("loan PF quitou no relógio", stPf === "quitado", stPf);
  // novo empréstimo: quitar restante (principal+juros) excede o
  // saldo do mutuário → 422; depois enche e quita.
  r = await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 500000, juros_bp_ao_periodo: 1000, parcelas: 4 });
  const loanQ = loanId(r);
  t("saldo insuficiente p/ quitar todas → 422", (await R("POST", `/emprestimos/${loanQ}/quitar`, { cookie: mestre, body: {} })).status === 422);
  exec(`update financial_accounts set balance_cents=balance_cents+300000 where id=?`, contaEmpresaId);
  r = await R("POST", `/emprestimos/${loanQ}/quitar`, { cookie: mestre, body: {} });
  t("quitar → quitado", r.status === 200 && r.json?.emprestimo?.status === "quitado" && r.json?.quitadoCents > 500000, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("re-quitar → 409", (await R("POST", `/emprestimos/${loanQ}/quitar`, { cookie: mestre, body: {} })).status === 409);
  r = await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 2000, parcelas: 2 });
  const loanP = loanId(r);
  r = await R("POST", `/emprestimos/${loanP}/perdoar`, { cookie: mestre, body: { motivo: "Calamidade" } });
  t("perdoar → perdoado", r.status === 200 && r.json?.emprestimo?.status === "perdoado", `${r.status}`);
  t("perdoar quitado → 409", (await R("POST", `/emprestimos/${loanQ}/perdoar`, { cookie: mestre, body: {} })).status === 409);
  t("jogador não perdoa → 403", (await R("POST", `/emprestimos/${loanP}/perdoar`, { cookie: j2.cookie, body: {} })).status === 403);

  sec("E — privacidade e listagem");
  t("GET lista jogador → 403", (await R("GET", "/emprestimos", { cookie: j2.cookie })).status === 403);
  const lista = await R("GET", "/emprestimos", { cookie: mestre });
  t("GET lista mestre → todos", lista.status === 200 && lista.json?.emprestimos?.length >= 5, `n=${lista.json?.emprestimos?.length}`);
  t("GET detalhe inexistente → 404", (await R("GET", "/emprestimos/emp-fake", { cookie: mestre })).status === 404);
  const evsAll = sql("select distinct acao from civil_registry_events where campaign_id=? and entidade='bank_loan'", campId).map((e) => e.acao).sort();
  t("5 verbos emprestimo.* emitidos", ["emprestimo.concedido", "emprestimo.parcela", "emprestimo.quitado", "emprestimo.vencido", "emprestimo.perdoado"].every((a) => evsAll.includes(a)), evsAll.join(","));

  sec("F — fixes adjudicados: self_emprestimo + override banco_company_id");
  // personagem do próprio gestor j1 + conta banco
  const charJ1 = cenario.novoPersonagem(j1.membershipId, "Gestor PF");
  const contaJ1Id = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaJ1Id, campId, charJ1, "banco", "Conta Gestor", 0, "BRL", "{}", agora, agora);
  // TG P1: gestor do banco concede a si mesmo → 409 self_emprestimo
  r = await conceder({ character_id: charJ1, conta_id: contaJ1Id, principal_cents: 500000, juros_bp_ao_periodo: 0, parcelas: 50 }, j1.cookie);
  t("self_emprestimo personagem → 409", r.status === 409 && JSON.stringify(r.json).includes("self_emprestimo"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // gestor também controla a empresa mutuária → 409
  exec(`insert into company_managers (id,company_id,campaign_id,membership_id,role,created_at) values (?,?,?,?,?,?)`,
    crypto.randomUUID(), empresaMutId, campId, j1.membershipId, "socio", agora);
  r = await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 1000, parcelas: 1 }, j1.cookie);
  t("self_emprestimo empresa → 409", r.status === 409 && JSON.stringify(r.json).includes("self_emprestimo"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // mestre isento do self-check (concede à empresa que j1 gerencia)
  r = await conceder({ company_id: empresaMutId, conta_id: contaEmpresaId, principal_cents: 1000, parcelas: 1, banco_company_id: bancoId });
  t("mestre self-check isento + override ok → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // INTER P2: jogador não-mestre não pode usar banco_company_id
  r = await conceder({ character_id: charA, conta_id: contaCharId, principal_cents: 1000, parcelas: 1, banco_company_id: bancoId }, j1.cookie);
  t("jogador c/ banco_company_id → 403 override_mestre", r.status === 403 && JSON.stringify(r.json).includes("override_mestre"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // P3: juros_bp acima do teto → 400
  r = await conceder({ character_id: charA, conta_id: contaCharId, principal_cents: 1000, parcelas: 1, juros_bp_ao_periodo: 10001 });
  t("juros_bp 10001 → 400", r.status === 400, `${r.status}`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
