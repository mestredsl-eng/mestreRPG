// Smoke PAI — fixes adjudicados TG 7329526577 na PR #467:
//  P1: PATCH periodicidade com obrigações → 409 periodicidade_travada;
//      sem obrigações → 200 + inicio_mundo_ms re-ancorado.
//  P2: aceite de vaga grava inicio_mundo_ms.
//  P3-1: conta do empregado — 1 pix usa; 2 pix → 409 conta_ambigua;
//        1 conta não-pix usa; 2 contas não-pix → 409.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

const DIR = dirTeste("411-f6d-folha-fixes");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { config: { personagens: { limiteAtivosPorConta: null } } });
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);
  // teto do endpoint = 30d por chamada — chunking
  const avancar = async (dias) => {
    let resto = dias;
    while (resto > 0) {
      const d = Math.min(30, resto);
      const r = await R("POST", "/relogio/avancar", {
        cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias: d }, comandoId: crypto.randomUUID() },
      });
      if (r.status !== 200) throw new Error(`avancar ${d}d → ${r.status} ${JSON.stringify(r.json)}`);
      resto -= d;
    }
  };
  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const qn = (sql, ...a) => q1(sql, ...a)?.n ?? 0;
  const conta = (charId, tipo, saldo = 0) => {
    const db = abrirDb(BANCO); const ag = Date.now(); const id = crypto.randomUUID();
    db.prepare("insert into financial_accounts (id,character_id,company_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, charId, null, campId, tipo, `Conta ${tipo}`, "BRL", saldo, "{}", ag, ag);
    db.close(); return id;
  };

  const emp = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Emp Fixes" } })).json?.id;
  await R("POST", `/companies/${emp}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId } });

  // ---------- P2: aceite de vaga ancora inicio_mundo_ms ----------
  const charVaga = novoPersonagem(j1.membershipId, "Func Vaga");
  const vaga = (await R("POST", `/companies/${emp}/vagas`, { cookie: j2.cookie, body: { cargo: "Aux", salaryCents: 100000, periodicidade: "mensal" } })).json?.id;
  const cand = (await R("POST", `/companies/${emp}/vagas/${vaga}/candidaturas`, { cookie: j1.cookie, body: { characterId: charVaga } })).json?.id;
  let r = await R("POST", `/companies/${emp}/vagas/${vaga}/candidaturas/${cand}/aceitar`, { cookie: j2.cookie, body: {} });
  const empVaga = q1("select id, inicio_mundo_ms from employments where company_id=? and character_id=?", emp, charVaga);
  t("P2 aceite grava inicio_mundo_ms", [200, 201].includes(r.status) && empVaga?.inicio_mundo_ms != null, `${r.status} emp=${JSON.stringify(empVaga)}`);

  // ---------- P1: periodicidade travada com série; reset sem série ----------
  const charP1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func P1" } })).json?.personagem?.id;
  const vincP1 = (await R("POST", `/companies/${emp}/employees`, {
    cookie: j2.cookie, body: { characterId: charP1, cargo: "Aux", salaryCents: 50000, periodicidade: "mensal" },
  })).json?.id;
  await avancar(35); // gera obrigação mensal do vincP1
  await R("GET", `/companies/${emp}/folha`, { cookie: j2.cookie });
  const nObrP1 = qn("select count(*) n from payroll_obligations where employment_id=?", vincP1);
  t("P1 pré-condição: obrigação gerada", nObrP1 >= 1, `n=${nObrP1}`);
  r = await R("PATCH", `/companies/${emp}/employees/${vincP1}`, { cookie: j2.cookie, body: { periodicidade: "semanal" } });
  t("P1 troca c/ obrigações → 409 periodicidade_travada", r.status === 409 && r.json?.erro === "periodicidade_travada", `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await R("PATCH", `/companies/${emp}/employees/${vincP1}`, { cookie: cookieMestre, body: { periodicidade: "semanal" } });
  t("P1 nem mestre troca c/ série", r.status === 409, `${r.status}`);
  r = await R("PATCH", `/companies/${emp}/employees/${vincP1}`, { cookie: j2.cookie, body: { salaryCents: 60000 } });
  t("P1 salário livre", r.status === 200, `${r.status}`);

  // vínculo novo SEM obrigações → troca permitida + re-âncora
  const charP1b = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func P1b" } })).json?.personagem?.id;
  const vincP1b = (await R("POST", `/companies/${emp}/employees`, {
    cookie: j2.cookie, body: { characterId: charP1b, cargo: "Aux", salaryCents: 50000, periodicidade: "mensal" },
  })).json?.id;
  const antes = q1("select inicio_mundo_ms from employments where id=?", vincP1b)?.inicio_mundo_ms;
  await avancar(1); // drift mínimo — ciclo mensal ainda incompleto
  // charP1b pertence ao j2 → PATCH contratual exige mestre (C2);
  // uso mestre para isolar o teste do reset de âncora.
  r = await R("PATCH", `/companies/${emp}/employees/${vincP1b}`, { cookie: cookieMestre, body: { periodicidade: "quinzenal" } });
  const depois = q1("select inicio_mundo_ms, periodicidade from employments where id=?", vincP1b);
  t("P1 troca sem obrigações → 200 + re-âncora", r.status === 200 && depois?.periodicidade === "quinzenal" && depois?.inicio_mundo_ms > antes, `${r.status} ini ${antes}→${depois?.inicio_mundo_ms}`);

  // ---------- P3-1: seleção determinística de conta do empregado ----------
  // +20d → ciclo quinzenal do vincP1b completo → obrigação pendente
  await avancar(20);
  await R("GET", `/companies/${emp}/folha`, { cookie: j2.cookie });
  const obrP1b = q1("select id, amount_cents from payroll_obligations where employment_id=? and status='pendente' limit 1", vincP1b);
  t("P3-1 pré-condição: obrigação pendente", !!obrP1b?.id);

  { const db = abrirDb(BANCO); const ag = Date.now(); const id = crypto.randomUUID();
    db.prepare("insert into financial_accounts (id,company_id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, emp, null, campId, "banco", "Caixa", "BRL", 5000000, "{}", ag, ag);
    db.close(); }

  const pagar = () => R("POST", `/companies/${emp}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrP1b.id], requestId: `fx-${crypto.randomUUID().slice(0, 8)}` } });

  // Caso A: 2 contas pix → 409 conta_ambigua
  conta(charP1b, "pix"); conta(charP1b, "pix");
  r = await pagar();
  t("P3-1 2 pix → 409 conta_ambigua", r.status === 409 && r.json?.erro === "conta_ambigua", `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // reduz para 1 pix (fixture SQL)
  { const db = abrirDb(BANCO); db.prepare("delete from financial_accounts where character_id=? and type='pix' and id=(select id from financial_accounts where character_id=? and type='pix' order by created_at limit 1)").run(charP1b, charP1b); db.close(); }
  r = await pagar();
  const saldoPix = q1("select balance_cents from financial_accounts where character_id=? and type='pix'", charP1b)?.balance_cents;
  t("P3-1 1 pix → paga NA conta pix", [200, 201].includes(r.status) && saldoPix === obrP1b.amount_cents, `st=${r.status} saldo=${saldoPix} esp=${obrP1b?.amount_cents}`);

  // Caso B: 1 conta não-pix → usa ela (sem criar pix)
  const charB = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func B" } })).json?.personagem?.id;
  const contaB = conta(charB, "banco");
  const vincB = (await R("POST", `/companies/${emp}/employees`, {
    cookie: j2.cookie, body: { characterId: charB, cargo: "Aux", salaryCents: 40000, periodicidade: "semanal" },
  })).json?.id;
  await avancar(20);
  await R("GET", `/companies/${emp}/folha`, { cookie: j2.cookie });
  const obrB = q1("select id, amount_cents from payroll_obligations where employment_id=? and status='pendente' limit 1", vincB);
  t("P3-1B obrigação semanal gerada", !!obrB?.id);
  r = await R("POST", `/companies/${emp}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrB.id], requestId: `fxb-${crypto.randomUUID().slice(0, 8)}` } });
  const nContasB = qn("select count(*) n from financial_accounts where character_id=?", charB);
  const saldoB = q1("select balance_cents from financial_accounts where id=?", contaB)?.balance_cents;
  t("P3-1B 1 conta não-pix → paga NELA sem criar pix", [200, 201].includes(r.status) && nContasB === 1 && saldoB === obrB.amount_cents, `st=${r.status} contas=${nContasB} saldo=${saldoB} esp=${obrB?.amount_cents}`);

  // Caso C: 2 contas não-pix → 409
  const charC = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func C" } })).json?.personagem?.id;
  conta(charC, "banco"); conta(charC, "especie");
  const vincC = (await R("POST", `/companies/${emp}/employees`, {
    cookie: j2.cookie, body: { characterId: charC, cargo: "Aux", salaryCents: 40000, periodicidade: "semanal" },
  })).json?.id;
  await avancar(20);
  await R("GET", `/companies/${emp}/folha`, { cookie: j2.cookie });
  const obrC = q1("select id from payroll_obligations where employment_id=? and status='pendente' limit 1", vincC);
  r = await R("POST", `/companies/${emp}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obrC?.id ?? "x"], requestId: `fxc-${crypto.randomUUID().slice(0, 8)}` } });
  t("P3-1C 2 contas não-pix → 409 conta_ambigua", r.status === 409 && r.json?.erro === "conta_ambigua", `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
