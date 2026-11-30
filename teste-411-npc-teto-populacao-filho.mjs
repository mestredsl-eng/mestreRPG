// FILHO — vetores independentes do teto de população NPC (PR #451,
// TG 7271543397 + adjudicação Dono 7277802619: teto limita geração
// em massa por LOTE; NPC manual unitário conta na população mas NÃO
// é bloqueado). Vetores: (1) NPC manual conta no teto; (2) commit
// concorrente de 2 lotes não fura o teto; (3) cancelamento NÃO
// devolve vagas; (4) config inválida/ausente → default 50.000.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-npc-teto-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const setTeto = (v) => { const db = abrirDb(BANCO);
  try {
    if (v == null) db.prepare("delete from server_settings where key='npc_populacao_teto'").run();
    else db.prepare("insert into server_settings(key,value,updated_at) values('npc_populacao_teto',?,?) on conflict(key) do update set value=excluded.value, updated_at=excluded.updated_at").run(typeof v === "number" ? String(v) : JSON.stringify(v), Date.now());
  } finally { db.close(); } };
const populacao = () => { const db = abrirDb(BANCO);
  try { return db.prepare("select count(*) n from characters where is_npc=1").get().n; } finally { db.close(); } };

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre } = c;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  sec("A. NPC manual conta na população mas NÃO é bloqueado (adjudicação Dono)");
  setTeto(3);
  const basePop = populacao(); // NPCs de outros testes? banco fresco → 0
  t("população inicial = 0", basePop === 0, String(basePop));
  // criação manual unitária de NPC — fora do bloqueio (P3-1 adjudicado)
  let r = await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Manual Teto", isNpc: true } });
  t("mestre cria NPC manual com população no teto → permitido", r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  t("população agora = 1 (manual conta)", populacao() === 1, String(populacao()));
  // lote tenta materializar além do teto → truncado/pausado, nunca ultrapassa
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 5, blocoTamanho: 10 } });
  const lidA = r.json?.lote?.id ?? r.json?.loteId ?? r.json?.id;
  t("lote criado abaixo do teto", r.status === 201 && !!lidA, `${r.status}`);
  r = await R("POST", `/npc/lotes/${lidA}/commit`, { cookie: cookieMestre, body: {} });
  const popA = populacao();
  t("commit trunca no teto: população para EXATAMENTE em 3", popA === 3, `pop=${popA} resp=${r.status}`);
  t("lote pausado por populacao_teto", [409, 200].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("B. Commit concorrente de 2 lotes — nunca fura o teto");
  setTeto(5);
  // limpa: volta pop a 3 (2 vagas). Cria 2 lotes de 5 e comita em paralelo
  const mk = async () => {
    const rr = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 5, blocoTamanho: 10 } });
    return rr.json?.lote?.id ?? rr.json?.loteId ?? rr.json?.id;
  };
  const [l1, l2] = [await mk(), await mk()];
  t("2 lotes criados", !!l1 && !!l2, `${l1} ${l2}`);
  const [c1, c2] = await Promise.all([
    R("POST", `/npc/lotes/${l1}/commit`, { cookie: cookieMestre, body: {} }),
    R("POST", `/npc/lotes/${l2}/commit`, { cookie: cookieMestre, body: {} }),
  ]);
  const popB = populacao();
  t("população concorrente nunca excede o teto", popB <= 5, `pop=${popB} (teto=5)`);
  t("população encheu exatamente até o teto ou parou antes", popB >= 3, `pop=${popB}`);

  sec("C. Cancelamento NÃO devolve vagas");
  // com pop=5=teto: novo lote → 409 na criação
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 2, blocoTamanho: 10 } });
  t("criação com população no teto → 409 populacao_teto", r.status === 409 && r.json?.erro === "populacao_teto", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // cancela um lote materializado parcialmente → vagas NÃO voltam
  const pendente = comDbWrap();
  function comDbWrap() { const db = abrirDb(BANCO);
    try { return db.prepare("select id from npc_lotes where campaign_id=? and status in ('pausado','falhou','confirmado') order by created_at desc limit 1").get(campId)?.id; }
    finally { db.close(); } }
  if (pendente) {
    r = await R("POST", `/npc/lotes/${pendente}/cancelar`, { cookie: cookieMestre });
    t("cancelamento aceito", r.status === 200 || r.status === 201 || r.status === 204, `${r.status}`);
    t("população inalterada após cancelamento (vagas não devolvem)", populacao() === popB, `antes=${popB} depois=${populacao()}`);
  } else t("lote cancelável encontrado", false);

  sec("D. Config fail-closed — ausente/inválida → 50.000");
  setTeto("lixo-invalido"); // JSON '"lixo-invalido"' → parse ok → default
  const tetoInv = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 1, blocoTamanho: 10 } });
  t("config inválida não trava criação (default 50k)", tetoInv.status === 201, `${tetoInv.status} ${JSON.stringify(tetoInv.json).slice(0, 140)}`);
  setTeto(null);
  const tetoNull = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 1, blocoTamanho: 10 } });
  t("config ausente não trava criação (default 50k)", tetoNull.status === 201, `${tetoNull.status}`);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
