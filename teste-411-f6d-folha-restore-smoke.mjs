// Smoke PAI — F6d folha: export/restaurarEstado preserva
// payroll_settlements + payroll_obligations (ordem FK + json
// obrigacao_ids). Molde do bloco restore da suíte F6b.
import crypto from "node:crypto";
import { join } from "node:path";
import Database from "better-sqlite3";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

const DIR = dirTeste("411-f6d-folha-restore");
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

  const emp = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Emp Restore F6d" } })).json?.id;
  const char = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func Restore F6d" } })).json?.personagem?.id;
  await R("POST", `/companies/${emp}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId } });
  await R("POST", `/companies/${emp}/employees`, { cookie: j2.cookie, body: { characterId: char, cargo: "Aux", salaryCents: 100000, periodicidade: "quinzenal" } });
  { const db = abrirDb(BANCO); const ag = Date.now();
    const conta = crypto.randomUUID();
    db.prepare("insert into financial_accounts (id,company_id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(conta, emp, null, campId, "banco", "Caixa", "BRL", 10000000, "{}", ag, ag);
    db.prepare("insert into money_transactions (id,campaign_id,account_id,kind,amount,currency,amount_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, conta, "saldo_inicial", 100000, "BRL", 10000000, `rs-${conta}`, ag);
    db.close(); }

  await avancar(20); // gera ≥1 obrigação quinzenal
  const obr = q1Safe(BANCO, "select id from payroll_obligations where campaign_id=? and status='pendente' limit 1", campId);
  t("obrigação gerada", !!obr?.id);
  const pg = await R("POST", `/companies/${emp}/folha/pagar`, { cookie: j2.cookie, body: { obrigacaoIds: [obr.id], requestId: `rs-pag-${crypto.randomUUID().slice(0, 8)}` } });
  t("pagamento ok", pg.status === 201 || pg.status === 200, `${pg.status}`);

  encerrarServidor(proc); proc = null;
  process.env.MESTRE_BANCO = BANCO;
  process.env.MESTRE_STATE_DIR = join(DIR, "state");
  process.env.MESTRE_BACKUPS = join(DIR, "bks");
  process.env.MESTRE_ARQUIVOS = join(DIR, "arq");
  const { exportarCampanha } = await import("./servidor/dist/lib/estado.js");
  const { restaurarEstado } = await import("./servidor/dist/lib/restaurar.js");
  const estado = await exportarCampanha(campId);
  t("export inclui payroll_*",
    (estado.payrollObligations ?? []).length >= 1 && (estado.payrollSettlements ?? []).length >= 1,
    `obr=${estado.payrollObligations?.length} set=${estado.payrollSettlements?.length}`);
  const rr = await restaurarEstado(campId, estado, { gravarArquivos: {} });
  t("restaurarEstado conclui", !rr.erro, JSON.stringify(rr).slice(0, 200));
  const d2 = new Database(BANCO);
  const fk = d2.prepare("pragma foreign_key_check").all();
  t("foreign_key_check limpo", fk.length === 0, JSON.stringify(fk).slice(0, 200));
  const pos = d2.prepare("select status, settlement_id, amount_cents, period_end_mundo_ms from payroll_obligations where id=?").get(obr.id);
  const setPos = d2.prepare("select count(*) n from payroll_settlements where campaign_id=?").get(campId).n;
  const idsJson = d2.prepare("select obrigacao_ids from payroll_settlements where campaign_id=? limit 1").get(campId)?.obrigacao_ids;
  d2.close();
  t("obrigação paga + settlement preservados", pos?.status === "paga" && !!pos?.settlement_id && setPos === 1, JSON.stringify(pos));
  t("obrigacao_ids json íntegro", Array.isArray(JSON.parse(idsJson ?? "[]")) && JSON.parse(idsJson).includes(obr.id), String(idsJson).slice(0, 120));
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);

function q1Safe(banco, sql, ...a) {
  try { const db = abrirDb(banco); const r = db.prepare(sql).get(...a); db.close(); return r; } catch { return undefined; }
}
