// Smoke PAI — F6d D2 pro-rata: desligamento no meio do ciclo gera
// obrigação-parte floor(salaryCents × diasTrabalhados/periodoDias),
// nunca ciclo completo pós-fim. Suíte FILHO só registra evidência.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

const DIR = dirTeste("411-f6d-folha-prorata");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);
  const avancar = (dias) => R("POST", "/relogio/avancar", {
    cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias }, comandoId: crypto.randomUUID() },
  });
  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const qn = (sql, ...a) => q1(sql, ...a)?.n ?? 0;

  const emp = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Emp ProRata" } })).json?.id;
  const char = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func ProRata" } })).json?.personagem?.id;
  await R("POST", `/companies/${emp}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId } });
  const vinc = (await R("POST", `/companies/${emp}/employees`, {
    cookie: j2.cookie, body: { characterId: char, cargo: "Aux", salaryCents: 300000, periodicidade: "mensal" },
  })).json?.id;
  t("vínculo mensal 300000", !!vinc);

  // T0 = admissão (inicio_mundo_ms). +20d: ciclo mensal (30d) incompleto → 0 obrigações.
  await avancar(20);
  let r = await R("GET", `/companies/${emp}/folha`, { cookie: j2.cookie });
  t("20d → zero obrigação (ciclo incompleto)", (r.json?.obrigacoes ?? []).length === 0, JSON.stringify(r.json).slice(0, 120));

  // Desligar em ~T0+20d → fim_mundo_ms ≈ T0+20d.
  r = await R("POST", `/companies/${emp}/employees/${vinc}/desligar`, { cookie: j2.cookie, body: {} });
  t("desligar", r.status === 200, `${r.status}`);
  const fimMundo = q1("select fim_mundo_ms from employments where id=?", vinc)?.fim_mundo_ms;
  t("fim_mundo_ms gravado (mundo, não wall)", typeof fimMundo === "number" && fimMundo < Date.now() - 1000 * 60 * 60 * 24 * 365, `fim=${fimMundo}`);

  // +15d → mundo ≈ T0+35d: ciclo 0 [T0,T0+30d) é fronteira (fim≈T0+20d dentro).
  await avancar(15);
  await R("GET", `/companies/${emp}/folha`, { cookie: j2.cookie }); // materializa
  const obr = q1("select period_index, amount_cents, status, period_start_mundo_ms, period_end_mundo_ms from payroll_obligations where employment_id=?", vinc);
  const nObr = qn("select count(*) n from payroll_obligations where employment_id=?", vinc);
  t("exatamente 1 obrigação (só a fronteira)", nObr === 1, `n=${nObr}`);
  if (obr) {
    const inicio = q1("select inicio_mundo_ms from employments where id=?", vinc)?.inicio_mundo_ms;
    const dias = Math.floor((fimMundo - inicio) / 86400000) + 1;
    const esperado = Math.floor(300000 * dias / 30);
    console.log(`  .. pro-rata: inicio=${inicio} fim=${fimMundo} dias=${dias} amount=${obr.amount_cents} esperado=${esperado}`);
    t("amount pro-rata < salário integral", obr.amount_cents < 300000 && obr.amount_cents === esperado, `got=${obr.amount_cents} esp=${esperado}`);
    t("status pendente", obr.status === "pendente");
    t("period_end = T0+30d (além do fim — fronteira)", obr.period_end_mundo_ms === inicio + 30 * 86400000, `end=${obr.period_end_mundo_ms}`);
  }

  // +40d → mundo ≈ T0+75d: nenhum ciclo novo pós-fim.
  await avancar(40);
  await R("GET", `/companies/${emp}/folha`, { cookie: j2.cookie });
  t("pós-fim: nenhuma obrigação nova", qn("select count(*) n from payroll_obligations where employment_id=?", vinc) === 1);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
