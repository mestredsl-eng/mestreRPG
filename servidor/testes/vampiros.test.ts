import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { and, eq } from "drizzle-orm";

const dir = mkdtempSync(join(tmpdir(), "mestre-vampiros-"));
for (const [key, path] of Object.entries({
  MESTRE_BANCO: "teste.db", MESTRE_ARQUIVOS: "arq", MESTRE_BACKUPS: "backups", MESTRE_STATE_DIR: "state",
})) process.env[key] = join(dir, path);
const raiz = fileURLToPath(new URL("../../", import.meta.url));

let indice: typeof import("../src/db/index.js");
let db: import("../src/db/index.js").Db;
let s: typeof import("../src/db/schema.js");
let vamp: typeof import("../src/lib/vampiros.js");
let combate: typeof import("../src/lib/combate-vida.js");
let estado: typeof import("../src/lib/estado.js");
let restore: typeof import("../src/lib/restaurar.js");
let morte: typeof import("../src/lib/morte.js");
const mestre = "usr-vampiros";
let tempo = Date.parse("2026-12-06T10:00:00.000Z");
const evento = () => ({ actorId: mestre, agora: new Date(++tempo) });
const hora = 3_600_000;
const datas = { createdAt: new Date(tempo), updatedAt: new Date(tempo) };

before(async () => {
  const op = { cwd: raiz, stdio: "pipe" as const };
  execFileSync(process.execPath, ["scripts/autorizar-bootstrap.mjs", "--confirmar-provisionamento"], op);
  execFileSync(process.execPath, ["--import", "tsx", "servidor/src/db/migrate.ts"], op);
  indice = await import("../src/db/index.js");
  db = indice.getDb();
  s = await import("../src/db/schema.js");
  vamp = await import("../src/lib/vampiros.js");
  combate = await import("../src/lib/combate-vida.js");
  estado = await import("../src/lib/estado.js");
  restore = await import("../src/lib/restaurar.js");
  morte = await import("../src/lib/morte.js");
  db.insert(s.users).values({ id: mestre, username: mestre, passwordHash: "fixture", ...datas }).run();
});
after(() => {
  indice?.fecharBanco();
  rmSync(dir, { recursive: true, force: true });
});

function cenario(cid: string) {
  const pessoa = (k: string) => `${cid}-${k}`;
  const id = (k: string) => pessoa(k);
  const item = (k: string) => `caixao-${id(k)}`;
  db.insert(s.campaigns).values({ id: cid, name: cid, ownerId: mestre, ...datas }).run();
  db.insert(s.memberships).values({ id: id("mem"), campaignId: cid, userId: mestre, role: "mestre", ...datas }).run();
  db.insert(s.sheetTemplates).values({ id: id("tpl"), campaignId: cid, ownerId: mestre, name: "Ficha", ...datas }).run();
  db.insert(s.sheetVersions).values({
    id: id("ver"), templateId: id("tpl"), version: 1, createdAt: datas.createdAt, publishedAt: new Date(tempo),
    structure: { versao: 1, secoes: [{ id: "s", titulo: "Ficha", ordem: 0, campos: [
      { id: "for", label: "FOR", tipo: "inteiro" },
      { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Vampiro", "Humano"] },
    ] }], pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } },
  }).run();
  db.insert(s.ruleSets).values({
    id: id("rs"), campaignId: cid, name: "Regras", isActive: true, ...datas,
    config: { hp: { habilitado: true, base: 10, porNivel: 0 }, sangue: {
      habilitado: true, campoNaturezaId: "nat", campoCapacidadeId: "for", capacidade: { modo: "valor" },
      naturezas: { Vampiro: {}, Humano: {} },
    } },
  }).run();
  db.insert(s.campaignRelogioMundo).values({
    campaignId: cid, acumuladoMs: 12 * hora, heartbeatMs: 0, atualizadoEm: tempo,
  }).run();
  for (const k of ["a", "b", "c", "d", "humano"]) {
    db.insert(s.characters).values({
      id: id(k), campaignId: cid, membershipId: id("mem"), templateVersionId: id("ver"),
      name: k, ...datas, data: { for: 5, nat: k === "humano" ? "Humano" : "Vampiro", __hp: { atual: 10, historico: [] } },
    }).run();
    db.insert(s.inventoryEntries).values({
      id: item(k), characterId: id(k), name: "Caixão pessoal", ...datas,
      data: { regra: { kind: "item", key: "caixao_pessoal" } },
    }).run();
  }
  const ficha = (k: string) => db.select().from(s.characters).where(eq(s.characters.id, id(k))).get()!;
  const dados = (k: string) => ficha(k).data as Record<string, unknown>;
  const acao = (k: string, a: import("../src/lib/vampiros.js").AcaoVampiro) =>
    db.transaction((tx) => vamp.cicloVampiroNaTx(tx, cid, id(k), a, evento()));
  const vincular = (k: string, dono = k) => acao(k, { acao: "vincular-caixao", itemId: item(dono) });
  const destruir = (k: string, dono = k) => acao(k, { acao: "destruir-caixao", itemId: item(dono) });
  const linhagem = (k: string, pai: string | null) => acao(k, { acao: "linhagem", progenitorId: pai ? id(pai) : null });
  const dano = (k: string) => db.transaction((tx) => combate.aplicarDanoCombateNaTx(tx, {
    campaignId: cid, characterId: id(k), delta: -10, motivo: "Dano de teste", autorId: mestre,
  }));
  const mortes = () => db.select().from(s.deathOccurrences).where(eq(s.deathOccurrences.campaignId, cid)).all();
  const noticias = () => db.select().from(s.internetPublicacoes).where(eq(s.internetPublicacoes.campaignId, cid)).all();
  const audit = () => db.select().from(s.auditLogs).where(eq(s.auditLogs.campaignId, cid)).all();
  const vivo = (k: string) => !morte.morteVigente(dados(k));
  return { id, item, ficha, dados, vincular, destruir, linhagem, dano, mortes, noticias, audit, vivo, acao };
}

