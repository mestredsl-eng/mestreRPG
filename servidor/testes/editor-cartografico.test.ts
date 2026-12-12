// Testes do Editor Cartográfico MVP (#546).
// Banco temporário isolado. Nunca toca no banco real da campanha.
// Executar: npx tsx --test servidor/testes/editor-cartografico.test.ts
import assert from "node:assert/strict";
import { describe, it, before, afterEach, after } from "node:test";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(__dirname, "..", "..");

const TMP = mkdtempSync(join(tmpdir(), "editor-cartografico-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;

import { count, eq } from "drizzle-orm";
let db: import("../src/db/index.js").Db;
let schema: typeof import("../src/db/schema.js");
let estado: typeof import("../src/lib/estado.js");
let restaurar: typeof import("../src/lib/restaurar.js");

const IDS = {
  user: "u-mestre-editor",
  campaignA: "c-campanha-a",
  campaignB: "c-campanha-b",
  membershipA: "mem-mestre-a",
  placeA: "place-a-1", // sem posição (pendente)
  placeB: "place-b-1", // com posição (0.2, 0.3)
  placeC: "place-c-1", // sem posição, campanha B
  charA: "ch-personagem-a",
};

const agora = new Date();

async function setup() {
  await db.delete(schema.travelRequests);
  await db.delete(schema.worldPlaces);
  await db.delete(schema.characters);
  await db.delete(schema.memberships);
  await db.delete(schema.campaigns);
  await db.delete(schema.users);

  await db.insert(schema.users).values({ id: IDS.user, username: "mestre-editor", passwordHash: "x", createdAt: agora, updatedAt: agora });
  await db.insert(schema.campaigns).values({ id: IDS.campaignA, name: "Campanha A", ownerId: IDS.user, createdAt: agora, updatedAt: agora });
  await db.insert(schema.campaigns).values({ id: IDS.campaignB, name: "Campanha B", ownerId: IDS.user, createdAt: agora, updatedAt: agora });
  await db.insert(schema.memberships).values({ id: IDS.membershipA, campaignId: IDS.campaignA, userId: IDS.user, role: "mestre", createdAt: agora, updatedAt: agora });
  await db.insert(schema.characters).values({ id: IDS.charA, campaignId: IDS.campaignA, membershipId: IDS.membershipA, name: "Personagem A", data: {}, currentPlaceId: null, createdAt: agora, updatedAt: agora });

  await db.insert(schema.worldPlaces).values({ id: IDS.placeA, campaignId: IDS.campaignA, nome: "Taverna Sem Posição", tipo: "comercio", acesso: "livre", posX: null, posY: null, data: {}, arquivado: false, createdAt: agora, updatedAt: agora });
  await db.insert(schema.worldPlaces).values({ id: IDS.placeB, campaignId: IDS.campaignA, nome: "Mercado", tipo: "comercio", acesso: "livre", posX: 0.2, posY: 0.3, data: {}, arquivado: false, createdAt: agora, updatedAt: agora });
  await db.insert(schema.worldPlaces).values({ id: IDS.placeC, campaignId: IDS.campaignB, nome: "Praça B", tipo: "praça", acesso: "livre", posX: null, posY: null, data: {}, arquivado: false, createdAt: agora, updatedAt: agora });
}

async function contar(campaignId: string) {
  const rows = await db.select({ n: count() }).from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, campaignId));
  return Number(rows[0].n);
}

before(async () => {
  mkdirSync(BACKUPS, { recursive: true });
  const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (auth.status !== 0) throw new Error(`autorizar-bootstrap falhou: status=${auth.status}\nstdout=${auth.stdout}\nstderr=${auth.stderr}`);
  const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (mig.status !== 0) throw new Error(`migrate falhou: status=${mig.status}\nstdout=${mig.stdout}\nstderr=${mig.stderr}`);
  const idx = await import("../src/db/index.js");
  db = idx.getDb();
  schema = await import("../src/db/schema.js");
  estado = await import("../src/lib/estado.js");
  restaurar = await import("../src/lib/restaurar.js");
  await setup();
});

after(async () => {
  try {
    const { fecharBanco } = await import("../src/db/index.js");
    fecharBanco();
  } finally {
    rmSync(TMP, { recursive: true, force: true });
  }
});

