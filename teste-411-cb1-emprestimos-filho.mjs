// TDD FILHO — C-B1 EMPRÉSTIMOS banco↔mutuário (#411, contrato TG 7361605249)
// Realinhada à superfície real da PR #484: POST/GET /emprestimos
// (+/:id, /:id/quitar, /:id/perdoar), snake_case, {emprestimo}.
//
// Pinado: banco = empresa companies.data.app_banco (ou override
// banco_company_id); mutuário XOR empresa|personagem; conta type='banco'
// do mutuário; desembolso NaTx (pernaFolha); amortização no hook do
// relógio — parcela i vence inicio+(i+1)*30d mundo, juros=bp×saldo
// devedor antes da amortização; falha de saldo → 'vencido' + evento
// (uma vez); quitar antecipa restante; perdoar → 'perdoado';
// requestId+payloadHash; GET mestre-only; acessoBanco = mestre ou
// gestor company_managers do banco.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cb1-emprestimos-filho");
const BANCO_DB = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const MES_MS = 30 * 24 * 3600 * 1000;

let proc;
try {
  await prepararBanco(BANCO_DB);
  proc = subirServidor(PORTA, { banco: BANCO_DB, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO_DB, { jogadores: { jogador1: "jog1", jogador2: "jog2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO_DB); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO_DB);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const saldo = (id) => q1("select balance_cents b from financial_accounts where id=?", id)?.b;

  sec("setup C-B1: banco app_banco, mutuários, contas type=banco");
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empBanco = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Banco F9b1" } })).json?.id;
  const empMut = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Mutuaria F9b1" } })).json?.id;
  const empSemBanco = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Banco Vazio F9b1" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({ app_banco: true }), empBanco);
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({ app_banco: true }), empSemBanco);
    db.close();
  }
  // contas type='banco'
  const contaBanco = (await E("POST", `/${empBanco}/contas`, { cookie: cookieMestre, body: { type: "banco", name: "Reserva Banco", balanceReais: 100000 } })).json?.id;
  const contaBancoVazio = (await E("POST", `/${empSemBanco}/contas`, { cookie: cookieMestre, body: { type: "banco", name: "Reserva Vazia", balanceReais: 0 } })).json?.id;
  const contaMutEmp = (await E("POST", `/${empMut}/contas`, { cookie: cookieMestre, body: { type: "banco", name: "Conta Mut Emp" } })).json?.id;
  // mutuário personagem (j1) + conta banco via SQL (personagem pode não ter type banco na API)
  const charMut = c.novoPersonagem(j1.membershipId, "Mutuário F9b1");
  const charSemSaldo = c.novoPersonagem(j2.membershipId, "Sem Saldo F9b1");
  let contaCharMut, contaCharSem;
  {
    const db = dbW(); const agora = Date.now();
    contaCharMut = crypto.randomUUID();
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(contaCharMut, campId, "banco", "Conta Mut Char", 0, charMut, agora, agora);
    contaCharSem = crypto.randomUUID();
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(contaCharSem, campId, "banco", "Conta Sem Saldo", 0, charSemSaldo, agora, agora);
    db.close();
  }
  // conta corrente do personagem p/ teste conta_invalida
  const contaCorrente = (await req(BASE, "POST", `/characters/${charMut}/financeiro/contas`, { cookie: j1.cookie, body: { type: "pix", name: "Carteira", balanceReais: 10 } })).json?.id;
  t("setup completo", !!empBanco && !!contaBanco && !!charMut && !!contaCharMut, `banco=${empBanco} cb=${contaBanco}`);

  const novoEmprestimo = (body, cookie = cookieMestre) => R("POST", "/emprestimos", { cookie, body });
  let r;

  sec("B1-1. concessão — desembolso NaTx + validações");
  // XOR mutuário
  r = await novoEmprestimo({ company_id: empMut, character_id: charMut, conta_id: contaCharMut, principal_cents: 1000, parcelas: 2 });
  t("mutuário XOR → 422", r.status === 422, `${r.status}`);
  r = await novoEmprestimo({ conta_id: contaCharMut, principal_cents: 1000, parcelas: 2 });
  t("sem mutuário → 422", r.status === 422, `${r.status}`);
  // conta inválida / não-do-mutuario
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCorrente, principal_cents: 1000, parcelas: 2 });
  t("conta type!=banco → 422 conta_invalida", r.status === 422, `${r.status} ${JSON.stringify(r.json)}`);
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaMutEmp, principal_cents: 1000, parcelas: 2 });
  t("conta de outro mutuário → 422", r.status === 422, `${r.status}`);
  // banco sem saldo (empSemBanco tem 2 bancos app_banco? bancoDaCampanha pega o 1º por created_at — override explícito)
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCharMut, principal_cents: 50000, parcelas: 2, banco_company_id: empSemBanco });
  t("banco saldo insuficiente → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // concessão feliz: 100000 cents, 4 parcelas, juros 1000bp (10%)
  const saldoBanco0 = saldo(contaBanco), saldoMut0 = saldo(contaCharMut);
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCharMut, principal_cents: 100000, juros_bp_ao_periodo: 1000, parcelas: 4, requestId: "cb1-emp-001" });
  t("concessão → 201 ativo", r.status === 201 && r.json?.emprestimo?.status === "ativo", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const emp1 = r.json?.emprestimo;
  t("desembolso banco→mutuário 100000", saldo(contaBanco) === saldoBanco0 - 100000 && saldo(contaCharMut) === saldoMut0 + 100000, `banco ${saldoBanco0}→${saldo(contaBanco)} mut ${saldoMut0}→${saldo(contaCharMut)}`);
  // replay + divergente
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCharMut, principal_cents: 100000, juros_bp_ao_periodo: 1000, parcelas: 4, requestId: "cb1-emp-001" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.emprestimo?.id === emp1?.id, `${r.status}`);
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCharMut, principal_cents: 999, parcelas: 4, requestId: "cb1-emp-001" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // gestores do banco p/ alcançar o gate self_emprestimo
  {
    const db = dbW();
    for (const [mem, emp] of [[j1.membershipId, empBanco], [j2.membershipId, empBanco]]) {
      db.prepare("insert into company_managers (id,campaign_id,company_id,membership_id,role,created_at) values (?,?,?,?,?,?)")
        .run(crypto.randomUUID(), campId, emp, mem, "gestor", Date.now());
    }
    db.close();
  }
  // TG P1 fix (7363253972): self_emprestimo — gestor não concede a
  // entidade que controla; banco_company_id override mestre-only.
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCharMut, principal_cents: 1000, parcelas: 1 }, j1.cookie);
  t("self_emprestimo (dono do char) → 409", r.status === 409 && JSON.stringify(r.json).includes("self_emprestimo"), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await novoEmprestimo({ character_id: charSemSaldo, conta_id: contaCharSem, principal_cents: 1000, parcelas: 1, banco_company_id: empSemBanco }, j1.cookie);
  t("banco_company_id por jogador → 403 override_mestre", r.status === 403, `${r.status}`);
  {
    const db = dbW();
    db.prepare("insert into company_managers (id,campaign_id,company_id,membership_id,role,created_at) values (?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empMut, j2.membershipId, "gestor", Date.now());
    db.close();
  }
  r = await novoEmprestimo({ company_id: empMut, conta_id: contaMutEmp, principal_cents: 1000, parcelas: 1 }, j2.cookie);
  t("self_emprestimo (gestor da empresa) → 409", r.status === 409 && JSON.stringify(r.json).includes("self_emprestimo"), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // mutuário empresa também funciona
  r = await novoEmprestimo({ company_id: empMut, conta_id: contaMutEmp, principal_cents: 50000, parcelas: 2, requestId: "cb1-emp-002" });
  t("mutuário empresa → 201", r.status === 201 && r.json?.emprestimo?.companyId === empMut, `${r.status}`);
  const empEmp = r.json?.emprestimo;
  // banco_inexistente: sem app_banco? campanha tem 2 app_banco — override p/ empresa sem flag
  const empNaoBanco = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Comum F9b1" } })).json?.id;
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCharMut, principal_cents: 1000, parcelas: 1, banco_company_id: empNaoBanco });
  t("banco_company_id sem app_banco → 422/404", [404, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 100)}`);
  // GET mestre-only
  r = await R("GET", "/emprestimos", { cookie: j1.cookie });
  t("GET lista jogador → 403", r.status === 403, `${r.status}`);
  r = await R("GET", "/emprestimos", { cookie: cookieMestre });
  t("GET lista mestre → 200", r.status === 200 && r.json?.emprestimos?.length >= 2, `${r.status} n=${r.json?.emprestimos?.length}`);

  sec("B1-2. amortização no relógio — parcelas + juros");
  // emp1: principal 100000, 4x, juros 10%/período. Parcela i: amort=25000,
  // juros = floor(saldoAntes*1000/10000). i=0: saldoAntes=100000 → juros 10000 → charge 35000.
  const avancar = (dias, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias }, comandoId: cmd } });
  await avancar(30, "cb1-av-30a");
  await avancar(1, "cb1-av-1b"); // cruza 30d → parcela 0 vence
  let st = q1("select status, pago_cents, dados from bank_loans where id=?", emp1.id) ?? {};
  const dados1 = JSON.parse(st.dados ?? "{}");
  t("parcela 1 paga (pagas=1, ativo)", st.status === "ativo" && dados1.parcelas_pagas === 1 && st.pago_cents === 35000, `st=${st.status} pagas=${dados1.parcelas_pagas} pago=${st.pago_cents}`);
  // mutuário debitado 35000, banco creditado
  t("débito mutuário 35000 / crédito banco (+parcela empEmp 25000)", saldo(contaCharMut) === saldoMut0 + 100000 - 35000 && saldo(contaBanco) === saldoBanco0 - 100000 - 50000 + 35000 + 25000, `mut=${saldo(contaCharMut)} banco=${saldo(contaBanco)}`);
  // avança +30d → parcela 1 (i=1): saldoAntes=75000 → juros 7500 → charge 32500
  await avancar(30, "cb1-av-30c");
  await avancar(1, "cb1-av-1d");
  st = q1("select status, pago_cents, dados from bank_loans where id=?", emp1.id) ?? {};
  const dados2 = JSON.parse(st.dados ?? "{}");
  t("parcela 2 paga (pagas=2, pago=67500)", st.status === "ativo" && dados2.parcelas_pagas === 2 && st.pago_cents === 67500, `pagas=${dados2.parcelas_pagas} pago=${st.pago_cents}`);
  // empEmp (2x sem juros) também venceu as 2 parcelas no mesmo horizonte → quitado automático
  const stEmp = q1("select status, dados from bank_loans where id=?", empEmp.id) ?? {};
  const dadosEmp = JSON.parse(stEmp.dados ?? "{}");
  t("empEmp quitado por amortização completa", stEmp.status === "quitado" && dadosEmp.parcelas_pagas === 2, `st=${stEmp.status} pagas=${dadosEmp.parcelas_pagas}`);

  sec("B1-3. quitar antecipado + perdoar + vencido");
  // quitar: empréstimo novo p/ empresa (empEmp já quitou sozinho)
  const saldoMutEmpQ0 = saldo(contaMutEmp);
  r = await novoEmprestimo({ company_id: empMut, conta_id: contaMutEmp, principal_cents: 30000, parcelas: 3, requestId: "cb1-emp-q1" });
  const empQ = r.json?.emprestimo;
  t("empréstimo p/ quitar → 201", r.status === 201 && empQ?.status === "ativo", `${r.status}`);
  r = await R("POST", `/emprestimos/${empQ.id}/quitar`, { cookie: cookieMestre, body: {} });
  t("quitar → 200 quitado + quitadoCents=30000", r.status === 200 && r.json?.emprestimo?.status === "quitado" && r.json?.quitadoCents === 30000, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  t("quitação cobrou restante (mut emp volta ao saldo pré-empréstimo)", saldo(contaMutEmp) === saldoMutEmpQ0, `${saldoMutEmpQ0}→${saldo(contaMutEmp)}`);
  r = await R("POST", `/emprestimos/${empQ.id}/quitar`, { cookie: cookieMestre, body: {} });
  t("quitar de novo → 409", r.status === 409, `${r.status}`);
  // perdoar: novo empréstimo p/ charSemSaldo (saldo 0 — mas desembolso credita!)
  r = await novoEmprestimo({ character_id: charSemSaldo, conta_id: contaCharSem, principal_cents: 20000, parcelas: 2, requestId: "cb1-emp-003" });
  const emp3 = r.json?.emprestimo;
  t("empréstimo p/ charSemSaldo → 201", r.status === 201, `${r.status}`);
  r = await R("POST", `/emprestimos/${emp3.id}/perdoar`, { cookie: cookieMestre, body: { motivo: "calamidade" } });
  t("perdoar → 200 perdoado", r.status === 200 && q1("select status from bank_loans where id=?", emp3.id)?.status === "perdoado", `${r.status}`);
  // vencido: empréstimo p/ conta zerada — zera saldo do mutuário e avança
  r = await novoEmprestimo({ character_id: charMut, conta_id: contaCharMut, principal_cents: 10000, parcelas: 1, requestId: "cb1-emp-004" });
  const emp4 = r.json?.emprestimo;
  t("empréstimo 1x p/ vencimento → 201", r.status === 201, `${r.status}`);
  {
    const db = dbW();
    db.prepare("update financial_accounts set balance_cents=0 where id=?").run(contaCharMut);
    db.close();
  }
  await avancar(30, "cb1-av-30e");
  await avancar(5, "cb1-av-5f"); // cruza 30d do emp4
  const st4 = q1("select status, dados from bank_loans where id=?", emp4.id) ?? {};
  t("saldo insuficiente na parcela → vencido", st4.status === "vencido", `st=${st4.status}`);
  // avança mais — não deve reprocessar (vencido é terminal)
  await avancar(30, "cb1-av-30g");
  const st4b = q1("select status from bank_loans where id=?", emp4.id)?.status;
  t("vencido é terminal", st4b === "vencido", `st=${st4b}`);
  // eventos
  if (temTabela("civil_registry_events")) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao like 'emprestimo.%'", campId)?.c ?? 0;
    t("eventos emprestimo.* emitidos", ev >= 3, `n=${ev}`);
  }

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