test("HP → caixão: confirma uma vez e preserva atribuição e causa", () => {
  const cid = "vamp-hp-caixao";
  const c = cenario(cid);
  assert.ok("estado" in c.vincular("a"));
  // Mesmo ponto de integração usado pela rota de HP, com atribuição do mestre.
  db.transaction((tx) => {
    const p = c.ficha("a");
    const r = vamp.avaliarMortePersonagemNaTx(tx, p, { ...c.dados("a"), __hp: { atual: 0, historico: [] } }, {
      ...evento(), causa: "Golpe inicial", atribuidos: [{ characterId: c.id("humano"), papel: "responsavel" }],
    });
    tx.update(s.characters).set({ data: r.dados }).where(eq(s.characters.id, p.id)).run();
  });
  assert.equal(c.mortes().length, 0);
  assert.equal(c.noticias().length, 0);
  assert.ok(c.vivo("a"));
  assert.ok("estado" in c.destruir("a"));
  const auditAntes = c.audit();
  assert.ok("estado" in c.destruir("a"));
  assert.equal(c.dano("a").ok, false);
  assert.equal(morte.lerMortes(c.dados("a")).length, 1);
  assert.equal(c.mortes().length, 1);
  assert.equal(c.noticias().length, 1);
  assert.deepEqual(c.audit(), auditAntes);
  assert.equal(c.mortes()[0].causa, "Golpe inicial");
  assert.equal((c.mortes()[0].atribuidosJson as { characterId: string }[])[0].characterId, c.id("humano"));
});

test("caixão → HP via combate; terceiros e remoção de inventário não confirmam morte", () => {
  const c = cenario("vamp-caixao-hp");
  assert.deepEqual(c.vincular("a", "b"), { erro: "caixao_proprio_invalido" });
  assert.ok("estado" in c.vincular("a"));
  assert.deepEqual(c.destruir("a", "b"), { erro: "caixao_proprio_invalido" });
  assert.ok("estado" in c.destruir("a"));
  assert.ok(c.vivo("a"));
  assert.ok(c.dano("a").morteNova);
  assert.ok("estado" in c.vincular("b"));
  db.delete(s.inventoryEntries).where(eq(s.inventoryEntries.id, c.item("b"))).run();
  assert.ok(c.dano("b").ok);
  assert.ok(c.vivo("b"));
  assert.deepEqual(c.destruir("b"), { erro: "caixao_proprio_invalido" });
  assert.equal(c.mortes().length, 1);
});

