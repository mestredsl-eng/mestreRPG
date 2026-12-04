// Smoke #286 — Combate C1 (contrato TG 7403336502):
//  A) criação pelo mestre — iniciativa persistida (cálculo canônico),
//     ordem/atual/rodada, idempotência requestId, evento civil;
//  B) leitura — jogador sem `data` (espaço do mestre), mestre com;
//  C) criação por jogador — só encontro do qual participa, sem outros
//     jogadores; NPC inválido/jogador inválido/duplicado → 422;
//  D) cursor de turno — avancar/voltar/definir, wrap → rodada;
//  E) re-rolagem de iniciativa — mestre, zera cursor, replay;
//  F) encerramento — idempotente, bloqueia turno/re-rolagem.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-combate-c1");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "dono_a", j2: "vizinho", j3: "terceiro" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();

  // NPC visível aprovado (mesmos critérios da iniciativa da mesa).
  const charNpc = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    charNpc, campId, cenario.membMestre, null, "NPC Guarda",
    JSON.stringify({ __npcVisivel: { visivel: true } }), "{}", "aprovada", 1, agora, agora);
  // NPC rascunho/invisível — não pode entrar em encontro.
  const charNpcOculto = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    charNpcOculto, campId, cenario.membMestre, null, "NPC Rascunho",
    "{}", "{}", "aprovada", 1, agora, agora);

  sec("A — criação pelo mestre + iniciativa persistida");
  let r = await R("POST", "/encontros", { cookie: mestre, body: {
    nome: "Emboscada no beco", local: "Beco da Sé",
    participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "jogador", membershipId: j2.membershipId },
      { tipo: "npc", characterId: charNpc },
    ],
    dados: 2, requestId: "enc-create-1",
    data: { cobertura: [{ atorId: "mestre", motivo: "teto baixo" }] },
  } });
  t("A-1 POST /encontros → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const enc = r.json?.encontro;
  t("A-2 estado ativo rodada 1 atual 0", enc?.estado === "ativo" && enc?.rodada === 1 && enc?.atual === 0, JSON.stringify({ e: enc?.estado, r: enc?.rodada, a: enc?.atual }));
  const ini = enc?.iniciativa ?? [];
  t("A-3 iniciativa com 3 resultados ordenados desc", ini.length === 3
    && ini[0].total >= ini[1].total && ini[1].total >= ini[2].total
    && ini.every((p) => Array.isArray(p.dados) && p.dados.length === 2 && p.dados.every((d) => d >= 1 && d <= 20)),
    JSON.stringify(ini).slice(0, 200));
  t("A-4 ordem = atorIds da iniciativa", JSON.stringify(enc?.ordem) === JSON.stringify(ini.map((p) => p.atorId)));
  t("A-5 participantes resolvidos (nomes)", (enc?.participantes ?? []).some((p) => p.atorId === `npc:${charNpc}` && p.nome === "NPC Guarda")
    && (enc?.participantes ?? []).some((p) => p.tipo === "jogador" && p.refId === j1.membershipId));
  t("A-6 evento civil combate.encontro", !!q1("select id from civil_registry_events where acao='combate.encontro' and entidade_id=?", enc?.id));
  t("A-7 audit combate.encontro_criado", !!q1("select id from audit_logs where action='combate.encontro_criado' and campaign_id=?", campId));
  // replay + divergência
  r = await R("POST", "/encontros", { cookie: mestre, body: {
    nome: "Emboscada no beco", local: "Beco da Sé",
    participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "jogador", membershipId: j2.membershipId },
      { tipo: "npc", characterId: charNpc },
    ], dados: 2, requestId: "enc-create-1",
    data: { cobertura: [{ atorId: "mestre", motivo: "teto baixo" }] },
  } });
  t("A-8 replay requestId → 200 mesmo id", r.status === 200 && r.json?.replay === true && r.json?.encontro?.id === enc?.id, `${r.status}`);
  t("A-9 requestId divergente → 409", (await R("POST", "/encontros", { cookie: mestre, body: {
    nome: "Outro", participantes: [{ tipo: "jogador", membershipId: j1.membershipId }], requestId: "enc-create-1" } })).status === 409);
  t("A-10 só 1 encontro no banco", q1("select count(*) n from combat_encounters where campaign_id=?", campId)?.n === 1);

  sec("B — leitura e privacidade do data");
  r = await R("GET", "/encontros", { cookie: j1.cookie });
  t("B-1 GET lista como jogador → 200", r.status === 200 && r.json?.encontros?.length === 1, `${r.status}`);
  r = await R("GET", `/encontros/${enc.id}`, { cookie: j1.cookie });
  t("B-2 GET detalhe jogador → sem data", r.status === 200 && r.json?.encontro && !("data" in r.json.encontro), JSON.stringify(Object.keys(r.json?.encontro ?? {})));
  r = await R("GET", `/encontros/${enc.id}`, { cookie: mestre });
  t("B-3 GET detalhe mestre → com data", r.status === 200 && r.json?.encontro?.data?.cobertura?.length === 1);
  t("B-4 iniciativa persiste após releitura", JSON.stringify(r.json?.encontro?.ordem) === JSON.stringify(enc.ordem));
  t("B-5 encontro de outra campanha → 404", (await R("GET", "/encontros/enc-fake", { cookie: mestre })).status === 404);

  sec("C — criação por jogador (autorização)");
  r = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    nome: "Treino solo", participantes: [{ tipo: "jogador", membershipId: j1.membershipId }] } });
  t("C-1 jogador cria encontro só seu → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const encSolo = r.json?.encontro;
  r = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    nome: "Puxadinho", participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "jogador", membershipId: j2.membershipId }] } });
  t("C-2 jogador não inclui outro jogador → 403", r.status === 403, `${r.status}`);
  r = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    nome: "Sem mim", participantes: [{ tipo: "jogador", membershipId: j2.membershipId }] } });
  t("C-3 jogador sem participar → 403", r.status === 403, `${r.status}`);
  r = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    nome: "Com NPC", participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "npc", characterId: charNpc }] } });
  t("C-4 jogador + NPC próprio → 201", r.status === 201, `${r.status}`);
  r = await R("POST", "/encontros", { cookie: mestre, body: {
    participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "npc", characterId: charNpcOculto }] } });
  t("C-5 NPC sem ficha visível → 422", r.status === 422 && r.json?.erro === "npc_invalido", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", "/encontros", { cookie: mestre, body: {
    participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "jogador", membershipId: j1.membershipId }] } });
  t("C-6 participante duplicado → 422", r.status === 422 && r.json?.erro === "participante_duplicado", `${r.status}`);
  r = await R("POST", "/encontros", { cookie: mestre, body: {
    participantes: [{ tipo: "jogador", membershipId: "mem-fake" }] } });
  t("C-7 jogador inexistente → 422", r.status === 422 && r.json?.erro === "jogador_invalido", `${r.status}`);
  r = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    participantes: [{ tipo: "jogador", membershipId: j3.membershipId }] } });
  t("C-8 jogador tentando ser outro → 403", r.status === 403, `${r.status}`);
  // mutações de turno/iniciativa/encerrar são mestre-only
  t("C-9 jogador não avança turno → 403", (await R("POST", `/encontros/${enc.id}/turno`, { cookie: j1.cookie, body: { acao: "avancar" } })).status === 403);
  t("C-10 jogador não encerra → 403", (await R("POST", `/encontros/${enc.id}/encerrar`, { cookie: j1.cookie, body: {} })).status === 403);

  sec("D — cursor de turno e rodadas");
  // enc tem 3 participantes, atual=0
  r = await R("POST", `/encontros/${enc.id}/turno`, { cookie: mestre, body: { acao: "avancar" } });
  t("D-1 avancar → atual 1 rodada 1", r.json?.encontro?.atual === 1 && r.json?.encontro?.rodada === 1, JSON.stringify(r.json?.encontro && { a: r.json.encontro.atual, r: r.json.encontro.rodada }));
  r = await R("POST", `/encontros/${enc.id}/turno`, { cookie: mestre, body: { acao: "avancar" } });
  t("D-2 avancar → atual 2", r.json?.encontro?.atual === 2);
  r = await R("POST", `/encontros/${enc.id}/turno`, { cookie: mestre, body: { acao: "avancar" } });
  t("D-3 wrap → atual 0 rodada 2", r.json?.encontro?.atual === 0 && r.json?.encontro?.rodada === 2, JSON.stringify({ a: r.json?.encontro?.atual, r: r.json?.encontro?.rodada }));
  r = await R("POST", `/encontros/${enc.id}/turno`, { cookie: mestre, body: { acao: "voltar" } });
  t("D-4 voltar wrap → atual 2 rodada 1", r.json?.encontro?.atual === 2 && r.json?.encontro?.rodada === 1, JSON.stringify({ a: r.json?.encontro?.atual, r: r.json?.encontro?.rodada }));
  r = await R("POST", `/encontros/${enc.id}/turno`, { cookie: mestre, body: { acao: "definir", indice: 1 } });
  t("D-5 definir índice 1", r.json?.encontro?.atual === 1 && r.json?.encontro?.rodada === 1);
  t("D-6 índice inválido → 422", (await R("POST", `/encontros/${enc.id}/turno`, { cookie: mestre, body: { acao: "definir", indice: 9 } })).status === 422);
  t("D-7 audit combate.turno", !!q1("select id from audit_logs where action='combate.turno' and campaign_id=?", campId));

  sec("E — re-rolagem de iniciativa");
  const ordemAntes = enc.ordem;
  r = await R("POST", `/encontros/${enc.id}/iniciativa`, { cookie: mestre, body: { dados: 3, requestId: "enc-reroll-1" } });
  t("E-1 re-roll → 200 rodada 1 atual 0", r.status === 200 && r.json?.encontro?.rodada === 1 && r.json?.encontro?.atual === 0, `${r.status}`);
  const ini2 = r.json?.encontro?.iniciativa ?? [];
  t("E-2 novos dados têm 3 faces cada", ini2.length === 3 && ini2.every((p) => p.dados.length === 3));
  t("E-3 evento civil combate.iniciativa", !!q1("select id from civil_registry_events where acao='combate.iniciativa' and entidade_id=?", enc.id));
  r = await R("POST", `/encontros/${enc.id}/iniciativa`, { cookie: mestre, body: { dados: 3, requestId: "enc-reroll-1" } });
  t("E-4 replay re-roll → replay:true", r.status === 200 && r.json?.replay === true, `${r.status}`);
  t("E-5 ordem pode ter mudado ou não — mas é snapshot válido", Array.isArray(r.json?.encontro?.ordem) && r.json.encontro.ordem.length === 3);
  void ordemAntes;

  sec("F — encerramento");
  r = await R("POST", `/encontros/${enc.id}/encerrar`, { cookie: mestre, body: { requestId: "enc-fim-1" } });
  t("F-1 encerrar → estado encerrado", r.status === 200 && r.json?.encontro?.estado === "encerrado", `${r.status}`);
  t("F-2 evento civil combate.encerrado", !!q1("select id from civil_registry_events where acao='combate.encerrado' and entidade_id=?", enc.id));
  r = await R("POST", `/encontros/${enc.id}/encerrar`, { cookie: mestre, body: { requestId: "enc-fim-1" } });
  t("F-3 replay encerrar → replay:true", r.status === 200 && r.json?.replay === true, `${r.status}`);
  t("F-4 encerrar requestId divergente → 409", (await R("POST", `/encontros/${enc.id}/encerrar`, { cookie: mestre, body: { requestId: "enc-fim-2" } })).status === 409);
  t("F-5 turno em encerrado → 409", (await R("POST", `/encontros/${enc.id}/turno`, { cookie: mestre, body: { acao: "avancar" } })).status === 409);
  t("F-6 re-rolagem em encerrado → 409", (await R("POST", `/encontros/${enc.id}/iniciativa`, { cookie: mestre, body: {} })).status === 409);
  // encontros independentes: o solo do C-1 continua ativo
  r = await R("GET", `/encontros/${encSolo.id}`, { cookie: mestre });
  t("F-7 encontro independente segue ativo", r.json?.encontro?.estado === "ativo" && r.json?.encontro?.rodada === 1);

  sec("G — bordas");
  r = await R("POST", "/encontros", { cookie: mestre, body: { participantes: [] } });
  t("G-1 sem participantes → 400", r.status === 400, `${r.status}`);
  r = await R("POST", "/encontros", { cookie: mestre, body: {
    participantes: [{ tipo: "jogador", membershipId: j1.membershipId }], dados: 11 } });
  t("G-2 dados fora do intervalo → 400", r.status === 400, `${r.status}`);
  r = await R("POST", "/encontros", { cookie: mestre, body: {
    participantes: [{ tipo: "jogador", membershipId: j1.membershipId }], campoExtra: 1 } });
  t("G-3 campo desconhecido → 400 (strict)", r.status === 400, `${r.status}`);

} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
