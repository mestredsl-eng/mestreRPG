// Smoke PAI — POST /fiscal/despesas/estornar (P3-1 INTER 7326480053).
// Não é suíte canônica; valida a rota nova ponta a ponta.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

const DIR = dirTeste("f6-despesa-estorno-smoke");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, personagemMestre } = c;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  await ativarMundoVivo(BASE, cookieMestre, campId);
  const terr = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "T Smoke", slug: "t-smoke", tipo: "cidade" } })).json?.territorio?.id;
  const mundo = (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;

  // conta destino (personagem titular) via SQL — mesmo padrão das suítes
  const contaDest = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const ag = Date.now();
    db.prepare("insert into financial_accounts (id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
      .run(contaDest, personagemMestre, campId, "banco", "Destino Smoke", "BRL", 0, "{}", ag, ag);
    db.close();
  }

  // orçamento vigente dotação 1000 cents... valorDotadoCents=100000 ($1000)
  let r = await R("POST", "/fiscal/orcamentos", { cookie: cookieMestre, body: {
    territoryId: terr, nome: "Dot Smoke", periodoInicioMs: 1, periodoFimMs: mundo + 86_400_000, valorDotadoCents: 10000,
  }});
  t("orçamento vigente criado", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  const reqId = `smoke-despesa-${crypto.randomUUID().slice(0, 8)}`;
  r = await R("POST", "/fiscal/despesas", { cookie: cookieMestre, body: {
    territoryId: terr, valorCents: 8000, motivo: "despesa teste estorno smoke", contaDestinoId: contaDest, requestId: reqId,
  }});
  t("despesa 8000 criada", r.status === 201, `${r.status}`);

  // segunda despesa acima do restante da dotação → 409
  r = await R("POST", "/fiscal/despesas", { cookie: cookieMestre, body: {
    territoryId: terr, valorCents: 3000, motivo: "despesa estouraria dotacao", contaDestinoId: contaDest, requestId: `smoke-d2-${crypto.randomUUID().slice(0, 8)}`,
  }});
  t("dotação residual bloqueia 3000", r.status === 409, `${r.status}`);

  // estorno da despesa → liberta dotação
  r = await R("POST", "/fiscal/despesas/estornar", { cookie: cookieMestre, body: { requestId: reqId, motivo: "lancamento indevido" } });
  t("estorno despesa → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  // pernas inversas gravadas com estorno_de
  const pernas = (() => { const db = abrirDb(BANCO);
    const rows = db.prepare("select kind, amount_cents, estorno_de, request_id from money_transactions where campaign_id=? and request_id like ? order by request_id").all(campId, `%${reqId}%`);
    db.close(); return rows; })();
  const estornos = pernas.filter((p) => p.kind === "estorno_fiscal");
  t("2 pernas estorno_fiscal com estorno_de", estornos.length === 2 && estornos.every((p) => p.estorno_de), JSON.stringify(pernas.map((p) => [p.kind, p.amount_cents])));

  // dotação liberada: 3000 agora passa
  r = await R("POST", "/fiscal/despesas", { cookie: cookieMestre, body: {
    territoryId: terr, valorCents: 3000, motivo: "despesa apos estorno libera dotacao", contaDestinoId: contaDest, requestId: `smoke-d3-${crypto.randomUUID().slice(0, 8)}`,
  }});
  t("dotação liberada pelo estorno", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  // duplo estorno → 409
  r = await R("POST", "/fiscal/despesas/estornar", { cookie: cookieMestre, body: { requestId: reqId, motivo: "de novo" } });
  t("duplo estorno → 409", r.status === 409, `${r.status}`);

  // despesa inexistente → 404
  r = await R("POST", "/fiscal/despesas/estornar", { cookie: cookieMestre, body: { requestId: `nao-existe-${crypto.randomUUID().slice(0, 8)}` } });
  t("estorno inexistente → 404", r.status === 404, `${r.status}`);

  // evento civil emitido
  const ev = (() => { const db = abrirDb(BANCO);
    const row = db.prepare("select count(*) n from civil_registry_events where campaign_id=? and acao='fiscal.despesa_estornar'").get(campId);
    db.close(); return row?.n ?? 0; })();
  t("evento civil fiscal.despesa_estornar", ev >= 1, `n=${ev}`);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