test("retorno na próxima noite do relógio, mesmo se a queda foi durante uma noite", () => {
  const cid = "vamp-retorno";
  const c = cenario(cid);
  const avancar = (h: number) => db.update(s.campaignRelogioMundo).set({ acumuladoMs: h * hora })
    .where(eq(s.campaignRelogioMundo.campaignId, cid)).run();
  avancar(22);
  assert.ok("estado" in c.vincular("a"));
  assert.ok(c.dano("a").ok);
  assert.ok("estado" in c.vincular("b"));
  assert.ok(c.dano("b").ok);
  const quedaEm = vamp.lerVampiro(c.dados("a")).queda!.em;
  const retorno = () => c.acao("a", { acao: "retorno-noturno", quedaEm, hp: 4 });
  assert.deepEqual(retorno(), { erro: "retorno_fora_da_noite" });
  avancar(43);
  assert.deepEqual(retorno(), { erro: "retorno_fora_da_noite" });
  avancar(44);
  assert.ok("estado" in retorno());
  assert.equal((c.dados("a").__hp as { atual: number }).atual, 4);
  const antes = c.audit();
  assert.deepEqual(retorno(), { erro: "sem_queda_vampirica" });
  assert.deepEqual(c.audit(), antes);
  assert.equal(c.mortes().length, 0);
  assert.equal(c.noticias().length, 0);
  avancar(54);
  assert.deepEqual(c.acao("b", { acao: "retorno-noturno", quedaEm: vamp.lerVampiro(c.dados("b")).queda!.em, hp: 4 }),
    { erro: "retorno_fora_da_noite" });
});

test("a cascata encerra apenas os descendentes diretos e indiretos, uma vez", () => {
  const c = cenario("vamp-linhagem");
  assert.ok("estado" in c.linhagem("a", null));
  assert.ok("estado" in c.linhagem("b", "a"));
  assert.ok("estado" in c.linhagem("c", "b"));
  assert.ok("estado" in c.linhagem("d", "a"));
  assert.deepEqual(["a", "b", "c", "d"].map((k) => vamp.lerVampiro(c.dados(k)).linhagem?.geracao), [1, 2, 3, 2]);
  assert.deepEqual(c.linhagem("a", "c"), { erro: "linhagem_ja_definida" });
  assert.ok("estado" in c.vincular("b"));
  assert.ok(c.dano("b").ok);
  assert.ok(c.vivo("c"));
  assert.ok("estado" in c.destruir("b"));
  assert.ok("estado" in c.destruir("b"));
  assert.deepEqual(c.mortes().map((m) => m.victimCharacterId).sort(), [c.id("b"), c.id("c")]);
  assert.ok(c.vivo("a") && c.vivo("d") && c.vivo("humano"));
  assert.equal(c.noticias().length, 2);
  assert.equal(c.audit().filter((a) => a.action === "personagem_morreu").length, 2);
});

test("pacote assinado e snapshot preservam vínculos, caixão, ocorrências, notícias e auditoria", async () => {
  const cid = "vamp-backup";
  const c = cenario(cid);
  assert.ok("estado" in c.linhagem("a", null));
  assert.ok("estado" in c.linhagem("b", "a"));
  assert.ok("estado" in c.vincular("a"));
  assert.ok("estado" in c.vincular("b"));
  assert.ok(c.dano("b").ok);
  assert.ok("estado" in c.destruir("b"));
  const projetar = () => ({ a: c.dados("a").__vampiro, b: c.dados("b").__vampiro,
    epochs: morte.lerMortes(c.dados("b")), ocorrencias: c.mortes(), noticias: c.noticias(), auditoria: c.audit() });
  const antes = projetar();
  const snapshot = JSON.stringify(await estado.exportarCampanha(cid));
  const pacote = JSON.stringify(await estado.exportarPacote(cid));
  await restore.restaurarEstado(cid, JSON.parse(snapshot), { origem: "interna" });
  assert.deepEqual(projetar(), antes);
  const restaurar = (dados: import("../src/lib/estado.js").EstadoCampanha) =>
    restore.restaurarEstado(cid, dados, { origem: "externa", campanhaIdOrigem: cid });
  const adulterado = JSON.parse(pacote).estado;
  adulterado.characters.find((p: { id: string }) => p.id === c.id("b")).data.__vampiro.linhagem.geracao = 99;
  await assert.rejects(restaurar(adulterado), /assinatura válida/);
  assert.deepEqual(projetar(), antes);
  // Apaga a notícia para provar que o pacote a contém; a auditoria é
  // append-only e a reimportação deve reconhecer as entradas existentes.
  db.delete(s.internetPublicacoes).where(and(eq(s.internetPublicacoes.campaignId, cid),
    eq(s.internetPublicacoes.personagemId, c.id("b")))).run();
  await restaurar(JSON.parse(pacote).estado);
  await restaurar(JSON.parse(pacote).estado);
  assert.deepEqual(projetar(), antes);
  assert.ok(db.select().from(s.inventoryEntries).where(eq(s.inventoryEntries.id, c.item("a"))).get());
  assert.equal(db.select().from(s.inventoryEntries).where(eq(s.inventoryEntries.id, c.item("b"))).get(), undefined);
});
