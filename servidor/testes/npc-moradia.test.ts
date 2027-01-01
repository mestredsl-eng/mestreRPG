import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

const CAMPANHA = "cmp-npc-moradia";
const USUARIO = "usr-npc-moradia";
const MEMBRESIA = "mem-npc-moradia";
const NPC = "char-npc-moradia";
const LOCADOR = "char-locador-moradia";
const IMOVEL = "prop-npc-moradia";
const LUGAR = "place-npc-moradia";

let db: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema: typeof import("../src/db/schema.js");
let assegurarMoradiaNpcNaTx: typeof import("../src/lib/npc-moradia.js")["assegurarMoradiaNpcNaTx"];
let propriedadeElegivelParaMoradiaNpc: typeof import("../src/lib/npc-moradia.js")["propriedadeElegivelParaMoradiaNpc"];

before(async () => {
  const temporario = await criarBancoTemporario();
  db = temporario.db;
  schema = await import("../src/db/schema.js");
  // Importar somente depois de apontar MESTRE_BANCO para o SQLite descartável.
  ({ assegurarMoradiaNpcNaTx, propriedadeElegivelParaMoradiaNpc } =
    await import("../src/lib/npc-moradia.js"));

  const agora = new Date();
  db.insert(schema.users).values({
    id: USUARIO, username: "npc-moradia-test", passwordHash: "x",
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.campaigns).values({
    id: CAMPANHA, name: "Teste moradia NPC", ownerId: USUARIO,
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.memberships).values({
    id: MEMBRESIA, campaignId: CAMPANHA, userId: USUARIO,
    role: "mestre", status: "ativo", permissions: {},
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.characters).values([
    {
      id: NPC, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC Locatário", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: null, residencePropertyId: IMOVEL,
      createdAt: agora, updatedAt: agora,
    },
    {
      id: LOCADOR, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Locador", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: null,
      createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.worldPlaces).values({
    id: LUGAR, campaignId: CAMPANHA, nome: "Residência arquivada",
    tipo: "residencia", acesso: "livre", data: {}, arquivado: true,
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.properties).values({
    id: IMOVEL, campaignId: CAMPANHA, worldPlaceId: LUGAR,
    tipo: "apartamento", characterId: LOCADOR,
    occupantCharacterId: NPC, aluguelCents: 120000,
    aluguelPeriodicidade: "mensal", status: "alugado",
    createdAt: agora, updatedAt: agora,
  }).run();
});

after(async () => {
  await fecharBanco();
});

describe("moradia autônoma NPC — elegibilidade fail-closed", () => {
  it("aceita casa própria disponível ou compartilhada com moradores", () => {
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p1", tipo: "casa", status: "disponivel", characterId: "npc-1",
      occupantCharacterId: null, worldPlaceId: "place-1",
    }, "npc-1"), true);
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p2", tipo: "apartamento", status: "ocupado", characterId: "npc-1",
      occupantCharacterId: null, worldPlaceId: "place-2",
    }, "npc-1"), true);
  });

  it("aceita contrato de locação já existente do próprio NPC", () => {
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p3", tipo: "apartamento", status: "alugado", characterId: "npc-landlord",
      occupantCharacterId: "npc-1", worldPlaceId: "place-3",
    }, "npc-1"), true);
  });

  it("rejeita vínculo residencial cujo lugar foi arquivado", () => {
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p5", tipo: "casa", status: "disponivel", characterId: "npc-1",
      occupantCharacterId: null, worldPlaceId: "place-arquivado",
    }, "npc-1", true), false);
  });

  it("rejeita imóvel de terceiro, comercial, sem localização ou locado a outra pessoa", () => {
    const base = {
      id: "p4", tipo: "casa", status: "disponivel", characterId: "npc-2",
      occupantCharacterId: null, worldPlaceId: "place-4",
    };
    assert.equal(propriedadeElegivelParaMoradiaNpc(base, "npc-1"), false);
    assert.equal(propriedadeElegivelParaMoradiaNpc({ ...base, characterId: "npc-1", tipo: "comercial" }, "npc-1"), false);
    assert.equal(propriedadeElegivelParaMoradiaNpc({ ...base, characterId: "npc-1", worldPlaceId: null }, "npc-1"), false);
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      ...base, status: "alugado", occupantCharacterId: "npc-2",
    }, "npc-1"), false);
  });

  it("desvincula aluguel cujo lugar foi arquivado e registra saída civil/auditoria", () => {
    const resultado = db.transaction((tx) =>
      assegurarMoradiaNpcNaTx(tx, CAMPANHA, NPC, 123456),
    );
    assert.equal(resultado, null);

    const personagem = db.select().from(schema.characters)
      .where((await import("drizzle-orm")).eq(schema.characters.id, NPC)).get();
    assert.equal(personagem?.residencePropertyId, null);

    const evento = db.select().from(schema.civilRegistryEvents)
      .where((await import("drizzle-orm")).and(
        (await import("drizzle-orm")).eq(schema.civilRegistryEvents.campaignId, CAMPANHA),
        (await import("drizzle-orm")).eq(schema.civilRegistryEvents.characterId, NPC),
        (await import("drizzle-orm")).eq(schema.civilRegistryEvents.acao, "imovel.morador_sair"),
      )).get();
    assert.ok(evento, "invalidação de residência deve emitir evento civil");
    assert.deepEqual(evento?.depois, { residencePropertyId: null, motivo: "local_residencial_indisponivel" });

    const auditoria = db.select().from(schema.auditLogs)
      .where((await import("drizzle-orm")).and(
        (await import("drizzle-orm")).eq(schema.auditLogs.campaignId, CAMPANHA),
        (await import("drizzle-orm")).eq(schema.auditLogs.action, "npc.moradia_vinculo_invalidado"),
      )).get();
    assert.ok(auditoria, "invalidação também deve ser auditada");
  });
});
