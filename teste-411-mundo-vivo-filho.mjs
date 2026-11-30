// 1.1.3 — TDD FILHO: ciclo de vida Mundo Vivo (#411).
// Contrato adjudicado em camadas:
//  - TG `7269851733`: predicado único mundoVivoAtivo p/ processos
//    AUTÔNOMOS (sweep, simulação). Congelar ≠ pausar clock.
//  - TG CHANGES REQUESTED + Dono `7270145872`/`7270733752`: lote NPC é
//    AUTORIA MANUAL do mestre — NÃO é bloqueado por mundoVivoAtivo,
//    nem em preparacao/pausada/concluida. O predicado rege só o que
//    acontece sozinho.
//  - Aceite financeiro: só `imediato` liquida, com gate atômico
//    mundoVivoAtivoNaTx; `data_alvo` nunca no aceite (suspenso até
//    relógio lógico — coberto na suíte de patrocínio).
// Esta suíte guarda a adjudicação "lote = autoria" e a matriz de
// não-gate; vetores financeiros vivem em teste-internet-patrocinio.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-mundo-vivo-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const comDb = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };
const setStatusCamp = (cid, st) => comDb((db) => db.prepare("update campaigns set status=? where id=?").run(st, cid));
const mesaStatus = (cid, st) => comDb((db) => {
  const ex = db.prepare("select id from sessions where campaign_id=? limit 1").get(cid);
  if (ex) db.prepare("update sessions set status=? where id=?").run(st, ex.id);
  else db.prepare("insert into sessions (id,campaign_id,number,status,created_at,updated_at) values (?,?,1,?,?,?)")
    .run(crypto.randomUUID(), cid, st, Date.now(), Date.now());
});
const semMesa = (cid) => comDb((db) => db.prepare("delete from sessions where campaign_id=?").run(cid));
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const mundoAgora = (cid) => comDb((db) => {
  const r = db.prepare("select acumulado_ms a, segmento_inicio_ms s, vivo v from campaign_relogio_mundo where campaign_id=?").get(cid);
  return r ? r.a + (r.v ? Date.now() - (r.s ?? Date.now()) : 0) : 0;
});
const relogioCmds = (cid) => comDb((db) => db.prepare("select count(*) n from relogio_comandos where campaign_id=?").get(cid).n);
const processados = (lid) => comDb((db) => db.prepare("select processados from npc_lotes where id=?").get(lid)?.processados ?? -1);

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre } = c;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  const loteFrescoECommit = async () => {
    const rl = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 4, blocoTamanho: 10 } });
    const lid = rl.json?.lote?.id ?? rl.json?.loteId ?? rl.json?.id;
    if (!lid) return { rc: rl, avancou: false, proc: -1, erro: `POST lote ${rl.status}` };
    const rc = await R("POST", `/npc/lotes/${lid}/commit`, { cookie: cookieMestre, body: {} });
    return { lid, rc, avancou: processados(lid) > 0, proc: processados(lid) };
  };

  sec("A. Adjudicação — lote NPC é AUTORIA MANUAL: avança em qualquer estado");
  // Dono literal: "não colocar mundoVivoAtivo como bloqueio dessa
  // ferramenta". Matriz espera AVANÇO em TODAS as células — regressão
  // seria reintroduzir gate de mundo no commit de lote.
  const matriz = [
    ["preparacao", "ativa"],
    ["andamento", "ativa"],
    ["andamento", "pausada"],
    ["andamento", "encerrada"],
    ["andamento", null],
    ["pausada", "ativa"],
    ["concluida", "ativa"],
    ["arquivada", "ativa"],
  ];
  for (const [stCamp, stMesa] of matriz) {
    setStatusCamp(campId, stCamp);
    if (stMesa === null) semMesa(campId); else mesaStatus(campId, stMesa);
    const { rc, avancou, proc, erro } = await loteFrescoECommit();
    t(`autoria manual ${stCamp}+mesa:${stMesa ?? "nenhuma"} → AVANÇA`,
      avancou === true,
      `${erro ?? `status=${rc.status} proc=${proc} avancou=${avancou}`}`);
  }

  sec("B. Autoria preserva cursor/limiteBlocos — sem catch-up indevido");
  setStatusCamp(campId, "andamento"); mesaStatus(campId, "ativa");
  const rl = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 20, blocoTamanho: 10 } });
  const lid = rl.json?.lote?.id ?? rl.json?.loteId ?? rl.json?.id;
  t("lote multi-bloco criado", !!lid, `${rl.status}`);
  if (lid) {
    const c1 = await R("POST", `/npc/lotes/${lid}/commit`, { cookie: cookieMestre, body: { limiteBlocos: 1 } });
    const p1 = processados(lid);
    t("1º commit processa 1 bloco (proc=10)", p1 === 10, `proc=${p1} status=${c1.status}`);
    const cursor = p1;
    // pausa do MUNDO não congela autoria — mas o lote só avança por
    // comando explícito; sem commit não há avanço (não é catch-up)
    setStatusCamp(campId, "pausada");
    const semCommit = processados(lid);
    t("sem commit → zero avanço passivo (não é processo autônomo)", semCommit === cursor, `proc=${semCommit}`);
    await R("POST", `/npc/lotes/${lid}/commit`, { cookie: cookieMestre, body: { limiteBlocos: 1 } });
    t("commit explícito em mundo pausado → avança do cursor (autoria)", processados(lid) === 20, `proc=${processados(lid)}`);
  }

  sec("C. Observação — autoria em campanha terminal");
  // concluida/arquivada: comando explícito do mestre ainda materializa
  // NPCs (ferramenta de autoria, não simulação). Registrado como
  // comportamento adjudicado — se TG/Dono quiserem gate terminal para
  // autoria, vira contrato novo.
  setStatusCamp(campId, "concluida"); mesaStatus(campId, "ativa");
  const { avancou } = await loteFrescoECommit();
  t("OBS: lote conclui mesmo em campanha concluida (autoria manual)", avancou === true, `avancou=${avancou}`);

  sec("D. Relógio lógico de mundo (contrato TG 7271009273) — vetores FILHO independentes");
  // Transições via API: PATCH /campaigns emite transicaoMundoNaTx e
  // mantém o segmento do relógio coerente (SQL direto não fecha segmento).
  const apiStatus = async (st) => (await R("PATCH", "", { cookie: cookieMestre, body: { status: st } })).status;
  await apiStatus("andamento");
  const cookieJogador = c.jogadores?.jogador1?.cookie;
  const av = (cookie, body) => req(BASE, "POST", `/campaigns/${campId}/relogio/avancar`, { cookie, body });
  // autorização: só mestre avança
  let rv = await av(cookieJogador, { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-j1" });
  t("jogador não avança relógio → 403", rv.status === 403, `${rv.status}`);
  // mundo congelado: relógio não avança nem por comando do mestre
  await apiStatus("pausada");
  rv = await av(cookieMestre, { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-pausa" });
  t("campanha pausada → 409 mundo_inativo", rv.status === 409 && rv.json?.erro === "mundo_inativo", `${rv.status} ${JSON.stringify(rv.json)}`);
  await apiStatus("andamento");
  // teto de segurança: >30 dias de mundo por comando → 400
  rv = await av(cookieMestre, { tipo: "periodo", periodo: { dias: 40 }, comandoId: "filho-teto" });
  t("acima do teto 30 dias → 400", rv.status === 400, `${rv.status}`);
  // avanço válido: salto exato e resposta com mundoAnterior/mundoNovo
  const cmdsAntes = relogioCmds(campId);
  const mundoAntes = mundoAgora(campId);
  rv = await av(cookieMestre, { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-cmd-1" });
  const av1 = rv.json;
  t("avanço 1h → 200 com mundoDepois > mundoAntes", rv.status === 200 && av1?.mundoDepois > av1?.mundoAntes, `${rv.status} ${JSON.stringify(av1)}`);
  t("salto = exatamente +1h de mundo", av1 && av1.mundoDepois - av1.mundoAntes === 3600_000 && av1.duracaoMs === 3600_000, JSON.stringify(av1));
  t("comando gravado em relogio_comandos", relogioCmds(campId) === cmdsAntes + 1, `cmds=${relogioCmds(campId)}`);
  // replay: mesmo comandoId devolve o resultado gravado, sem novo comando
  rv = await av(cookieMestre, { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-cmd-1" });
  t("replay comandoId → resultado gravado + replay=true", rv.status === 200 && rv.json?.replay === true && rv.json?.mundoDepois === av1?.mundoDepois, `${rv.status} ${JSON.stringify(rv.json)}`);
  t("replay não duplica comando", relogioCmds(campId) === cmdsAntes + 1, `cmds=${relogioCmds(campId)}`);
  // relógio para quando o mundo congela: pausa → delta ~0
  await apiStatus("pausada");
  await dormir(1500);
  const m1 = mundoAgora(campId);
  await dormir(1200);
  t("campanha pausada → relógio parado (delta ~0)", Math.abs(mundoAgora(campId) - m1) < 500, `delta=${mundoAgora(campId) - m1}`);
  await apiStatus("andamento");
  void mundoAntes;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
