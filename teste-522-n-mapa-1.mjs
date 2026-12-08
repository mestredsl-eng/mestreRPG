// Smoke #522 — N-MAPA-1 helper canônico de alcance perceptível
// (contrato TG 7506791566):
//  A) alcancePerceptivelDe — {placeId} ∪ data.vizinhos existentes;
//     adjacência DIRIGIDA (A→B não implica B→A); fail-closed sem
//     lugar/vizinhos inválidos; nunca deriva de parentId/território;
//  B) projecaoVisivelNaTx — mapa characterId → Set<placeId> só para
//     personagens ativos e vivos;
//  C) entidadesVisiveisNaTx — NPC/jogador em place não-adjacente NÃO
//     aparece; vizinho declarado aparece; self marcado e excluído
//     das listas; lugar sem vizinhos ⇒ alcance unitário; projeção
//     carrega só campos seguros (sem data/necessidades/dinheiro);
//  D) espécie canônica via config.sangue quando ruleset ativo.
import crypto from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, abrirDb, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("522-n-mapa-1");
const BANCO = `${DIR}/teste.db`;

await prepararBanco(BANCO);

// Libs do servidor leem MESTRE_BANCO no import — env antes do import.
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

sec("Setup — campanha + lugares + personagens");
exec(`insert into users (id,username,password_hash,is_admin,status,preferences,created_at,updated_at) values (?,?,?,0,'ativo','{}',?,?)`,
  uid, "mestre_t", "x", agora, agora);
exec(`insert into campaigns (id,name,owner_id,status,settings,created_at,updated_at) values (?,?,?,'andamento','{}',?,?)`,
  cid, "Campanha Mapa", uid, agora, agora);
exec(`insert into memberships (id,campaign_id,user_id,role,status,created_at,updated_at) values (?,?,?,'mestre','ativo',?,?)`,
  mid, cid, uid, agora, agora);

const placeA = crypto.randomUUID(), placeB = crypto.randomUUID(), placeC = crypto.randomUUID(), placeD = crypto.randomUUID(), placeE = crypto.randomUUID();
// A→B,C,E dirigido; C sem vizinhos; D existe mas não é vizinho; E é RESTRITO.
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeA, cid, "Praca", "poi", "livre", JSON.stringify({ vizinhos: [placeB, placeC, placeE, crypto.randomUUID()] }), 0, agora, agora);
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeB, cid, "Mercado", "comercio", "livre", JSON.stringify({ vizinhos: [] }), 0, agora, agora);
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeC, cid, "Rua", "estrada", "livre", "{}", 0, agora, agora);
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeD, cid, "Fabrica", "predio", "livre", "{}", 0, agora, agora);
exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
  placeE, cid, "Mansao", "predio", "restrito", "{}", 0, agora, agora);

// Template com campo natureza p/ espécie.
const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
exec(`insert into sheet_templates (id,campaign_id,name,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,1,1,?,?)`,
  tplId, cid, "Ficha", uid, agora, agora);
exec(`insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)`,
  verId, tplId, JSON.stringify({
    versao: 1,
    secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
      { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro"] },
    ] }],
    pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
  }), agora, agora);
exec(`update sheet_templates set current_version_id=? where id=?`, verId, tplId);

const novoChar = (nome, { isNpc = 1, place = null, data = {}, status = "aprovada", template = verId } = {}) => {
  const id = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, cid, mid, template, nome, JSON.stringify(data), "{}", status, isNpc, place, agora, agora);
  return id;
};

const npcVizinhoB = novoChar("Npc em B", { place: placeB, data: { nat: "Humano" } });
const npcDistanteD = novoChar("Npc em D", { place: placeD, data: { nat: "Vampiro" } });
const npcRestritoE = novoChar("Npc na Mansao", { place: placeE, data: { nat: "Vampiro" } });
const jogadorA = novoChar("Jogador em A", { isNpc: 0, place: placeA, data: { nat: "Humano" } });
const npcSemLugar = novoChar("Npc sem lugar", { place: null });
const npcMortoB = novoChar("Npc morto em B", { place: placeB, data: { __morte: [{ em: new Date(agora - 1000).toISOString() }] } });

