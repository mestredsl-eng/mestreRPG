// TDD FILHO — C-DC1 DEFESA CIVIL + FUNDO DE EMERGÊNCIA (#411, contrato-iii TG 7361619933)
// Realinhada à superfície real da PR #488: /defesa-civil/desastres
// (+/:id/resposta, /:id/ativar|conter|encerrar), /defesa-civil/fundos/
// :territoryId(+doacoes|verbas), snake_case.
//
// Pinado: ciclo só mestre monitoramento→ativo→contido→encerrado;
// fundo_emergencia UNIQUE por território (criado on-demand); rateio na
// encerramento fundo→erário / erário→fundo / custo_pendente fail-soft;
// resposta = emergency_calls tipo 'desastre' dedupe requestId
// `desastre:{id}:call:{placeId}`; doação conta própria (não-mestre),
// empresa só mestre; verba mestre fundo→erário; relógio encerra em
// fim_mundo_ms; eventos defesa.* sanitizados; requestId+payloadHash.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cdc1-defesa-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const DIA_MS = 24 * 3600 * 1000;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jog1", jogador2: "jog2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const C = (m, p, o = {}) => req(BASE, m, `/characters${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const saldo = (id) => q1("select balance_cents b from financial_accounts where id=?", id)?.b;
  const desDb = (id) => temTabela("disasters") ? q1("select * from disasters where id=?", id) : null;

  sec("setup C-DC1: território, lugar, doador");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cid F9dc", slug: "cid-f9dc", tipo: "cidade" } });
  const tCid = r.json?.territorio?.id;
  const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Casa F9dc", tipo: "predio" } });
  const placeId = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("update world_places set territory_id=? where id=?").run(tCid, placeId);
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,territory_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "tesouraria", "Erário DC", 0, tCid, agora, agora);
    db.close();
  }
  const charDoador = c.novoPersonagem(j1.membershipId, "Doador F9dc");
  const charOutro = c.novoPersonagem(j2.membershipId, "Outro F9dc");
  let contaDoador;
  {
    const db = dbW(); const agora = Date.now();
    contaDoador = crypto.randomUUID();
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(contaDoador, campId, "pix", "Conta Doador", 200000, charDoador, agora, agora);
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "pix", "Conta Outro", 1000, charOutro, agora, agora);
    db.close();
  }
  const erarioId = () => q1("select id from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.id;
  const fundoId = () => q1("select id from financial_accounts where territory_id=? and type='fundo_emergencia' and campaign_id=?", tCid, campId)?.id;
  t("setup completo", !!tCid && !!placeId && !!contaDoador, `cid=${tCid} place=${placeId}`);

  const novoDesastre = (body, cookie = cookieMestre) => R("POST", "/defesa-civil/desastres", { cookie, body });
  const verbo = (id, v, cookie = cookieMestre, body = {}) => R("POST", `/defesa-civil/desastres/${id}/${v}`, { cookie, body });

  sec("DC1-1. criação + ciclo + idempotência");
  r = await novoDesastre({ territory_id: tCid, tipo: "enchente", intensidade: "grave", affected_places: [placeId], custo_cents: 50000, status: "monitoramento", requestId: "dc1-des-001" });
  t("mestre declara desastre → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const des1 = r.json?.desastre;
  t("status inicial monitoramento/ativo", ["monitoramento", "ativo"].includes(des1?.status), String(des1?.status));
  r = await novoDesastre({ territory_id: tCid, tipo: "enchente", intensidade: "grave", affected_places: [placeId], custo_cents: 50000, status: "monitoramento", requestId: "dc1-des-001" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.desastre?.id === des1?.id, `${r.status}`);
  r = await novoDesastre({ territory_id: tCid, tipo: "colapso", requestId: "dc1-des-001" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  r = await novoDesastre({ territory_id: tCid, tipo: "enchente" }, j1.cookie);
  t("jogador declara → 403", r.status === 403, `${r.status}`);
  r = await novoDesastre({ territory_id: "ter-x", tipo: "enchente" });
  t("território inexistente → 404", r.status === 404, `${r.status}`);
  r = await novoDesastre({ territory_id: tCid, tipo: "tsunami" });
  t("tipo inválido → 400", r.status === 400, `${r.status}`);
  // ciclo: ativar→conter→encerrar
  r = await verbo(des1.id, "ativar");
  t("ativar → ativo", r.status === 200 && ["ativo", "contido"].includes(r.json?.desastre?.status), `${r.status} ${r.json?.desastre?.status}`);
  r = await verbo(des1.id, "ativar");
  t("transição inválida → 409", r.status === 409, `${r.status}`);
  r = await verbo(des1.id, "verbo_x");
  t("verbo inexistente → 404", r.status === 404, `${r.status}`);
  r = await verbo(des1.id, "conter");
  t("conter → contido", r.status === 200 && r.json?.desastre?.status === "contido", `${r.status} ${r.json?.desastre?.status}`);

  sec("DC1-2. fundo — doação, verba, rateio na encerramento");
  // doação do char (conta própria)
  const saldoD0 = saldo(contaDoador);
  r = await R("POST", `/defesa-civil/fundos/${tCid}/doacoes`, { cookie: j1.cookie, body: { amount_cents: 60000, character_id: charDoador, descricao: "solidariedade", requestId: "dc1-doa-1" } });
  t("doação char → 201/200", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  t("fundo creditado 60000 / doador debitado", saldo(fundoId()) === 60000 && saldo(contaDoador) === saldoD0 - 60000, `fundo=${saldo(fundoId())} doador=${saldo(contaDoador)}`);
  // doação conta alheia → 403
  const contaOutro = q1("select id from financial_accounts where character_id=?", charOutro)?.id;
  r = await R("POST", `/defesa-civil/fundos/${tCid}/doacoes`, { cookie: j1.cookie, body: { amount_cents: 1000, conta_id: contaOutro } });
  t("doação conta alheia → 403", r.status === 403, `${r.status}`);
  // saldo insuficiente
  r = await R("POST", `/defesa-civil/fundos/${tCid}/doacoes`, { cookie: j2.cookie, body: { amount_cents: 999999, character_id: charOutro } });
  t("doação saldo insuficiente → 422", r.status === 422, `${r.status}`);
  // GET fundo público
  r = await R("GET", `/defesa-civil/fundos/${tCid}`, { cookie: j2.cookie });
  t("GET fundo p/ jogador → saldo", r.status === 200 && r.json?.fundo?.balanceCents === 60000, `${r.status} ${JSON.stringify(r.json?.fundo)}`);
  // verba mestre fundo→erário
  r = await R("POST", `/defesa-civil/fundos/${tCid}/verbas`, { cookie: cookieMestre, body: { amount_cents: 10000, descricao: "verba teste", requestId: "dc1-verb-1" } });
  t("verba → 200/201", [200, 201].includes(r.status), `${r.status}`);
  t("verba erário +10000 / fundo -10000", saldo(erarioId()) === 10000 && saldo(fundoId()) === 50000, `er=${saldo(erarioId())} fundo=${saldo(fundoId())}`);
  // encerrar des1 → rateio: fundo 50000 >= custo 50000 → fundo paga erário
  const erAntes = saldo(erarioId());
  r = await verbo(des1.id, "encerrar", cookieMestre, { motivo: "fim" });
  t("encerrar → encerrado", r.status === 200 && r.json?.desastre?.status === "encerrado", `${r.status} ${r.json?.desastre?.status}`);
  const d1 = desDb(des1.id);
  const dados1 = JSON.parse(d1?.data ?? "{}");
  t("rateio fundo→erário (custo_rateado)", dados1.custo_rateado === true && dados1.custo_rateado_para === "fundo", JSON.stringify(dados1).slice(0, 160));
  t("fundo -50000 / erário +50000", saldo(fundoId()) === 0 && saldo(erarioId()) === erAntes + 50000, `fundo=${saldo(fundoId())} er=${saldo(erarioId())}`);

  sec("DC1-3. resposta em massa + custo pendente + relógio");
  // resposta: disaster ainda ativo? des1 encerrado → cria des2 p/ resposta
  r = await novoDesastre({ territory_id: tCid, tipo: "incendio_floresta", affected_places: [placeId], requestId: "dc1-des-002" });
  const des2 = r.json?.desastre;
  await verbo(des2.id, "ativar");
  const callsAntes = temTabela("emergency_calls") ? q1("select count(*) c from emergency_calls where campaign_id=? and request_id like ?", campId, `desastre:${des2.id}%`)?.c ?? 0 : 0;
  r = await R("POST", `/defesa-civil/desastres/${des2.id}/resposta`, { cookie: cookieMestre, body: {} });
  t("resposta → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const callsDepois = temTabela("emergency_calls") ? q1("select count(*) c from emergency_calls where campaign_id=? and request_id like ?", campId, `desastre:${des2.id}%`)?.c ?? 0 : 0;
  t("emergency_calls desastre criadas (dedupe)", callsDepois === callsAntes + 1, `antes=${callsAntes} depois=${callsDepois}`);
  // resposta de novo → idempotente (não duplica)
  r = await R("POST", `/defesa-civil/desastres/${des2.id}/resposta`, { cookie: cookieMestre, body: {} });
  const calls3 = q1("select count(*) c from emergency_calls where campaign_id=? and request_id like ?", campId, `desastre:${des2.id}%`)?.c ?? 0;
  t("resposta replay não duplica", calls3 === callsDepois, `n=${calls3}`);
  // desastre sem fundos → custo_pendente no encerramento
  r = await novoDesastre({ territory_id: tCid, tipo: "colapso", custo_cents: 999999, requestId: "dc1-des-003" });
  const des3 = r.json?.desastre;
  await verbo(des3.id, "ativar"); await verbo(des3.id, "conter"); await verbo(des3.id, "encerrar");
  const d3 = desDb(des3.id);
  const dados3 = JSON.parse(d3?.data ?? "{}");
  t("sem saldo → custo_pendente (fail-soft)", dados3.custo_pendente === true, JSON.stringify(dados3).slice(0, 140));
  // relógio: fim_mundo_ms vencido → encerrado automático
  const mundo = q1("select acumulado_ms a, segmento_inicio_ms s, vivo v from campaign_relogio_mundo where campaign_id=?", campId);
  const mundoMs = (mundo?.a ?? 0) + (mundo?.v && mundo?.s ? Date.now() - mundo.s : 0);
  r = await novoDesastre({ territory_id: tCid, tipo: "outro", inicio_mundo_ms: mundoMs, fim_mundo_ms: mundoMs + 1000, custo_cents: 0, requestId: "dc1-des-004" });
  const des4 = r.json?.desastre;
  await verbo(des4.id, "ativar");
  const avancar = (horas, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  await avancar(2, "dc1-av-2h");
  const st4 = desDb(des4.id)?.status;
  t("relógio encerra desastre vencido", st4 === "encerrado", `st=${st4}`);
  // eventos
  if (temTabela("civil_registry_events")) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao like 'defesa.%'", campId)?.c ?? 0;
    t("eventos defesa.* emitidos", ev >= 3, `n=${ev}`);
  }

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
