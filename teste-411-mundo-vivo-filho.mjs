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
  setStatusCamp(campId, "andamento");
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
