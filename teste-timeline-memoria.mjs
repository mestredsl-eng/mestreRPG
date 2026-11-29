// 1.1.3 (#411) — campaign_timeline + npc_memoria, menor fatia
// integrada (contrato TG tg-411-timeline-memoria, Dono 7258124564).
// Vetores: projeção na mesma tx do evento civil, UNIQUE idempotente,
// memória 'participou' só do sujeito NPC aprovado, zero memória para
// PJ, 403 não-mestre na rota de memória, IDOR cross-campaign 404,
// freeze offline (restart não gera nada) e backfill idempotente.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("timeline-memoria");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const contagens = () => comDb(BANCO, (db) => ({
  timeline: db.prepare("select count(*) n from campaign_timeline").get().n,
  memoria: db.prepare("select count(*) n from npc_memoria").get().n,
}));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  sec("Evento civil → projeção campaign_timeline");
  const pj1 = novoPersonagem(j1.membershipId, "Civil Timeline");
  let r = await R("POST", "/civil", {
    cookie: j1.cookie,
    body: { characterId: pj1, nomeCivil: "Pessoa Timeline", dataNascimento: "1990-05-10" },
  });
  t("jogador auto-declara registro civil → 201 pendente", r.status === 201 && r.json?.registro?.situacao === "registro_pendente", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const civilId = r.json?.registro?.id;

  r = await R("GET", `/timeline?entidadeId=${civilId}`, { cookie: cookieMestre });
  t("GET /timeline mestre → projeção com fonte resolvida", r.status === 200 && Array.isArray(r.json?.itens), `${r.status}`);
  const item = r.json?.itens?.find((i) => i.entidadeId === civilId);
  t("linha projetada: fonte civil_registry_event + acao civil.criar", !!item && item.fonteTipo === "civil_registry_event" && item.fonte?.acao === "civil.criar", JSON.stringify(item).slice(0, 200));
  t("statusCanonico=confirmado, visibilidade=publica, tempoMundo NULL", !!item && item.statusCanonico === "confirmado" && item.visibilidade === "publica" && item.tempoMundo === null, JSON.stringify(item).slice(0, 200));

  const tlDb = comDb(BANCO, (db) => db.prepare(
    "select fonte_tipo, fonte_id, status_canonico, visibilidade from campaign_timeline where campaign_id=? and entidade_id=?",
  ).all(campId, civilId));
  t("DB: exatamente 1 projeção para o evento civil", tlDb.length === 1 && tlDb[0].fonte_tipo === "civil_registry_event", JSON.stringify(tlDb));

  r = await R("GET", "/timeline", { cookie: j1.cookie });
  t("jogador GET /timeline vê eventos públicos", r.status === 200 && r.json?.itens?.some((i) => i.entidadeId === civilId), `${r.status}`);

  // UNIQUE(campaignId,fonteTipo,fonteId) — constraint real no banco
  const w = abrirDb(BANCO);
  let dup;
  try {
    w.prepare("insert into campaign_timeline (id,campaign_id,fonte_tipo,fonte_id,status_canonico,visibilidade,created_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "civil_registry_event", tlDb[0].fonte_id, "confirmado", "publica", Date.now());
    dup = "inseriu";
  } catch (e) { dup = String(e.message); } finally { w.close(); }
  t("UNIQUE fonte → duplicata rejeitada pelo banco", dup !== "inseriu" && dup.includes("UNIQUE"), dup);

  sec("Memória NPC — só o sujeito do ato, canal participou");
  // Lote de 2 NPCs → commit materializa personagem + civil.criar
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", requestId: "tl-lote-1" } });
  t("lote NPC criado → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const loteId = r.json?.lote?.id;
  r = await R("POST", `/npc/lotes/${loteId}/commit`, { cookie: cookieMestre });
  t("commit → concluido", r.status === 200 && r.json?.concluido === true, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  const nps = comDb(BANCO, (db) => db.prepare(
    "select character_id from npc_lote_itens where lote_id=? and status_item='materializado'",
  ).all(loteId).map((x) => x.character_id));
  t("2 NPCs materializados com character_id", nps.length === 2 && nps.every(Boolean), JSON.stringify(nps));

  for (const [i, charId] of nps.entries()) {
    r = await R("GET", `/npcs/${charId}/memoria`, { cookie: cookieMestre });
    t(`NPC ${i + 1}: memória 'participou' certeza apontando civil.criar`,
      r.status === 200 && r.json?.memoria?.length >= 1 &&
      r.json.memoria.every((m) => m.canal === "participou" && m.confianca === "certeza" && m.fonteTipo === "civil_registry_event" && m.desatualizadoEm === null),
      JSON.stringify(r.json).slice(0, 220));
    const ev = comDb(BANCO, (db) => db.prepare(
      "select id, created_at from civil_registry_events where campaign_id=? and character_id=? and acao='civil.criar'",
    ).get(campId, charId));
    const mem = r.json?.memoria?.[0];
    t(`NPC ${i + 1}: adquiridoEm = createdAt do evento-fonte (sem catch-up)`,
      !!ev && !!mem && new Date(mem.adquiridoEm).getTime() === new Date(ev.created_at).getTime(),
      `mem=${mem?.adquiridoEm} ev=${ev?.created_at}`);
  }

  // PJ comum NÃO tem memória; NPC não envolvido também não
  r = await R("GET", `/npcs/${pj1}/memoria`, { cookie: cookieMestre });
  t("PJ titular de civil.criar → memória vazia (não é NPC)", r.status === 200 && r.json?.memoria?.length === 0, JSON.stringify(r.json).slice(0, 160));
  const memPjDb = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_memoria where campaign_id=? and character_id=?").get(campId, pj1).n);
  t("DB confirma: zero linhas npc_memoria para o PJ", memPjDb === 0, String(memPjDb));

  r = await R("GET", `/npcs/${nps[0]}/memoria`, { cookie: j1.cookie });
  t("jogador GET memória NPC → 403 (ferramenta do mestre)", r.status === 403, String(r.status));

  sec("Isolamento cross-campaign (IDOR 404/empty)");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B" } });
  const camp2Id = camp2.json?.campanha?.id;
  t("segunda campanha criada", !!camp2Id, JSON.stringify(camp2.json).slice(0, 120));
  let r2 = await req(BASE, "GET", `/campaigns/${camp2Id}/timeline`, { cookie: cookieMestre });
  t("timeline da campanha B vazia (sem vazar A)", r2.status === 200 && r2.json?.itens?.length === 0, `${r2.status} ${JSON.stringify(r2.json).slice(0, 120)}`);
  r2 = await req(BASE, "GET", `/campaigns/${camp2Id}/npcs/${nps[0]}/memoria`, { cookie: cookieMestre });
  t("memória do NPC de A consultada em B → 404 uniforme", r2.status === 404, String(r2.status));
  r2 = await req(BASE, "GET", `/campaigns/${campId}/npcs/${crypto.randomUUID()}/memoria`, { cookie: cookieMestre });
  t("characterId inexistente → 404", r2.status === 404, String(r2.status));

  sec("Freeze offline — restart não gera timeline/memória");
  const antesRestart = contagens();
  await encerrarServidor(proc);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const depoisRestart = contagens();
  t("restart: contagens idênticas (mundo congelado, sem catch-up)",
    antesRestart.timeline === depoisRestart.timeline && antesRestart.memoria === depoisRestart.memoria,
    JSON.stringify({ antesRestart, depoisRestart }));
  await encerrarServidor(proc);

  sec("Backfill idempotente (script one-shot, nunca em boot)");
  process.env.MESTRE_BANCO = BANCO;
  const tl = await import("./servidor/dist/lib/timeline.js");
  const { fecharBanco } = await import("./servidor/dist/db/index.js");
  // apaga 1 projeção para provar que o backfill a reconstrói
  const vitima = comDb(BANCO, (db) => db.prepare(
    "select id from campaign_timeline where campaign_id=? limit 1",
  ).get(campId).id);
  const w2 = abrirDb(BANCO);
  try { w2.prepare("delete from campaign_timeline where id=?").run(vitima); } finally { w2.close(); }
  const b1 = tl.backfillTimelineCivil();
  const pos1 = contagens();
  t("backfill reconstrói projeção apagada", pos1.timeline === antesRestart.timeline, JSON.stringify({ pos1, antesRestart }));
  t("backfill reporta projetados = total de eventos civis", b1.projetados === comDb(BANCO, (db) => db.prepare("select count(*) n from civil_registry_events").get().n), JSON.stringify(b1));
  const b2 = tl.backfillTimelineCivil();
  const pos2 = contagens();
  t("reexecução do backfill não duplica nada", pos2.timeline === pos1.timeline && pos2.memoria === pos1.memoria, JSON.stringify({ pos1, pos2 }));
  fecharBanco();
} catch (e) {
  fail++;
  console.log("  FALHOU exceção", e);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