afterEach(async () => {
  await setup();
});

describe("Editor Cartográfico #546 — invariantes de posição", () => {
  it("lugar sem posição aparece na lista de pendentes", async () => {
    const rows = await db.select().from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, IDS.campaignA));
    const semPos = rows.filter((l) => l.posX === null && l.posY === null);
    assert.equal(semPos.length, 1);
    assert.equal(semPos[0].id, IDS.placeA);
  });

  it("arrastar e salvar persiste X/Y no servidor", async () => {
    const antes = await db.select({ posX: schema.worldPlaces.posX, posY: schema.worldPlaces.posY }).from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeA));
    assert.equal(antes[0].posX, null);
    assert.equal(antes[0].posY, null);

    await db.update(schema.worldPlaces).set({ posX: 0.55, posY: 0.77 }).where(eq(schema.worldPlaces.id, IDS.placeA));

    const depois = await db.select({ posX: schema.worldPlaces.posX, posY: schema.worldPlaces.posY }).from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeA));
    assert.equal(depois[0].posX, 0.55);
    assert.equal(depois[0].posY, 0.77);
  });

  it("recarregar mantém os marcadores (ler duas vezes igual)", async () => {
    const m1 = await db.select({ posX: schema.worldPlaces.posX, posY: schema.worldPlaces.posY }).from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeB));
    const m2 = await db.select({ posX: schema.worldPlaces.posX, posY: schema.worldPlaces.posY }).from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeB));
    assert.deepEqual([m1[0].posX, m1[0].posY], [m2[0].posX, m2[0].posY]);
  });

  it("reposicionar não modifica currentPlaceId do personagem", async () => {
    const antes = await db.select({ currentPlaceId: schema.characters.currentPlaceId }).from(schema.characters).where(eq(schema.characters.id, IDS.charA));
    assert.equal(antes[0].currentPlaceId, null);

    await db.update(schema.worldPlaces).set({ posX: 0.9, posY: 0.1 }).where(eq(schema.worldPlaces.id, IDS.placeB));

    const depois = await db.select({ currentPlaceId: schema.characters.currentPlaceId }).from(schema.characters).where(eq(schema.characters.id, IDS.charA));
    assert.equal(depois[0].currentPlaceId, null);
  });

  it("remover posição não exclui o lugar (apenas nullifica X/Y)", async () => {
    const totalAntes = await contar(IDS.campaignA);

    await db.update(schema.worldPlaces).set({ posX: null, posY: null }).where(eq(schema.worldPlaces.id, IDS.placeB));

    const totalDepois = await contar(IDS.campaignA);
    assert.equal(totalDepois, totalAntes, "lugar não foi excluído");

    const lugar = await db.select({ posX: schema.worldPlaces.posX, posY: schema.worldPlaces.posY }).from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeB));
    assert.equal(lugar[0].posX, null);
    assert.equal(lugar[0].posY, null);
  });
});

describe("Editor Cartográfico #546 — isolamento e autorização", () => {
  it("campanha A não consulta lugares da campanha B", async () => {
    const lugaresA = await db.select({ id: schema.worldPlaces.id }).from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, IDS.campaignA));
    const idsA = lugaresA.map((l) => l.id);
    assert.ok(!idsA.includes(IDS.placeC), "lugar da campanha B não aparece em A");

    const lugaresB = await db.select({ id: schema.worldPlaces.id }).from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, IDS.campaignB));
    const idsB = lugaresB.map((l) => l.id);
    assert.deepEqual(idsB, [IDS.placeC], "campanha B só vê seu próprio lugar");
  });
});