sec("A — alcancePerceptivelDe (puro)");
const places = [
  { id: placeA, data: { vizinhos: [placeB, placeC, "inexistente"] } },
  { id: placeB, data: { vizinhos: [] } },
  { id: placeC, data: {} },
  { id: placeD, data: {} },
];
const alcA = alcancePerceptivelDe(placeA, places);
const alcB = alcancePerceptivelDe(placeB, places);
const alcC = alcancePerceptivelDe(placeC, places);
t("A-1 A alcança A+B+C (vizinhos existentes; id inexistente filtrado)", alcA.size === 3 && alcA.has(placeA) && alcA.has(placeB) && alcA.has(placeC), [...alcA].join(","));
t("A-2 adjacência DIRIGIDA: B não alcança A", alcB.size === 1 && alcB.has(placeB), [...alcB].join(","));
t("A-3 C sem vizinhos ⇒ alcance unitário", alcC.size === 1 && alcC.has(placeC));
t("A-4 placeId null ⇒ conjunto vazio", alcancePerceptivelDe(null, places).size === 0);
t("A-5 placeId inexistente ⇒ conjunto vazio", alcancePerceptivelDe("zzz", places).size === 0);
t("A-6 lugar arquivado não é consultado (fail-closed via places[])", alcancePerceptivelDe(placeD, places.filter((p) => p.id !== placeD)).size === 0);

sec("B — projecaoVisivelNaTx (lote)");
const mapa = db.transaction((tx) => projecaoVisivelNaTx(tx, { campaignId: cid, characterIds: [jogadorA, npcVizinhoB, npcDistanteD, npcSemLugar, npcMortoB] }));
t("B-1 jogadorA → {A,B,C}", mapa.get(jogadorA)?.size === 3, JSON.stringify([...(mapa.get(jogadorA) ?? [])]));
t("B-2 npcVizinhoB → {B} apenas (B não declara A)", mapa.get(npcVizinhoB)?.size === 1 && mapa.get(npcVizinhoB)?.has(placeB));
t("B-3 npcDistanteD → {D}", mapa.get(npcDistanteD)?.size === 1 && mapa.get(npcDistanteD)?.has(placeD));
t("B-4 npcSemLugar → conjunto vazio (ativo sem lugar não percebe)", mapa.has(npcSemLugar) && mapa.get(npcSemLugar)?.size === 0);
t("B-5 npcMorto fora do mapa", !mapa.has(npcMortoB));
t("B-6 characterId inexistente não aparece", db.transaction((tx) => projecaoVisivelNaTx(tx, { campaignId: cid, characterIds: ["nope"] })).size === 0);

sec("C — entidadesVisiveisNaTx (projeção)");
const proj = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogadorA }));
t("C-1 projeção retornada", !!proj);
t("C-2 alcance = {A,B,C}", proj?.alcance.length === 3, JSON.stringify(proj?.alcance));
t("C-3 lugares perceptíveis = 3 com campos seguros", proj?.lugares.length === 3 && proj.lugares.every((l) => l.id && typeof l.nome === "string" && "posX" in l && !("data" in l)), JSON.stringify(proj?.lugares));
const idsNpcs = (proj?.npcs ?? []).map((n) => n.id);
const idsJog = (proj?.jogadores ?? []).map((j) => j.id);
t("C-4 npc em B visível para jogador em A (A→B adjacente)", idsNpcs.includes(npcVizinhoB));
t("C-5 npc em D NÃO visível (lugar não adjacente)", !idsNpcs.includes(npcDistanteD) && !idsJog.includes(npcDistanteD));
t("C-6 npc morto em B excluído", !idsNpcs.includes(npcMortoB));
t("C-7 self marcado e fora das listas", proj?.proprio?.id === jogadorA && proj.proprio.self === true && !idsJog.includes(jogadorA) && !idsNpcs.includes(jogadorA));
t("C-8 npc aparece na lista de npcs (papel)", idsNpcs.includes(npcVizinhoB) && !idsJog.includes(npcVizinhoB));
// inversão: NPC em B não vê jogador em A? B→{} unitário: B não declara
// vizinhos ⇒ alcance {B} — jogador em A NÃO aparece para o NPC.
const projB = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: npcVizinhoB }));
t("C-9 inversão dirigida: NPC em B não vê jogador em A", projB?.alcance.length === 1 && (projB?.jogadores ?? []).length === 0 && (projB?.npcs ?? []).every((n) => n.id !== jogadorA), JSON.stringify(projB?.alcance));
t("C-10 NPC em B vê a si mesmo como proprio", projB?.proprio?.id === npcVizinhoB && projB.proprio.papel === "npc");
// projeção sem dados sensíveis: nenhum campo data/necessidades/dinheiro.
const campos = proj?.npcs?.[0] ? Object.keys(proj.npcs[0]) : [];
t("C-11 projeção só campos seguros", campos.every((c) => ["id", "nome", "placeId", "papel", "especie", "especieCategoria", "emprego"].includes(c)), campos.join(","));
t("C-12 personagem inexistente ⇒ null", db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: "ghost" })) === null);
t("C-13 status inativo ⇒ null", (() => {
  const bloqueado = novoChar("Bloqueado", { place: placeA, status: "bloqueada" });
  return db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: bloqueado })) === null;
})());

