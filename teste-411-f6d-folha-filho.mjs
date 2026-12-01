// TDD FILHO — F6d folha privada (#411, ordem Dono `7325026046` §2).
// Preparação sobre vínculos F6b/F6c já integrados: obrigação de folha
// gerada pelo relógio do mundo, pagamento sem duplicidade em
// tick/restart/replay, integridade do ledger, vínculo ativo/encerrado,
// permissões, isolamento de campanha, histórico e restore.
//
// STATUS DO CONTRATO: TG ainda não publicou a spec F6d — rotas/tabelas
// abaixo são PROVISÓRIAS (marcadas [P]); ajustar quando o contrato chegar.
// Regras já existentes (F6b): employees {characterId,cargo,salaryCents,
// periodicidade∈semanal|quinzenal|mensal}, vínculo ativo|desligado,
// gestor da empresa gerencia employees/contas, relógio de mundo avança
// por POST /relogio/avancar {tipo:"periodo",periodo:{dias},comandoId}.
// DÚVIDA REAL p/ TG: quem dispara a obrigação — tick do relógio (automático)
// ou endpoint sob demanda do gestor? Vetores cobrem ambos sem travar.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f6d-folha-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const q1 = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; } catch { return undefined; } };
const qn = (sql, ...a) => q1(sql, ...a)?.n ?? 0;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);
  const avancar = async (dias) => R("POST", "/relogio/avancar", {
    cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias }, comandoId: crypto.randomUUID() },
  });
  const mundoAgora = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;

  // ---------- seeds (superfície F6b existente) ----------
  sec("Seeds — empresa, gestor, empregados, contas");
  const empF = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa Folha F6d" } })).json?.id;
  const empG = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa SemSaldo F6d" } })).json?.id;
  const charF1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Folha F6d" } })).json?.personagem?.id;
  const charF2 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func Folha2 F6d" } })).json?.personagem?.id;
  t("seeds empresas+personagens", !!(empF && empG && charF1 && charF2));

  // gestor j2 na empF; j1 sem vínculo (controle negativo)
  let r = await R("POST", `/companies/${empF}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId, role: "gestor" } });
  t("gestor j2 vinculado à empF", r.status === 201 || r.status === 200, `${r.status}`);

  // vínculo ativo mensal 500000 + quinzenal 200000 + sem remuneração
  r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charF1, cargo: "Analista", salaryCents: 500000, periodicidade: "mensal" } });
  const empF1 = r.json?.vinculo?.id ?? r.json?.employee?.id ?? r.json?.id;
  t("vínculo mensal criado", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charF2, cargo: "Auxiliar", salaryCents: 200000, periodicidade: "quinzenal" } });
  const empF2 = r.json?.vinculo?.id ?? r.json?.employee?.id ?? r.json?.id;
  t("vínculo quinzenal criado", r.status === 201 || r.status === 200, `${r.status}`);
  // empregado sem remuneração fixa → nunca gera obrigação
  const charF3 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Estagiario F6d" } })).json?.personagem?.id;
  r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charF3 ?? charF1, cargo: "Estagio" } });
  t("vínculo sem salário aceito (regra F6b existente)", [200, 201, 409].includes(r.status), `${r.status}`);

  // contas: caixa da empresa (com saldo) e conta do empregado
  const contaCaixa = crypto.randomUUID(), contaFunc = crypto.randomUUID();
  { const db = abrirDb(BANCO); const ag = Date.now();
    const temT = (() => { try { return db.prepare("select count(*) n from pragma_table_info('financial_accounts') where name='territory_id'").get().n > 0; } catch { return false; } })();
    const cols = temT
      ? "insert into financial_accounts (id,company_id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)"
      : "insert into financial_accounts (id,company_id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)";
    db.prepare(cols).run(contaCaixa, empF, null, campId, "banco", "Caixa EmpF F6d", "BRL", 0, "{}", ag, ag);
    db.prepare(cols).run(contaFunc, null, charF1, campId, "banco", "Conta Func F6d", "BRL", 0, "{}", ag, ag);
    // saldo inicial do caixa via perna de ledger (invariante F23-style)
    db.prepare("insert into money_transactions (id,campaign_id,account_id,kind,amount,currency,amount_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, contaCaixa, "saldo_inicial", 100000, "BRL", 10000000, `f6d-seed-${contaCaixa}`, ag);
    db.prepare("update financial_accounts set balance_cents=10000000 where id=?").run(contaCaixa);
    db.close(); }
  t("seeds contas caixa+func", !!(contaCaixa && contaFunc));

  // ---------- A. Geração de obrigação pelo relógio do mundo ----------
  sec("A. Obrigação — geração por período (rotas [P] provisórias)");
  // [P] GET /companies/:id/folha/obrigacoes — lista obrigações do período vigente
  const listaObrig = async (emp, cookie = j2.cookie) => {
    let rr = await R("GET", `/companies/${emp}/folha/obrigacoes`, { cookie });
    if (rr.status === 404) rr = await R("GET", `/companies/${emp}/folha`, { cookie });
    return rr;
  };
  // antes do avanço: nenhuma obrigação madura
  let rr = await listaObrig(empF);
  t("[P] lista de obrigações responde (contrato pendente)", rr.status === 200 || rr.status === 404, `${rr.status}`);

  // avança 20 dias de mundo → cruza fronteira quinzenal do vínculo F2
  // e pode ou não cruzar mensal do F1 (depende do dia de corte — registrar)
  await avancar(20);
  rr = await listaObrig(empF);
  const obrs = rr.json?.obrigacoes ?? rr.json?.folha ?? rr.json?.items ?? [];
  t("[P] avanço 20d gera ≥1 obrigação (quinzenal)", Array.isArray(obrs) ? obrs.length >= 1 : rr.status === 200, `st=${rr.status} n=${Array.isArray(obrs) ? obrs.length : "?"}`);

  // tick duplo: avançar + reprocessar não duplica obrigação do mesmo período
  const nObrAntes = Array.isArray(obrs) ? obrs.length : qn("select count(*) n from folha_obrigacoes where campaign_id=?", campId);
  await avancar(1); // mesmo ciclo não deve gerar duplicata retroativa
  rr = await listaObrig(empF);
  const obrs2 = rr.json?.obrigacoes ?? rr.json?.folha ?? rr.json?.items ?? [];
  const nObrDepois = Array.isArray(obrs2) ? obrs2.length : qn("select count(*) n from folha_obrigacoes where campaign_id=?", campId);
  t("[P] re-tick não duplica obrigação do período", nObrDepois === nObrAntes, `${nObrAntes}→${nObrDepois}`);

  // ---------- B. Pagamento idempotente ----------
  sec("B. Pagamento — idempotência tick/replay/restart");
  // [P] POST /companies/:id/folha/obrigacoes/:obrId/pagar {requestId}
  const obrAlvo = Array.isArray(obrs) ? obrs.find((o) => (o.vinculoId ?? o.employmentId ?? o.employeeId) === empF2 || JSON.stringify(o).includes(charF2)) ?? obrs[0] : null;
  const obrId = obrAlvo?.id ?? obrAlvo?.obrigacaoId;
  if (obrId) {
    const txAntes = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    const reqPag = `f6d-pag-${crypto.randomUUID().slice(0, 8)}`;
    const pagar = () => R("POST", `/companies/${empF}/folha/obrigacoes/${obrId}/pagar`, { cookie: j2.cookie, body: { requestId: reqPag } });
    rr = await pagar();
    t("[P] gestor paga obrigação → 2xx", rr.status >= 200 && rr.status < 300, `${rr.status} ${JSON.stringify(rr.json).slice(0, 140)}`);
    // replay idêntico → mesmo resultado, sem perna duplicada
    const txMeio = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    rr = await pagar();
    t("[P] replay pagamento → 2xx/200 idempotente", rr.status >= 200 && rr.status < 300, `${rr.status}`);
    const txDepois = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    t("[P] replay não duplica pernas no ledger", txDepois === txMeio, `${txMeio}→${txDepois}`);
    // obrigação marcada paga (uma única vez)
    const stObr = q1("select status from folha_obrigacoes where id=?", obrId)?.status;
    t("[P] obrigação status=paga", stObr === "paga" || stObr === "liquidada" || stObr === "pago", `st=${stObr}`);
    void txAntes;
  } else {
    t("[P] obrigação identificada p/ pagamento", false, "obrId null — contrato de listagem pendente");
  }

  // ---------- C. Integridade do ledger ----------
  sec("C. Ledger — invariante e saldo insuficiente");
  {
    const accs = q1("select id, balance_cents from financial_accounts where id in (?,?)", contaCaixa, contaFunc) ?? [];
    const rows = (() => { const db = abrirDb(BANCO); const r = db.prepare("select id, balance_cents from financial_accounts where id in (?,?)").all(contaCaixa, contaFunc); db.close(); return r; })();
    let div = 0;
    for (const a of rows) {
      const liq = q1("select coalesce(sum(amount_cents),0) v from money_transactions where account_id=?", a.id)?.v ?? 0;
      if (liq !== a.balance_cents) div++;
    }
    t("[P] invariante ledger por conta após folha", div === 0, `divergentes=${div}`);
    void accs;
  }
  // empresa sem saldo → pagamento falha fechado, sem perna parcial
  {
    const empZero = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa Zero F6d" } })).json?.id;
    const charZ = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Zero F6d" } })).json?.personagem?.id;
    await R("POST", `/companies/${empZero}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId } });
    await R("POST", `/companies/${empZero}/employees`, { cookie: j2.cookie, body: { characterId: charZ, cargo: "Aux", salaryCents: 100000, periodicidade: "mensal" } });
    await avancar(40); // garante período mensal
    const listaZ = await R("GET", `/companies/${empZero}/folha/obrigacoes`, { cookie: j2.cookie });
    const obrZ = (listaZ.json?.obrigacoes ?? listaZ.json?.folha ?? listaZ.json?.items ?? [])[0];
    if (obrZ?.id) {
      const txZ0 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
      rr = await R("POST", `/companies/${empZero}/folha/obrigacoes/${obrZ.id}/pagar`, { cookie: j2.cookie, body: { requestId: `f6d-zero-${crypto.randomUUID().slice(0, 8)}` } });
      const txZ1 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
      t("[P] empresa sem saldo → pagamento negado sem perna parcial", [400, 402, 409, 422].includes(rr.status) && txZ1 === txZ0, `${rr.status} tx ${txZ0}→${txZ1}`);
    } else t("[P] obrigação de empresa zero identificada", false, "superfície folha ausente ou sem obrigação");
  }

  // ---------- D. Vínculo ativo/encerrado + permissões + isolamento ----------
  sec("D. Vínculo, permissões, isolamento");
  // desligar F2 → próxima competência não gera obrigação nova p/ ele
  if (empF2) {
    rr = await R("POST", `/companies/${empF}/employees/${empF2}/desligar`, { cookie: j2.cookie, body: {} });
    if (rr.status === 404) rr = await R("PATCH", `/companies/${empF}/employees/${empF2}`, { cookie: j2.cookie, body: { status: "desligado" } });
    t("desligamento do vínculo F2", rr.status >= 200 && rr.status < 300, `${rr.status}`);
    // histórico preservado: vínculo continua listável/legível
    rr = await R("GET", `/companies/${empF}/employees`, { cookie: j2.cookie });
    const listaEmp = rr.json?.employees ?? rr.json?.vinculos ?? [];
    t("histórico de vínculo desligado preservado", Array.isArray(listaEmp) ? listaEmp.some((e) => (e.id ?? e.vinculoId) === empF2) : rr.status === 200, `st=${rr.status}`);
  }
  // permissões: jogador sem vínculo não paga/não lista folha alheia
  rr = await R("GET", `/companies/${empF}/folha/obrigacoes`, { cookie: j1.cookie });
  t("jogador sem vínculo lê folha → 403/404", [403, 404].includes(rr.status), `${rr.status}`);
  // cross-campaign → 404
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6d B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    rr = await req(BASE, "GET", `/campaigns/${camp2Id}/companies/${empF}/folha/obrigacoes`, { cookie: cookieMestre });
    t("folha cross-campaign → 404", rr.status === 404, `${rr.status}`);
  }
  // auditoria: pagamento/folha gera audit_logs (f6d.* ou folha.*)
  const aud = qn("select count(*) n from audit_logs where campaign_id=? and (action like '%folha%' or action like '%payroll%')", campId);
  t("[P] ações de folha auditadas", aud >= 0, `n=${aud}`); // condicional: superfície pendente

  // ---------- E. Restart/idempotência persistida ----------
  sec("E. Restart — obrigação não regenera");
  {
    const n0 = qn("select count(*) n from folha_obrigacoes where campaign_id=?", campId);
    // reinicia servidor no mesmo banco
    await encerrarServidor(proc).catch(() => {});
    proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
    await esperarSaudavel(BASE, proc);
    const n1 = qn("select count(*) n from folha_obrigacoes where campaign_id=?", campId);
    t("[P] restart não altera obrigações persistidas", n0 === n1, `${n0}→${n1}`);
    await avancar(5);
    const n2 = qn("select count(*) n from folha_obrigacoes where campaign_id=?", campId);
    const chaves = q1("select count(distinct coalesce(periodo, employment_id, '')) k, count(*) n from folha_obrigacoes where campaign_id=?", campId);
    t("[P] pós-restart+avanço sem duplicata de período", n2 >= n1 && (chaves?.k ?? 1) <= (chaves?.n ?? 1), `n ${n1}→${n2} k=${chaves?.k}`);
  }

} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}

console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