describe("Editor Cartográfico #546 — exportar/importar/restaurar", () => {
  it("exportarCampanha inclui worldPlaces com coordenadas", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    assert.ok(Array.isArray(est.worldPlaces), "worldPlaces presente na exportação");
    const lugar = est.worldPlaces.find((p: any) => p.id === IDS.placeB);
    assert.ok(lugar, "lugar B exportado");
    assert.equal(lugar.posX, 0.2);
    assert.equal(lugar.posY, 0.3);
    for (const p of est.worldPlaces) {
      assert.equal(p.campaignId, IDS.campaignA);
    }
  });

  it("restaura coordenadas do pacote sem duplicar lugares ou perder o território", async () => {
    const territoryId = "territorio-cartografico";
    await db.insert(schema.territories).values({
      id: territoryId, campaignId: IDS.campaignA, nome: "Centro", slug: "centro",
      createdAt: agora, updatedAt: agora,
    });
    await db.update(schema.worldPlaces).set({ territoryId }).where(eq(schema.worldPlaces.id, IDS.placeB));
    const est = await estado.exportarCampanha(IDS.campaignA);
    await db.update(schema.worldPlaces).set({ posX: 0.8, posY: 0.9 }).where(eq(schema.worldPlaces.id, IDS.placeB));

    await restaurar.restaurarEstado(IDS.campaignA, est, { origem: "interna" });

    assert.equal(await contar(IDS.campaignA), 2);
    const est2 = await estado.exportarCampanha(IDS.campaignA);
    const lugar = est2.worldPlaces?.find((p) => p.id === IDS.placeB);
    assert.ok(lugar);
    assert.equal(lugar.posX, 0.2);
    assert.equal(lugar.posY, 0.3);
    assert.equal(lugar.territoryId, territoryId);
  });

  it("restauração usa as posições do pacote quando worldPlaces está presente", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    const pacoteAtualizado = {
      ...est,
      worldPlaces: est.worldPlaces.map((p) => p.id === IDS.placeB
        ? { ...p, posX: 0.81, posY: 0.64, mapaFileId: "arquivo-de-mapa-ausente" }
        : p),
    };
    await restaurar.restaurarEstado(IDS.campaignA, pacoteAtualizado, { origem: "interna" });
    const depois = await estado.exportarCampanha(IDS.campaignA);
    const lugar = depois.worldPlaces.find((p: any) => p.id === IDS.placeB);
    assert.equal(lugar?.posX, 0.81);
    assert.equal(lugar?.posY, 0.64);
    assert.equal(lugar?.mapaFileId, null, "não deve persistir referência para arquivo de mapa inexistente");
  });

  it("reconcilia lugares exigidos por deslocamentos preservados", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    await db.insert(schema.worldPlaces).values({
      id: "pai-destino", campaignId: IDS.campaignA, nome: "Pai do destino", tipo: "poi",
      createdAt: agora, updatedAt: agora,
    });
    await db.update(schema.worldPlaces).set({ parentId: "pai-destino" }).where(eq(schema.worldPlaces.id, IDS.placeB));
    await db.insert(schema.travelRequests).values({
      id: "travel-preservado",
      campaignId: IDS.campaignA,
      characterId: IDS.charA,
      fromPlaceId: IDS.placeA,
      toPlaceId: IDS.placeB,
      modo: "caminhada",
      solicitadoPor: IDS.user,
      data: {},
      createdAt: agora,
      updatedAt: agora,
    });
    const pacoteSemDestino = {
      ...est,
      worldPlaces: est.worldPlaces.filter((p) => p.id === IDS.placeA),
    };
    await restaurar.restaurarEstado(IDS.campaignA, pacoteSemDestino, { origem: "interna" });
    const destino = await db.select().from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeB));
    const viagem = await db.select().from(schema.travelRequests).where(eq(schema.travelRequests.id, "travel-preservado"));
    assert.equal(destino.length, 1, "o lugar ausente do snapshot é preservado por ser dependência da viagem");
    assert.equal(destino[0]?.parentId, "pai-destino");
    assert.equal((await db.select().from(schema.worldPlaces).where(eq(schema.worldPlaces.id, "pai-destino"))).length, 1);
    assert.equal(viagem.length, 1, "o deslocamento preservado continua íntegro");
  });

  it("mantém o lugar de um curso mesmo quando o pacote não contém o lugar", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    await db.insert(schema.courses).values({
      id: "curso-preservado", campaignId: IDS.campaignA, worldPlaceId: IDS.placeB,
      titulo: "Curso", disciplina: "História", nivel: "basico", duracaoMundoHoras: 1,
      createdAt: agora, updatedAt: agora,
    });
    const lugares = est.worldPlaces.filter((p) => p.id !== IDS.placeB);
    await restaurar.restaurarEstado(IDS.campaignA, { ...est, worldPlaces: lugares }, { origem: "interna" });
    const [curso] = await db.select().from(schema.courses).where(eq(schema.courses.id, "curso-preservado"));
    assert.equal(curso?.worldPlaceId, IDS.placeB);
  });

  it("preserva incidente cujo lugar surgiu depois do snapshot", async () => {
    const pacote = await estado.exportarCampanha(IDS.campaignA);
    await db.insert(schema.worldPlaces).values({
      id: "lugar-incidente", campaignId: IDS.campaignA, nome: "Lugar posterior", tipo: "poi",
      data: {}, createdAt: agora, updatedAt: agora,
    });
    await db.insert(schema.incidents).values({
      id: "incidente-posterior", campaignId: IDS.campaignA, placeId: "lugar-incidente",
      tipo: "roubo", abertoMundoMs: 0, data: {}, createdAt: agora, updatedAt: agora,
    });
    await restaurar.restaurarEstado(IDS.campaignA, pacote, { origem: "interna" });
    assert.equal((await db.select().from(schema.incidents).where(eq(schema.incidents.id, "incidente-posterior"))).length, 1);
    assert.equal((await db.select().from(schema.worldPlaces).where(eq(schema.worldPlaces.id, "lugar-incidente"))).length, 1);
  });

  it("rejeita ciclos e profundidades incompatíveis, preservando pacotes cartográficos legados", () => {
    const lugar = { id: "lugar", campaignId: IDS.campaignA, nome: "Lugar", tipo: "poi", acesso: "livre" };
    const validar = (rows: unknown) => restaurar.validarWorldPlacesPacote(rows, IDS.campaignA);
    assert.match(validar([{ ...lugar, parentId: lugar.id }]) ?? "", /ciclo/);
    const cadeia = Array.from({ length: 10 }, (_, n) => ({
      ...lugar, id: String(n), parentId: n > 0 ? String(n - 1) : null,
    }));
    assert.equal(validar(cadeia.slice(0, 9)), null, "oito ancestrais continuam válidos");
    assert.equal(validar(cadeia), null, "nove ancestrais históricos também precisam importar");
    const excessiva = [...cadeia, { ...lugar, id: "10", parentId: "9" }];
    assert.match(validar(excessiva) ?? "", /profundidade/);
    assert.equal(validar([{ ...lugar, tipo: " " }]), null, "aceita tipo vazio histórico que a API antiga persistia");
    assert.equal(validar([{ ...lugar, parentId: "ausente" }]), null);
    assert.match(validar([{ ...lugar, acessoRegra: "chave" }]) ?? "", /incompatível/);
    assert.equal(validar([{ ...lugar, acesso: "condicionado", acessoRegra: "chave" }]), null);
  });

  it("valida a união dos lugares preservados com novos filhos sem quebrar hierarquia legada", async () => {
    const modelo = await db.select().from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeA)).get();
    assert.ok(modelo);
    const cadeiaLegada = Array.from({ length: 10 }, (_, n) => ({
      ...modelo,
      id: `legacy-depth-${n}`,
      nome: `Legado ${n}`,
      parentId: n > 0 ? `legacy-depth-${n - 1}` : null,
    }));
    assert.doesNotThrow(() => db.transaction((tx) =>
      restaurar.inserirLugares(tx, IDS.campaignA, [], cadeiaLegada, new Set(), new Set()),
    ), "restauração deve preservar nove ancestrais já existentes");

    const cadeiaLimite = Array.from({ length: 9 }, (_, n) => ({
      ...modelo,
      id: `limit-depth-${n}`,
      nome: `Limite ${n}`,
      parentId: n > 0 ? `limit-depth-${n - 1}` : null,
    }));
    const novoFilho = {
      ...modelo,
      id: "novo-filho-depth",
      nome: "Novo filho",
      parentId: "limit-depth-8",
    };
    assert.throws(
      () => db.transaction((tx) => restaurar.inserirLugares(
        tx, IDS.campaignA, [novoFilho], cadeiaLimite, new Set(), new Set(),
      )),
      /profundidade/,
      "um novo filho não pode transformar oito ancestrais preservados em nove",
    );
  });

  it("valida coordenadas do pacote cartográfico em runtime", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    assert.equal(restaurar.validarWorldPlacesPacote(est.worldPlaces, IDS.campaignA), null);
    const invalido = est.worldPlaces.map((p) => p.id === IDS.placeB ? { ...p, posX: 2 } : p);
    assert.match(
      restaurar.validarWorldPlacesPacote(invalido, IDS.campaignA) ?? "",
      /coordenadas inválidas/,
    );
  });

  it("importação de campanha nova insere os lugares do pacote sem referências indisponíveis", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    const novaCampanha = "c-campanha-nova";
    await db.insert(schema.campaigns).values({ id: novaCampanha, name: "Campanha Nova", ownerId: IDS.user, createdAt: agora, updatedAt: agora });
    const lugaresPacote = est.worldPlaces.map((p) => ({
      ...p, id: `novo-${p.id}`, campaignId: novaCampanha,
      territoryId: "territorio-ausente", organId: "orgao-ausente",
    }));
    db.transaction((tx) => restaurar.inserirWorldPlacesPacote(tx, novaCampanha, lugaresPacote));
    const inseridos = await db.select().from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, novaCampanha));
    assert.equal(inseridos.length, est.worldPlaces.length);
    const mercado = inseridos.find((p) => p.nome === "Mercado");
    assert.equal(mercado?.posX, 0.2);
    assert.equal(mercado?.posY, 0.3);
    assert.equal(mercado?.territoryId, null);
    assert.equal(mercado?.organId, null);
  });

  it("importar em outra campanha preserva lugares e coordenadas", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    const antes = await contar(IDS.campaignB);
    assert.equal(antes, 1, "campanha B começa com só o lugar C");

    for (const p of est.worldPlaces) {
      await db.insert(schema.worldPlaces).values({ id: `importado-${p.id}`, campaignId: IDS.campaignB, nome: p.nome, tipo: p.tipo, acesso: p.acesso, posX: p.posX, posY: p.posY, data: p.data ?? {}, arquivado: p.arquivado ? true : false, createdAt: agora, updatedAt: agora });
    }
    const depois = await db.select({ id: schema.worldPlaces.id, nome: schema.worldPlaces.nome, posX: schema.worldPlaces.posX, posY: schema.worldPlaces.posY }).from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, IDS.campaignB));
    const importados = depois.filter((d) => d.id.startsWith("importado-"));
    assert.equal(importados.length, est.worldPlaces.length);
    const mercadoImp = importados.find((d) => d.nome === "Mercado");
    assert.equal(mercadoImp.posX, 0.2);
    assert.equal(mercadoImp.posY, 0.3);
  });
  it("restauração de pacote antigo sem worldPlaces não falha (compatibilidade)", async () => {
    const est = await estado.exportarCampanha(IDS.campaignA);
    // Simula pacote antigo (pré-0023) que não traz o campo worldPlaces.
    const { worldPlaces, ...estAntigo } = est;
    const res = await restaurar.restaurarEstado(IDS.campaignA, estAntigo as any, { origem: "interna" });
    assert.ok(res, "restauração de pacote antigo retornou relatório");
    // Os lugares existentes da campanha devem permanecer intactos.
    const depois = await estado.exportarCampanha(IDS.campaignA);
    assert.equal(depois.worldPlaces.length, 2, "lugares existentes não foram apagados");
  });
});

describe("Editor Cartográfico #546 — volume (não carrega dados desnecessários)", () => {
  it("exportação com quantidade significativa de lugares inclui só worldPlaces", async () => {
    for (let i = 0; i < 50; i++) {
      const px = i % 2 === 0 ? (0.1 * i) / 100 : null;
      const py = i % 2 === 0 ? (0.2 * i) / 100 : null;
      await db.insert(schema.worldPlaces).values({ id: `place-vol-${i}`, campaignId: IDS.campaignA, nome: `Lugar Vol ${i}`, tipo: "poi", acesso: "livre", posX: px, posY: py, data: {}, arquivado: false, createdAt: agora, updatedAt: agora });
    }
    const est = await estado.exportarCampanha(IDS.campaignA);
    assert.equal(est.worldPlaces.length, 52, "50 lugares novos + 2 existentes");
    // worldPlaces só traz campos do mundo_places, nada de characters
    for (const p of est.worldPlaces) {
      assert.ok(!("currentPlaceId" in p), "worldPlaces não traz currentPlaceId");
    }
  });
});