sec("C2 — gate de acesso: lugar restrito não vaza para habitante");
t("C2-1 lugar E (restrito) fora da projeção de habitante", !(proj?.lugares ?? []).some((l) => l.id === placeE), JSON.stringify(proj?.lugares));
t("C2-2 npc na mansão restrita invisível", !(proj?.npcs ?? []).some((n) => n.id === npcRestritoE));
const projMestre = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogadorA, opcoes: { visaoMestre: true } }));
t("C2-3 visaoMestre vê lugar restrito + ocupante", (projMestre?.lugares ?? []).some((l) => l.id === placeE) && (projMestre?.npcs ?? []).some((n) => n.id === npcRestritoE));
t("C2-4 visaoMestre alcance inclui E", projMestre?.alcance.includes(placeE) === true, JSON.stringify(projMestre?.alcance));

sec("C3 — espécie não é auto-revelada a terceiros");
// Sem ruleset ainda? ruleset é inserido na seção D — repito a checagem
// depois dela; aqui valida o shape com config ausente (especie null).
t("C3-1 sem conhecimento, especie de terceiros é null", (proj?.npcs ?? []).every((n) => n.especie === null && n.especieCategoria === null), JSON.stringify(proj?.npcs?.[0]));
t("C3-2 proprio sempre tem especie própria resolvida (aqui null por falta de ruleset)", proj?.proprio?.especie === null);

sec("D — espécie canônica via config.sangue + gate de revelação");
// Ruleset mínimo com sangue habilitado apontando p/ campo 'nat'.
const rsId = crypto.randomUUID();
exec(`insert into rule_sets (id,campaign_id,name,version,is_active,config,created_at,updated_at) values (?,?,?,1,1,?,?,?)`,
  rsId, cid, "Regras", JSON.stringify({
    sangue: {
      habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
      capacidade: { modo: "valor" },
      naturezas: { "Humano": {}, "Vampiro": {} },
    },
  }), agora, agora);
// Habitante SEM conhecimento: terceiros aparecem sem espécie.
const projH = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogadorA }));
const npcBH = projH?.npcs?.find((n) => n.id === npcVizinhoB);
t("D-1 habitante sem conhecimento ⇒ especie de NPC omitida", npcBH != null && npcBH.especie === null && npcBH.especieCategoria === null, JSON.stringify(npcBH));
// Com especiesConhecidas declaradas pelo consumidor: revela.
const projK = db.transaction((tx) => entidadesVisiveisNaTx(tx, {
  campaignId: cid, characterId: jogadorA,
  opcoes: { especiesConhecidas: new Set([npcVizinhoB]) },
}));
const npcBK = projK?.npcs?.find((n) => n.id === npcVizinhoB);
t("D-2 especieConhecidas ⇒ Humano revelado", npcBK?.especie === "Humano" || npcBK?.especieCategoria === "H", JSON.stringify(npcBK));
// visaoMestre revela tudo (inclusive Vampiro distante? D está fora do
// alcance — usa npcRestritoE que está no alcance bruto mas filtrado
// por acesso; para espécie basta um caso: npcVizinhoB é Humano —
// valido o gate com um Vampiro dentro do alcance: crio NPC vampiro
// em C (vizinho livre de A).
const npcVampC = novoChar("Vampiro em C", { place: placeC, data: { nat: "Vampiro" } });
const projH2 = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogadorA }));
const vampH = projH2?.npcs?.find((n) => n.id === npcVampC);
t("D-3 Vampiro próximo NÃO identificado sem conhecimento", vampH != null && vampH.especie === null && vampH.especieCategoria === null, JSON.stringify(vampH));
const projM2 = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogadorA, opcoes: { visaoMestre: true } }));
const vampM = projM2?.npcs?.find((n) => n.id === npcVampC);
t("D-4 visaoMestre revela Vampiro", vampM?.especie === "Vampiro" || vampM?.especieCategoria === "V", JSON.stringify(vampM));
// Jogador em D projeta NPC vampiro em D — habitante sem conhecimento
// também não identifica; proprio sempre resolve a própria espécie.
const jogadorD = novoChar("Jogador em D", { isNpc: 0, place: placeD, data: { nat: "Humano" } });
const projD = db.transaction((tx) => entidadesVisiveisNaTx(tx, { campaignId: cid, characterId: jogadorD }));
const npcD = projD?.npcs?.find((n) => n.id === npcDistanteD);
t("D-5 habitante em D não identifica Vampiro próximo", npcD != null && npcD.especie === null, JSON.stringify(npcD));
t("D-6 proprio sempre conhece a própria espécie", projD?.proprio?.especie === "Humano" || projD?.proprio?.especieCategoria === "H", JSON.stringify(projD?.proprio));

console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
if (fail > 0) process.exitCode = 1;
limparDir(DIR);
