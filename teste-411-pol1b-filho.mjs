// Sonda FILHO — POL-1B (#568): vetores de elegibilidade de incidente
// não cobertos pela suíte do PAI (teste-522-pol-1b):
//  A) gravidade 'leve' → memória sim, denúncia NÃO;
//  B) incidente 'resolvido' / abertoMundoMs no futuro / tipo fora de
//     TIPOS_INCIDENTE → ignorados;
//  C) NPC morto testemunha (memória) mas não denuncia;
//  D) STARVAÇÃO: o picker escolhe o incidente aberto mais antigo sem
//     denúncia; 'leve' nunca gera denúncia → pode abafar incidentes
//     posteriores para sempre (memória do moderado nunca chega).
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-pol1b-filho");
const BANCO = `${DIR}/banco`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const exec = (sql, ...a) => { const db = abrirDb(BANCO); try { return db.prepare(sql).run(...a); } finally { db.close(); } };
const q1 = (sql, ...a) => { const db = abrirDb(BANCO); try { return db.prepare(sql).get(...a); } finally { db.close(); } };
const qa = (sql, ...a) => { const db = abrirDb(BANCO); try { return db.prepare(sql).all(...a); } finally { db.close(); } };

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j: "pol1b_filho" } });
  const cid = c.campId, M = c.cookieMestre;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  await ativarMundoVivo(BASE, M, cid);
  const agora = Date.now();

  sec("Setup — dois locais, três NPCs, incidentes via SQL");
  const localA = crypto.randomUUID(); // só moderado elegível
  const localB = crypto.randomUUID(); // leve antigo + moderado novo (starvation)
  for (const [id, nome] of [[localA, "Praca A"], [localB, "Praca B"]]) {
    exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
      id, cid, nome, "estrada", "livre", "{}", 0, agora, agora);
  }
  const mkNpc = (nome, placeId, dataExtra = {}) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at)
          values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, c.membMestre, null, nome, JSON.stringify(dataExtra), "{}", "aprovada", 1, placeId, agora, agora);
    exec(`insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)`,
      crypto.randomUUID(), id, "Smartphone", 1, JSON.stringify({ regra: { kind: "item", key: "smartphone_basico_de_uso_diario" } }), agora, agora);
    return id;
  };
  const npcViva = mkNpc("Viva A", localA);
  const npcMorto = mkNpc("Morta A", localA, { __morte: [{ em: new Date().toISOString(), causa: "teste FILHO" }] });
  const npcB = mkNpc("Viva B", localB);

  const rel = q1(`select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?`, cid);
  const mundoMs = (rel?.acumulado_ms ?? 0) + (rel?.vivo && rel?.segmento_inicio_ms != null ? Math.max(0, Date.now() - rel.segmento_inicio_ms) : 0);
  const mkInc = (placeId, tipo, status, gravidade, abertoMs) => {
    const id = crypto.randomUUID();
    exec(`insert into incidents (id,campaign_id,place_id,character_id,tipo,status,gravidade,descricao,custos,aberto_mundo_ms,data,created_at,updated_at)
          values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, placeId, null, tipo, status, gravidade, "desc", "{}", abertoMs, "{}", agora, agora);
    return id;
  };
  // Local A: moderado elegível + três inelegíveis.
  const incModA = mkInc(localA, "perturbacao", "reportado", "moderada", mundoMs - 4000);
  const incResolvido = mkInc(localA, "vandalismo", "resolvido", "grave", mundoMs - 5000);
  const incFuturo = mkInc(localA, "roubo", "reportado", "grave", mundoMs + 999999);
  const incTipoRuim = mkInc(localA, "tipo_inexistente", "reportado", "grave", mundoMs - 6000);
  // Local B: leve MAIS ANTIGO + moderado mais novo.
  const incLeveB = mkInc(localB, "assalto", "reportado", "leve", mundoMs - 9000);
  const incModB = mkInc(localB, "vandalismo", "reportado", "moderada", mundoMs - 1000);

  sec("Tick 1 — elegibilidade e gravidade");
  const av = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-pol1b-av1" } });
  t("tick executou", av.status === 200 && !!av.json?.npcSim, `${av.status}`);

  const mems = (npc, inc) => q1(`select count(*) n from npc_memoria where campaign_id=? and character_id=? and fonte_id=?`, cid, npc, inc)?.n ?? 0;
  const dens = (npc) => qa(`select count(*) n from denuncias where campaign_id=? and character_id=? and origem_tipo='npc'`, cid, npc)?.[0]?.n ?? 0;

  sec("B/C/D — inelegíveis ignorados (local A)");
  t("resolvido/futuro/tipo inválido sem memória p/ nenhum NPC",
    mems(npcViva, incResolvido) === 0 && mems(npcMorto, incResolvido) === 0
    && mems(npcViva, incFuturo) === 0 && mems(npcViva, incTipoRuim) === 0);

  sec("E — NPC morto não participa (local A)");
  // __morte vigente ⇒ simulação não processa o NPC: nem memória nem
  // denúncia. O gate 'incapacitado' da lib cobre hp<=0/colapso/vitalidade
  // sem epoch de morte — NPC morto de verdade nem chega lá.
  t("E-1 morto sem memória do moderado", mems(npcMorto, incModA) === 0, `n=${mems(npcMorto, incModA)}`);
  t("E-2 morto NÃO denunciou", dens(npcMorto) === 0, `n=${dens(npcMorto)}`);
  t("E-3 viva denunciou o moderado", dens(npcViva) === 1, `n=${dens(npcViva)}`);
  const den = q1(`select relato,tipo_ocorrencia,anonima from denuncias where campaign_id=? and character_id=? and origem_tipo='npc'`, cid, npcViva);
  t("E-4 denúncia anônima do tipo do incidente", !!den && den.anonima === 1 && den.tipo_ocorrencia === "perturbacao",
    JSON.stringify(den).slice(0, 160));

  sec("A/F — leve: memória sim, denúncia não (local B)");
  t("A-1 leve gerou memória", mems(npcB, incLeveB) >= 1, `n=${mems(npcB, incLeveB)}`);
  sec("D — starvation: leve antigo abafa moderado novo?");
  t("D-1 tick1: moderado de B ainda sem memória (leve é o mais antigo)", mems(npcB, incModB) === 0, `n=${mems(npcB, incModB)}`);
  t("D-2 tick1: sem denúncia em B", dens(npcB) === 0, `n=${dens(npcB)}`);

  sec("Tick 2 — fila avança após memória (fix d2850cbc)");
  const av2 = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-pol1b-av2" } });
  t("tick2 ok", av2.status === 200, `${av2.status}`);
  t("F-1 leve não duplicou memória", mems(npcB, incLeveB) === 1, `n=${mems(npcB, incLeveB)}`);
  // FIX: memória adquirida tira o incidente da fila — moderado avança.
  t("D-3 tick2: moderado de B ganhou memória (fila avançou)", mems(npcB, incModB) >= 1, `n=${mems(npcB, incModB)}`);
  const denB = q1(`select tipo_ocorrencia,anonima,status from denuncias where campaign_id=? and character_id=? and origem_tipo='npc'`, cid, npcB);
  t("D-4 tick2: moderado de B denunciado anônimo", !!denB && denB.anonima === 1 && denB.tipo_ocorrencia === "vandalismo",
    JSON.stringify(denB).slice(0, 160));
  t("F-2 denúncia de A não duplicou", dens(npcViva) === 1, `n=${dens(npcViva)}`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
