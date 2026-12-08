// Sonda FILHO N-MAPA-1 (#543): vetores além da suíte do PAI —
// isolamento entre DOIS jogadores no mesmo alcance, self nunca nas
// listas, campos sensíveis ausentes, vizinhos malformados/duplicados,
// status variantes (reaberta visível? bloqueada não), lote misto.
import crypto from "node:crypto";
import { join } from "node:path";
import { dirTeste, prepararBanco, encerrarServidor, limparDir } from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-nmapa1-filho");
const BANCO = `${DIR}/teste.db`;
await prepararBanco(BANCO);

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_STATE_DIR = join(DIR, "state");
process.env.MESTRE_BACKUPS = join(DIR, "backups");
const { getDb } = await import("./servidor/dist/db/index.js");
const { alcancePerceptivelDe, entidadesVisiveisNaTx, projecaoVisivelNaTx } =
  await import("./servidor/dist/lib/percepcao.js");
const db = getDb();
const exec = (q, ...a) => db.$client.prepare(q).run(...a);
const agora = Date.now();
const cid = crypto.randomUUID();
const uid = crypto.randomUUID();
const mid = crypto.randomUUID();

sec("Setup");
exec(`insert into users (id,username,password_hash,is_admin,status,preferences,created_at,updated_at) values (?,?,?,0,'ativo','{}',?,?)`, uid, "mestre_f", "x", agora, agora);
exec(`insert into campaigns (id,name,owner_id,status,settings,created_at,updated_at) values (?,?,?,'andamento','{}',?,?)`, cid, "Camp Mapa FILHO", uid, agora, agora);
exec(`insert into memberships (id,campaign_id,user_id,role,status,created_at,updated_at) values (?,?,?,'mestre','ativo',?,?)`, mid, cid, uid, agora, agora);

const placeA = crypto.randomUUID(), placeB = crypto.randomUUID(), placeD = crypto.randomUUID();
// A→B e A→D; B→nada; D→B (B e D se veem mutuamente)
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeA, cid, "Praca", "poi", "livre", JSON.stringify({ vizinhos: [placeB, placeD, placeB] }), 0, agora, agora);
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeB, cid, "Mercado", "comercio", "livre", JSON.stringify({ vizinhos: [placeD] }), 0, agora, agora);
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeD, cid, "Fabrica", "predio", "livre", "{}", 0, agora, agora);

const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
exec(`insert into sheet_templates (id,campaign_id,name,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,1,1,?,?)`, tplId, cid, "Ficha", uid, agora, agora);
exec(`insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)`,
  verId, tplId, JSON.stringify({ versao: 1, secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
    { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro"] }] }],
    pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } }), agora, agora);
exec(`update sheet_templates set current_version_id=? where id=?`, verId, tplId);

const novoChar = (nome, { isNpc = 1, place = null, data = {}, status = "aprovada" } = {}) => {
  const id = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, cid, mid, verId, nome, JSON.stringify(data), "{}", status, isNpc, place, agora, agora);
  return id;
};

const jogA = novoChar("JogA", { isNpc: 0, place: placeA, data: { nat: "Humano", __hp: { atual: 50 }, dinheiro: 999 } });
const jogB = novoChar("JogB", { isNpc: 0, place: placeB, data: { nat: "Humano" } });
const jogD = novoChar("JogD", { isNpc: 0, place: placeD, data: { nat: "Humano" } });
const npcB = novoChar("NpcB", { place: placeB, data: { nat: "Humano" } });
const npcReaberta = novoChar("NpcReaberta", { place: placeB, status: "reaberta", data: { nat: "Humano" } });
const npcBloqueada = novoChar("NpcBloqueada", { place: placeB, status: "bloqueada", data: { nat: "Humano" } });
const npcSegredo = novoChar("NpcSegredo", { place: placeB, data: { nat: "Vampiro", __segredo: "sou vampiro" } });

sec("A — alcance puro: dedup + malformado");
const places = [
  { id: placeA, data: { vizinhos: [placeB, placeD, placeB, 42, null] } },
  { id: placeB, data: { vizinhos: [placeD] } },
  { id: placeD, data: "nao-objeto" },
];
const alc = alcancePerceptivelDe(placeA, places);
t("A-1 dedup + não-strings filtrados: {A,B,D}", alc.size === 3 && alc.has(placeA) && alc.has(placeB) && alc.has(placeD), [...alc].join(","));
t("A-2 data string malformada → sem vizinhos", alcancePerceptivelDe(placeD, places).size === 1);
t("A-3 vizinhos não-array → unitário", alcancePerceptivelDe(placeB, [{ id: placeB, data: { vizinhos: "placeD" } }]).size === 1);

sec("B — isolamento entre jogadores");
const projA = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogA }));
const projB = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogB }));
t("B-1 projA tem alcance {A,B,D}", projA && projA.alcance.length === 3, JSON.stringify(projA?.alcance));
t("B-2 JogB (em B, adjacente) visível p/ JogA em jogadores[]", projA?.jogadores?.some((j) => j.id === jogB) === true);
t("B-3 JogD visível p/ JogA (A→D)", projA?.jogadores?.some((j) => j.id === jogD) === true);
t("B-4 self fora das listas, em proprio", !projA?.jogadores?.some((j) => j.id === jogA) && !projA?.npcs?.some((n) => n.id === jogA) && projA?.proprio?.id === jogA);
// JogB está em B; alcance de B = {B,D} — NÃO vê A (adjacência dirigida B→D existe, A não)
const idsVisiveisB = new Set([...(projB?.jogadores ?? []), ...(projB?.npcs ?? [])].map((x) => x.id));
t("B-5 JogB NÃO vê JogA (B não declara A — dirigido)", !idsVisiveisB.has(jogA), JSON.stringify([...idsVisiveisB]));
t("B-6 JogB vê JogD (B→D declarado)", idsVisiveisB.has(jogD));
t("B-7 projB.self = JogB", projB?.proprio?.id === jogB);

sec("C — status e sigilo na projeção");
const nomes = (projA?.npcs ?? []).map((n) => n.nome);
t("C-1 npc reaberta visível", nomes.includes("NpcReaberta"), JSON.stringify(nomes));
t("C-2 npc bloqueada NÃO visível", !nomes.includes("NpcBloqueada"));
t("C-3 npc Vampiro projetado sem vazar __segredo", (() => {
  const v = (projA?.npcs ?? []).find((n) => n.id === npcSegredo);
  return !!v && !("data" in v) && !("__segredo" in v) && !("overrides" in v);
})(), JSON.stringify(projA?.npcs?.find((n) => n.id === npcSegredo)));
const chaves = projA?.npcs?.length ? Object.keys(projA.npcs[0]) : [];
t("C-4 projeção sem campo data/sensível", !chaves.includes("data") && !chaves.includes("overrides"), chaves.join(","));

sec("D — lote projecaoVisivelNaTx misto");
const mapa = db.transaction((tx) => projecaoVisivelNaTx(tx, { campaignId: cid, characterIds: [jogA, jogB, npcBloqueada, "inexistente"] }));
t("D-1 jogA no mapa", mapa.has(jogA));
t("D-2 jogB no mapa", mapa.has(jogB));
t("D-3 bloqueada fora do mapa", !mapa.has(npcBloqueada));
t("D-4 id inexistente fora", !mapa.has("inexistente"));
t("D-5 mapa jogA ≠ mapa jogB (escopos diferentes)", mapa.get(jogA)?.size === 3 && mapa.get(jogB)?.size === 2, `A=${mapa.get(jogA)?.size} B=${mapa.get(jogB)?.size}`);

console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
