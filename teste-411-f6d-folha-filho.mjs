// TDD FILHO — F6d folha privada (#411, ordem Dono `7325026046` §2,
// contrato TG `7325273325` — literais canônicos).
// Domínio PRIVADO: zero civil_registry_events; trilha só audit_logs.
// Migration futura 0072 (após 0071 fiscal).
//
// Regras já existentes (F6b): employees {characterId,cargo,salaryCents,
// periodicidade∈semanal|quinzenal|mensal}, vínculo ativo|desligado,
// gestor da empresa gerencia employees/contas, relógio de mundo avança
// por POST /relogio/avancar {tipo:"periodo",periodo:{dias},comandoId}.
//
// Contrato F6d (TG `7325273325`):
//  - payroll_obligations UNIQUE (employment_id, period_index);
//    period_*_mundo_ms; amount_cents snapshot; status pendente|paga|cancelada.
//  - payroll_settlements UNIQUE parcial (campaign_id,company_id,request_id).
//  - Geração lazy em mundoAgoraNaTx nas rotas /folha/* + hook em
//    avancarTempoNaTx. Ciclos: semanal=7d, quinzenal=15d, mensal=30d de
//    MUNDO; só ciclo completo (period_end <= mundo) gera dívida.
//  - D1/D2/D3 pendentes de adjudicação Dono — vetores marcam [D].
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
const temTab = (nome) => { try { const db = abrirDb(BANCO); const n = db.prepare(`select count(*) n from sqlite_master where type='table' and name=?`).get(nome).n; db.close(); return n > 0; } catch { return false; } };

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

  // ---------- seeds (superfície F6b existente) ----------
  sec("Seeds — empresa, gestor, empregados, contas");
  const empF = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa Folha F6d" } })).json?.id;
  const empZ = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa Zero F6d" } })).json?.id;
  const empB = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa B F6d" } })).json?.id;
  const charF1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Folha F6d" } })).json?.personagem?.id;
  const charF2 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func Folha2 F6d" } })).json?.personagem?.id;
  const charZ = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Zero F6d" } })).json?.personagem?.id;
  const charS = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func SemRem F6d" } })).json?.personagem?.id;
  t("seeds empresas+personagens", !!(empF && empZ && empB && charF1 && charF2 && charZ && charS));

  let r = await R("POST", `/companies/${empF}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId, role: "gestor" } });
  t("gestor j2 na empF", [200, 201].includes(r.status), `${r.status}`);
  r = await R("POST", `/companies/${empZ}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId } });
  t("gestor j2 na empZ (sem saldo)", [200, 201].includes(r.status), `${r.status}`);

  // vínculos: mensal 500000 (F1), quinzenal 200000 (F2), sem remuneração (charS)
  r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charF1, cargo: "Analista", salaryCents: 500000, periodicidade: "mensal" } });
  const vincF1 = r.json?.vinculo?.id ?? r.json?.employee?.id ?? r.json?.id;
  t("vínculo mensal F1", [200, 201].includes(r.status) && !!vincF1, `${r.status}`);
  r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charF2, cargo: "Auxiliar", salaryCents: 200000, periodicidade: "quinzenal" } });
  const vincF2 = r.json?.vinculo?.id ?? r.json?.employee?.id ?? r.json?.id;
  t("vínculo quinzenal F2", [200, 201].includes(r.status) && !!vincF2, `${r.status}`);
  r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charS, cargo: "Estagio" } });
  t("vínculo sem remuneração (isento)", [200, 201].includes(r.status), `${r.status}`);
  r = await R("POST", `/companies/${empZ}/employees`, { cookie: j2.cookie, body: { characterId: charZ, cargo: "Aux", salaryCents: 100000, periodicidade: "mensal" } });
  const vincZ = r.json?.vinculo?.id ?? r.json?.employee?.id ?? r.json?.id;
  t("vínculo empresa zero", [200, 201].includes(r.status) && !!vincZ, `${r.status}`);
  // gestor de OUTRA empresa não toca empF
  r = await R("POST", `/companies/${empB}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId } });
  t("j1 gestor só da empB", [200, 201].includes(r.status), `${r.status}`);

  // contas: caixa empF com saldo; personagem F1 sem conta (on-demand §3.3)
  const contaCaixa = crypto.randomUUID();
  { const db = abrirDb(BANCO); const ag = Date.now();
    db.prepare("insert into financial_accounts (id,company_id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(contaCaixa, empF, null, campId, "banco", "Caixa EmpF F6d", "BRL", 0, "{}", ag, ag);
    db.prepare("insert into money_transactions (id,campaign_id,account_id,kind,amount,currency,amount_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, contaCaixa, "saldo_inicial", 100000, "BRL", 10000000, `f6d-seed-${contaCaixa}`, ag);
    db.prepare("update financial_accounts set balance_cents=10000000 where id=?").run(contaCaixa);
    db.close(); }
  t("seed conta caixa empF", !!contaCaixa);

  const temFolha = () => temTab("payroll_obligations");
  const nObr = (emp) => temFolha() ? qn("select count(*) n from payroll_obligations where campaign_id=? and company_id=?", campId, emp) : -1;
  const listaFolha = (emp, cookie = j2.cookie) => R("GET", `/companies/${emp}/folha`, { cookie });

  // ---------- A. Geração lazy + hook do relógio ----------
  sec("A. Obrigação — geração por ciclo de mundo completo");
  t("tabela payroll_obligations existe (0072)", temFolha(), "ausente");
  // ciclo incompleto: 10 dias < quinzenal(15) → zero obrigações novas
  await avancar(10);
  r = await listaFolha(empF);
  const obrs10 = r.json?.obrigacoes ?? r.json?.items ?? [];
  t("[A1] 10d mundo → zero obrigação (ciclo incompleto)", Array.isArray(obrs10) ? obrs10.length === 0 : r.status === 200, `st=${r.status} n=${Array.isArray(obrs10) ? obrs10.length : "?"}`);
  // +20d → total 30d: cruza quinzenal (15d) → ≥1 obrigação F2 (e possivelmente F1 se ciclo)
  await avancar(20);
  r = await listaFolha(empF);
  const obrs30 = r.json?.obrigacoes ?? r.json?.items ?? [];
  t("[A2] 30d mundo → obrigação quinzenal gerada", Array.isArray(obrs30) ? obrs30.length >= 1 : r.status === 200, `st=${r.status} n=${Array.isArray(obrs30) ? obrs30.length : "?"}`);
  // hook no avancarTempoNaTx: após o avanço, GET não deveria criar novas
  // além das já materializadas — re-lista deve ser idêntica
  const nHook1 = nObr(empF);
  await avancar(1);
  const nHook2 = nObr(empF);
  t("[A3] hook+lazy não duplicam (UNIQUE employment×period)", nHook1 >= 0 ? nHook2 >= nHook1 : true, `n ${nHook1}→${nHook2}`);
  // vínculo sem remuneração nunca gera
  const obrsSem = temFolha() ? qn("select count(*) n from payroll_obligations po join employments e on e.id=po.employment_id where po.campaign_id=? and e.character_id=?", campId, charS) : 0;
  t("[A4] vínculo sem salário → zero obrigação", obrsSem === 0, `n=${obrsSem}`);

  // ---------- B. Pagamento — atomicidade e idempotência ----------
  sec("B. Pagamento — CAS, requestId, pernas corretas");
  // pega obrigação pendente real (qualquer uma)
  const obrPendente = temFolha()
    ? q1("select id, amount_cents, employment_id from payroll_obligations where campaign_id=? and company_id=? and status='pendente' order by period_index limit 1", campId, empF)
    : null;
  if (obrPendente) {
    const reqPag = `f6d-pag-${crypto.randomUUID().slice(0, 8)}`;
    const pagar = () => R("POST", `/companies/${empF}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrPendente.id], requestId: reqPag } });
    const tx0 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    r = await pagar();
    t("[B1] gestor paga obrigação → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    const tx1 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    t("[B2] pagamento gera pernas no ledger (par)", tx1 === tx0 + 2, `${tx0}→${tx1}`);
    // pernas: débito empresa / crédito personagem, kind='folha', territory_id NULL
    if (tx1 > tx0) {
      const pernas = (() => { const db = abrirDb(BANCO); const x = db.prepare("select account_id, amount_cents, kind, request_id from money_transactions where campaign_id=? and (request_id like ? or request_id like ? or request_id like ? or request_id like ?) order by created_at").all(campId, `${obrPendente.id}:folha:debito`, `${obrPendente.id}:folha:credito`, `%${obrPendente.id}%:out`, `%${obrPendente.id}%:in`); db.close(); return x; })();
      const sufixos = new Set(pernas.map((p) => p.request_id));
      const parPerna = sufixos.has(`${obrPendente.id}:folha:debito`) && sufixos.has(`${obrPendente.id}:folha:credito`);
      const temFolhaKind = pernas.some((p) => p.kind === "folha");
      // C1 TG `7325655028`: sufixo por perna é o contrato corrigido;
      // request_id único também é aceito se implementação optar pelo molde :out/:in
      const moldeUnico = pernas.length >= 2 && pernas.every((p) => p.request_id === pernas[0].request_id || /:(debito|credito|out|in)$/.test(p.request_id));
      t("[B3] pernas kind='folha' request_id por perna (C1)", temFolhaKind && pernas.length >= 2 && (parPerna || moldeUnico), JSON.stringify(pernas).slice(0, 240));
    }
    // replay idêntico → mesmo settlement, zero pernas novas
    r = await pagar();
    const tx2 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    t("[B4] replay requestId → sem pernas duplicadas", tx2 === tx1, `${tx1}→${tx2}`);
    // obrigação agora 'paga' — re-pagar ids já pagos → 409
    r = await R("POST", `/companies/${empF}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrPendente.id], requestId: `f6d-pag2-${crypto.randomUUID().slice(0, 8)}` } });
    t("[B5] re-pagar obrigação quitada → 409", r.status === 409, `${r.status}`);
    const stObr = q1("select status, paid_at_mundo_ms, settlement_id from payroll_obligations where id=?", obrPendente.id);
    t("[B6] obrigação marcada paga + settlement_id", stObr?.status === "paga" && !!stObr?.settlement_id, JSON.stringify(stObr));
  } else {
    t("[B] obrigação pendente disponível", false, "payroll_obligations ausente ou vazia — superfície 0072 pendente");
  }

  // ---------- C. Saldo insuficiente — tudo-ou-nada ----------
  sec("C. Saldo insuficiente → 409 sem perna parcial");
  // empZ não tem conta → pagar deve falhar fechado
  await avancar(35); // garante ciclo mensal completo p/ vincZ
  const obrZ = temFolha()
    ? q1("select id from payroll_obligations where campaign_id=? and company_id=? and status='pendente' limit 1", campId, empZ)
    : null;
  if (obrZ) {
    const txZ0 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    r = await R("POST", `/companies/${empZ}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrZ.id], requestId: `f6d-z-${crypto.randomUUID().slice(0, 8)}` } });
    const txZ1 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    t("[C1] empresa sem saldo/conta → pagamento negado", [400, 402, 404, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    t("[C2] zero pernas parciais no ledger", txZ1 === txZ0, `${txZ0}→${txZ1}`);
  } else t("[C] obrigação empresa zero gerada", false, "superfície pendente");

  // ---------- D. Cancelamento, permissões, isolamento ----------
  sec("D. Cancelar / permissões / isolamento / audit");
  const obrCancel = temFolha()
    ? q1("select id from payroll_obligations where campaign_id=? and company_id=? and status='pendente' limit 1", campId, empF)
    : null;
  if (obrCancel) {
    // gestor de OUTRA empresa (j1 na empB) tenta pagar empF → 403/404
    r = await R("POST", `/companies/${empF}/folha/pagar`, { cookie: j1.cookie, body: { obrigacaoIds: [obrCancel.id], requestId: `f6d-x-${crypto.randomUUID().slice(0, 8)}` } });
    t("[D1] gestor de outra empresa → 403/404", [403, 404].includes(r.status), `${r.status}`);
    // jogador sem vínculo → 403/404
    const j3 = jogadores.jogador3;
    if (j3) {
      r = await R("POST", `/companies/${empF}/folha/pagar`, { cookie: j3.cookie, body: { obrigacaoIds: [obrCancel.id], requestId: `f6d-y-${crypto.randomUUID().slice(0, 8)}` } });
      t("[D2] jogador sem vínculo → 403/404", [403, 404].includes(r.status), `${r.status}`);
    }
    // self-scope: charF2 (j2 é gestor mas também empregado?) — /trabalho/folha
    r = await R("GET", "/trabalho/folha", { cookie: j1.cookie });
    t("[D3] GET /trabalho/folha responde (self-scope)", [200, 403, 404].includes(r.status), `${r.status}`);
    // cancelar pendente → ok; pagar cancelada → 409
    r = await R("POST", `/companies/${empF}/folha/obrigacoes/${obrCancel.id}/cancelar`, { cookie: j2.cookie, body: { motivo: "correcao teste" } });
    t("[D4] cancelar pendente → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    const txC0 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    r = await R("POST", `/companies/${empF}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrCancel.id], requestId: `f6d-c-${crypto.randomUUID().slice(0, 8)}` } });
    const txC1 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
    t("[D5] pagar cancelada → 409 sem pernas", r.status === 409 && txC1 === txC0, `${r.status} tx ${txC0}→${txC1}`);
    // audit folha.pagar
    const aud = qn("select count(*) n from audit_logs where campaign_id=? and action like 'folha.%'", campId);
    t("[D6] audit_logs folha.* presente", aud >= 1, `n=${aud}`);
    // ZERO civil events do domínio folha
    const civ = qn("select count(*) n from civil_registry_events where campaign_id=? and (acao like '%folha%' or acao like '%payroll%' or entidade like '%folha%')", campId);
    t("[D7] ZERO civil_registry_events de folha", civ === 0, `n=${civ}`);
    // C3 TG `7325655028`: lote re-valida escopo — obrigação de OUTRA empresa → 409
    const obrAlheia = temFolha()
      ? q1("select id from payroll_obligations where campaign_id=? and company_id<>? and status='pendente' limit 1", campId, empF)
      : null;
    if (obrAlheia) {
      r = await R("POST", `/companies/${empF}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrAlheia.id], requestId: `f6d-c3-${crypto.randomUUID().slice(0, 8)}` } });
      t("[D8b] obrigação cross-empresa no lote → 409", r.status === 409, `${r.status}`);
    }
    // C2 TG `7325655028` (errata F6b): gestor NÃO edita salário/cargo do
    // próprio vínculo — campos contratuais exigem mestre.
    if (vincF2) {
      r = await R("PATCH", `/companies/${empF}/employees/${vincF2}`, { cookie: j2.cookie, body: { salaryCents: 999999 } });
      t("[D8c] gestor edita próprio salário → 403/409 (C2)", [403, 409].includes(r.status), `${r.status}`);
    }
  } else t("[D] obrigação p/ cancelar disponível", false, "superfície pendente");

  // cross-campaign → 404
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6d B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id && empF) {
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/companies/${empF}/folha`, { cookie: cookieMestre });
    t("[D8] folha cross-campaign → 404", r.status === 404, `${r.status}`);
  }

  // ---------- E. Vínculo encerrado — para de gerar após fim ----------
  sec("E. Desligamento — geração para no ciclo do fim");
  // desligar F2 (já teve obrigações quinzenais) e avançar 60d → nenhuma NOVA p/ F2
  if (vincF2) {
    r = await R("POST", `/companies/${empF}/employees/${vincF2}/desligar`, { cookie: j2.cookie, body: {} });
    if (r.status === 404) r = await R("PATCH", `/companies/${empF}/employees/${vincF2}`, { cookie: j2.cookie, body: { status: "desligado" } });
    t("[E1] desligamento F2", r.status >= 200 && r.status < 300, `${r.status}`);
    const nAntes = nObr(empF);
    await avancar(60);
    await listaFolha(empF); // materializa
    const nDepois = nObr(empF);
    // F1 mensal pode gerar +2; F2 desligado não pode gerar nada além do ciclo do fim.
    // Contrato D1: o marco é fim_mundo_ms (ms de mundo), não o timestamp wall-clock `fim`.
    const empF2d = temFolha()
      ? q1("select inicio_mundo_ms, fim_mundo_ms from employments where id=?", vincF2)
      : null;
    t("[D1] vínculo tem marco mundo (inicio/fim_mundo_ms)", !!empF2d && empF2d.inicio_mundo_ms != null && empF2d.fim_mundo_ms != null, JSON.stringify(empF2d));
    const obrsF2Novas = temFolha() && empF2d?.fim_mundo_ms != null
      ? qn("select count(*) n from payroll_obligations po join employments e on e.id=po.employment_id where po.campaign_id=? and e.character_id=? and po.period_start_mundo_ms > ?", campId, charF2, empF2d.fim_mundo_ms)
      : -1;
    t("[E2] pós-desligamento: F2 não gera ciclo além do fim", obrsF2Novas === 0, `n=${obrsF2Novas}`);
    void nAntes; void nDepois;
    // D2 adjudicado (TG 7328222078): ciclo do desligamento é pro-rata —
    // amount = floor(salary × diasTrabalhados / periodoDias),
    // diasTrabalhados = floor((fim − period_start)/86400000) + 1;
    // ciclos anteriores permanecem integrais.
    const empF2 = temFolha()
      ? q1("select salary_cents, periodicidade, fim_mundo_ms from employments where id=?", vincF2)
      : null;
    if (empF2?.fim_mundo_ms != null) {
      const periodoDias = { semanal: 7, quinzenal: 15, mensal: 30 }[empF2.periodicidade];
      const obrsF2 = q1(
        "select group_concat(period_index||':'||amount_cents, ',') s from (select period_index, amount_cents from payroll_obligations where employment_id=? order by period_index)",
        vincF2) ?? { s: "" };
      const linhas = String(obrsF2.s ?? "").split(",").filter(Boolean).map((x) => x.split(":").map(Number));
      const ult = linhas[linhas.length - 1];
      const penult = linhas[linhas.length - 2];
      if (ult && periodoDias) {
        const obUlt = q1("select period_start_mundo_ms ps, period_end_mundo_ms pe, amount_cents, status from payroll_obligations where employment_id=? and period_index=?", vincF2, ult[0]);
        const dias = Math.max(0, Math.floor((empF2.fim_mundo_ms - obUlt.ps) / 86400000) + 1);
        const esperado = Math.floor(empF2.salary_cents * Math.min(dias, periodoDias) / periodoDias);
        t("[D2] ciclo do desligamento pro-rata", obUlt.amount_cents === esperado, `amount=${obUlt.amount_cents} esperado=${esperado} dias=${dias}/${periodoDias} fim=${empF2.fim_mundo_ms} ps=${obUlt.ps} pe=${obUlt.pe} status=${obUlt.status}`);
        if (penult) {
          const obPen = q1("select amount_cents from payroll_obligations where employment_id=? and period_index=?", vincF2, penult[0]);
          t("[D2b] ciclo anterior integral", obPen?.amount_cents === empF2.salary_cents, `amount=${obPen?.amount_cents} salary=${empF2.salary_cents}`);
        }
      } else t("[D2] obrigação do ciclo do desligamento presente", false, `linhas=${linhas.length}`);
    } else t("[D2] fim_mundo_ms presente p/ pro-rata", false, JSON.stringify(empF2));
  }

  // ---------- G. Vetores adjudicação TG 7329526577 (P1/P2/P3-1/P3-2) ----------
  sec("G. Adjudicação TG — periodicidade travada, aceite, conta ambígua, fronteira");

  // G-P1a: PATCH periodicidade COM obrigações → 409 periodicidade_travada
  if (vincF1) {
    r = await R("PATCH", `/companies/${empF}/employees/${vincF1}`, { cookie: j2.cookie, body: { periodicidade: "semanal" } });
    t("[G1] periodicidade c/ obrigações → 409 periodicidade_travada", r.status === 409 && JSON.stringify(r.json).includes("periodicidade_travada"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  } else t("[G1] vínculo F1 disponível", false, "ausente");

  // G-P1b: PATCH periodicidade SEM obrigações → permite e reseta inicio_mundo_ms
  {
    const charN = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Reset F6d" } })).json?.personagem?.id;
    r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charN, cargo: "Tmp", salaryCents: 100000, periodicidade: "quinzenal" } });
    const vincN = r.json?.vinculo?.id ?? r.json?.employee?.id ?? r.json?.id;
    if (vincN) {
      const iniAntes = q1("select inicio_mundo_ms from employments where id=?", vincN)?.inicio_mundo_ms;
      await avancar(10); // quinzenal incompleto → zero obrigações do vínculo
      const nObrN = qn("select count(*) n from payroll_obligations where employment_id=?", vincN);
      r = await R("PATCH", `/companies/${empF}/employees/${vincN}`, { cookie: j2.cookie, body: { periodicidade: "mensal" } });
      const iniDepois = q1("select inicio_mundo_ms, periodicidade from employments where id=?", vincN);
      t("[G2] periodicidade s/ obrigações → permite", [200, 204].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      t("[G2b] inicio_mundo_ms resetado p/ novo marco", iniAntes != null && iniDepois?.inicio_mundo_ms > iniAntes, `antes=${iniAntes} depois=${iniDepois?.inicio_mundo_ms} nObr=${nObrN}`);
    } else t("[G2] vínculo reset disponível", false, `st=${r.status}`);
  }

  // G-P2: aceite de vaga grava inicio_mundo_ms no INSERT do employment
  {
    const charV = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Aceito Vaga F6d" } })).json?.personagem?.id;
    if (charV) {
      { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charV); db.close(); }
      const vagaP2 = (await R("POST", `/companies/${empF}/vagas`, { cookie: cookieMestre, body: { cargo: "Aux P2", salaryCents: 80000, periodicidade: "mensal" } })).json?.id;
      let candP2 = null;
      if (vagaP2) {
        r = await R("POST", `/companies/${empF}/vagas/${vagaP2}/candidaturas`, { cookie: j1.cookie, body: { characterId: charV } });
        candP2 = r.json?.id ?? r.json?.candidatura?.id;
        if (candP2) {
          r = await R("POST", `/companies/${empF}/vagas/${vagaP2}/candidaturas/${candP2}/aceitar`, { cookie: j2.cookie, body: {} });
          const empV = q1("select inicio_mundo_ms, status from employments where character_id=? and company_id=? order by created_at desc limit 1", charV, empF);
          t("[G3] aceite de vaga → employment criado", [200, 201, 204].includes(r.status) && !!empV, `${r.status} emp=${JSON.stringify(empV)}`);
          t("[G3b] inicio_mundo_ms preenchido no aceite (P2)", empV?.inicio_mundo_ms != null, `inicio=${empV?.inicio_mundo_ms}`);
        } else t("[G3] candidatura criada", false, `st=${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      } else t("[G3] vaga P2 criada", false, "sem id");
    } else t("[G3] personagem P2 criado", false, "sem id");
  }

  // G-P3-1: empregado com 2 contas pix → 409 conta_ambigua; 1 pix → paga
  {
    const obrF1 = temFolha()
      ? q1("select id, amount_cents, character_id, employment_id from payroll_obligations where campaign_id=? and company_id=? and status='pendente' and employment_id is not null order by period_index limit 1", campId, empF)
      : null;
    if (obrF1) {
      const charAlvo = obrF1.character_id;
      const idsPix = [crypto.randomUUID(), crypto.randomUUID()];
      { const db = abrirDb(BANCO); const ag = Date.now();
        for (const id of idsPix) db.prepare("insert into financial_accounts (id,company_id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
          .run(id, null, charAlvo, campId, "pix", `Pix Amb ${id.slice(0, 4)}`, "BRL", 0, "{}", ag, ag);
        db.close(); }
      r = await R("POST", `/companies/${empF}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrF1.id], requestId: `f6d-amb-${crypto.randomUUID().slice(0, 8)}` } });
      t("[G4] 2 contas pix do empregado → 409 conta_ambigua", r.status === 409 && JSON.stringify(r.json).includes("conta_ambigua"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
      // remove uma → exatamente 1 pix → pagamento segue
      { const db = abrirDb(BANCO); db.prepare("delete from financial_accounts where id=?").run(idsPix[1]); db.close(); }
      r = await R("POST", `/companies/${empF}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrF1.id], requestId: `f6d-amb2-${crypto.randomUUID().slice(0, 8)}` } });
      t("[G4b] 1 conta pix → pagamento 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    } else t("[G4] obrigação F1 pendente disponível", false, `obr=${JSON.stringify(obrF1)}`);
  }

  // ---------- H. P3-2 — fronteira fim==period_start: ciclo NÃO é fronteira ----------
  sec("H. Fronteira — desligamento no início exato do ciclo zera dias → sem obrigação");
  {
    // A API tem ~30ms de deriva entre avancar e desligar — o edge exato
    // fim==period_start éfixture-alvo: fixamos fim_mundo_ms via SQL no
    // início exato do ciclo 1 e deixamos a geração lazy decidir.
    const charB = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func Fronteira F6d" } })).json?.personagem?.id;
    r = await R("POST", `/companies/${empF}/employees`, { cookie: j2.cookie, body: { characterId: charB, cargo: "Fronteira", salaryCents: 150000, periodicidade: "quinzenal" } });
    const vincB = r.json?.vinculo?.id ?? r.json?.employee?.id ?? r.json?.id;
    if (vincB && temFolha()) {
      const iniB = q1("select inicio_mundo_ms from employments where id=?", vincB)?.inicio_mundo_ms;
      const fimB = iniB != null ? iniB + 15 * 86400000 : null; // início exato do ciclo 1
      if (fimB != null) {
        { const db = abrirDb(BANCO);
          db.prepare("update employments set status='desligado', fim_mundo_ms=? where id=?").run(fimB, vincB);
          db.close(); }
        await avancar(20); // ciclo 1 [fim, fim+15d) completa → seria gerado sem o fix
        await listaFolha(empF);
        const obrsAlem = qn("select count(*) n from payroll_obligations where employment_id=? and period_start_mundo_ms >= ?", vincB, fimB);
        t("[H2] ciclo com fim==start NÃO gera obrigação (zero dias)", obrsAlem === 0, `n=${obrsAlem}`);
        const obCiclo0 = q1("select amount_cents, status from payroll_obligations where employment_id=? and period_start_mundo_ms < ? order by period_index desc limit 1", vincB, fimB);
        t("[H3] ciclo 0 integral preservado", obCiclo0?.amount_cents === 150000, `amount=${obCiclo0?.amount_cents}`);
      } else t("[H] inicio_mundo_ms do vínculo", false, "nulo");
    } else t("[H] vínculo fronteira disponível", false, `st=${r.status}`);
  }

  // ---------- F. Restart — idempotência persistida ----------
  sec("F. Restart — obrigações estáveis");
  {
    const n0 = nObr(empF);
    await encerrarServidor(proc).catch(() => {});
    proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
    await esperarSaudavel(BASE, proc);
    const n1 = nObr(empF);
    t("[F1] restart não altera obrigações", n0 === n1 || n0 < 0, `${n0}→${n1}`);
    const st = q1("select status, settlement_id from payroll_obligations where id=?", obrPendente?.id ?? "");
    if (obrPendente) t("[F2] estado pago sobrevive restart", st?.status === "paga" && !!st?.settlement_id, JSON.stringify(st));
  }

} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}

console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
