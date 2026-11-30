// 1.1.3 — TDD FILHO: ciclo de vida Mundo Vivo (#411).
// Contrato TG `7269851733` (veredito Dono `7269631131`):
//   mundoVivoAtivo = campaigns.status='andamento' ∧ ∃ sessions.status='ativa'
//   ∧ processo ligado. Congelar ≠ pausar clock; sem catch-up; terminal
//   (concluida/arquivada) nunca revive; fail-closed em dados ambíguos.
// Vetor observável: retomada de npc_lotes — lote `processando` não avança
// sem mundo ativo; cada célula da matriz usa lote FRESCO (lote drenado
// mediria terminal, não o gate).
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

  // lote fresco por tentativa: commit único mede o gate, não o dreno
  const loteFrescoECommit = async () => {
    const rl = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 4, blocoTamanho: 10 } });
    const lid = rl.json?.lote?.id ?? rl.json?.loteId ?? rl.json?.id;
    // criação do lote também é escrita de mundo — rejeição aqui já é
    // fail-closed válido; retorno carrega o status do request que falhou
    if (!lid) return { rc: rl, avancou: false, proc: -1, erro: `POST lote ${rl.status}` };
    const rc = await R("POST", `/npc/lotes/${lid}/commit`, { cookie: cookieMestre, body: {} });
    return { lid, rc, avancou: processados(lid) > 0, proc: processados(lid) };
  };

  sec("A. Matriz mundoVivoAtivo × 1º avanço de lote NPC");
  const matriz = [
    ["preparacao", "ativa", false],
    ["andamento", "ativa", true],
    ["andamento", "pausada", false],
    ["andamento", "encerrada", false],
    ["andamento", null, false],
    ["pausada", "ativa", false],
    ["concluida", "ativa", false],
    ["arquivada", "ativa", false],
  ];
  for (const [stCamp, stMesa, esperadoAvanca] of matriz) {
    setStatusCamp(campId, stCamp);
    if (stMesa === null) semMesa(campId); else mesaStatus(campId, stMesa);
    const { rc, avancou, proc, erro } = await loteFrescoECommit();
    t(`matriz ${stCamp}+mesa:${stMesa ?? "nenhuma"} → ${esperadoAvanca ? "AVANÇA" : "CONGELA"}`,
      avancou === esperadoAvanca,
      `${erro ?? `status=${rc.status} proc=${proc} avancou=${avancou}`} esperado=${esperadoAvanca}`);
  }

  sec("B. TDD — congelamento sem catch-up e retomada do cursor");
  setStatusCamp(campId, "andamento"); mesaStatus(campId, "ativa");
  // lote com 2 blocos: commit limitado a 1 bloco/request (limiteBlocos é
  // parâmetro do COMMIT, não do create)
  const rl = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 20, blocoTamanho: 10 } });
  const lid = rl.json?.lote?.id ?? rl.json?.loteId ?? rl.json?.id;
  t("lote multi-bloco criado", !!lid, `${rl.status} ${JSON.stringify(rl.json ?? {}).slice(0, 140)}`);
  const commit1 = () => R("POST", `/npc/lotes/${lid}/commit`, { cookie: cookieMestre, body: { limiteBlocos: 1 } });
  if (lid) {
    const c1 = await commit1();
    const p1 = processados(lid);
    t("mundo ativo: 1º commit processa 1 bloco (proc=10)", p1 === 10, `proc=${p1} status=${c1.status} ${JSON.stringify(c1.json ?? {}).slice(0, 100)}`);
    const cursor = p1;
    setStatusCamp(campId, "pausada");
    await commit1();
    t("campanha pausada: commit NÃO avança (sem catch-up)", processados(lid) === cursor, `proc=${processados(lid)}`);
    setStatusCamp(campId, "andamento");
    await commit1();
    const p3 = processados(lid);
    t("retomada: avança do cursor congelado (proc=20)", p3 === 20, `cursor=${cursor} proc=${p3}`);
  }

  sec("C. TDD — status terminal: erro explícito fail-closed");
  for (const st of ["concluida", "arquivada"]) {
    setStatusCamp(campId, st); mesaStatus(campId, "ativa");
    const { rc, avancou, proc, erro } = await loteFrescoECommit();
    const corpo = JSON.stringify(rc?.json ?? {});
    t(`${st}: lote NÃO avança`, !avancou, `proc=${proc} ${corpo.slice(0, 100)}`);
    t(`${st}: resposta fail-closed (4xx ou flag mundo)`,
      (rc && rc.status >= 400) || /mundo|encerrad|inativ/i.test(corpo),
      `status=${rc?.status} corpo=${corpo.slice(0, 120)}`);
  }
  setStatusCamp(campId, "andamento");
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
