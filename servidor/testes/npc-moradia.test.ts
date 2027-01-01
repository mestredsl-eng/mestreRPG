import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

const CAMPANHA = "cmp-npc-moradia";
const USUARIO = "usr-npc-moradia";
const MEMBRESIA = "mem-npc-moradia";
const NPC = "char-npc-moradia";
const NPC_SEM_CASA = "char-npc-sem-casa";
const NPC_CASA_SEM_ORIGEM = "char-npc-casa-sem-origem";
const LOCADOR = "char-locador-moradia";
const IMOVEL = "prop-npc-moradia";
const LUGAR = "place-npc-moradia";
const ORIGEM_SEM_CASA = "place-npc-sem-casa";
const LUGAR_CASA_SEM_ORIGEM = "place-npc-casa-sem-origem";
const IMOVEL_CASA_SEM_ORIGEM = "prop-npc-casa-sem-origem";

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
    {
      id: NPC_SEM_CASA, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC sem imóvel", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: ORIGEM_SEM_CASA,
      createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC_CASA_SEM_ORIGEM, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC com casa e sem posição", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: null,
      createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.worldPlaces).values({
    id: LUGAR, campaignId: CAMPANHA, nome: "Residência arquivada",
    tipo: "residencia", acesso: "livre", data: {}, arquivado: true,
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.worldPlaces).values({
    id: ORIGEM_SEM_CASA, campaignId: CAMPANHA, nome: "Local atual do NPC",
    tipo: "poi", acesso: "livre", data: {}, arquivado: false,
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.worldPlaces).values({
    id: LUGAR_CASA_SEM_ORIGEM, campaignId: CAMPANHA, nome: "Casa do NPC sem posição",
    tipo: "residencia", acesso: "livre", data: {}, arquivado: false,
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.properties).values({
    id: IMOVEL_CASA_SEM_ORIGEM, campaignId: CAMPANHA,
    worldPlaceId: LUGAR_CASA_SEM_ORIGEM,
    tipo: "casa", characterId: NPC_CASA_SEM_ORIGEM, status: "disponivel",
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
      .where(eq(schema.characters.id, NPC)).get();
    assert.equal(personagem?.residencePropertyId, null);
    const estadoMoradia = (personagem?.data as Record<string, unknown> | undefined)?.__moradiaStatus as Record<string, unknown> | undefined;
    assert.deepEqual(estadoMoradia, {
      status: "bloqueada",
      motivo: "origem_fisica_ausente",
      desdeMundoMs: 123456,
    });

    const evento = db.select().from(schema.civilRegistryEvents)
      .where(and(
        eq(schema.civilRegistryEvents.campaignId, CAMPANHA),
        eq(schema.civilRegistryEvents.characterId, NPC),
        eq(schema.civilRegistryEvents.acao, "imovel.morador_sair"),
      )).get();
    assert.ok(evento, "invalidação de residência deve emitir evento civil");
    assert.deepEqual(evento?.depois, { residencePropertyId: null, motivo: "local_residencial_indisponivel" });

    const auditoria = db.select().from(schema.auditLogs)
      .where(and(
        eq(schema.auditLogs.campaignId, CAMPANHA),
        eq(schema.auditLogs.action, "npc.moradia_vinculo_invalidado"),
      )).get();
    assert.ok(auditoria, "invalidação também deve ser auditada");

    const alerta = db.select().from(schema.auditLogs)
      .where(and(
        eq(schema.auditLogs.campaignId, CAMPANHA),
        eq(schema.auditLogs.action, "npc.moradia_sem_solucao"),
      )).get();
    assert.equal((alerta?.detail as Record<string, unknown> | undefined)?.severidade, "critica");
    assert.equal((alerta?.detail as Record<string, unknown> | undefined)?.motivo, "origem_fisica_ausente");
  });

  it("vincula imóvel existente quando não há currentPlaceId sem teletransportar o NPC", () => {
    const resultado = db.transaction((tx) =>
      assegurarMoradiaNpcNaTx(tx, CAMPANHA, NPC_CASA_SEM_ORIGEM, 345000),
    );
    assert.equal(resultado, IMOVEL_CASA_SEM_ORIGEM);
    const personagem = db.select().from(schema.characters)
      .where(eq(schema.characters.id, NPC_CASA_SEM_ORIGEM)).get();
    assert.equal(personagem?.residencePropertyId, IMOVEL_CASA_SEM_ORIGEM);
    assert.equal(personagem?.currentPlaceId, null, "a atribuição de residência não pode teletransportar o NPC");
    const propriedade = db.select().from(schema.properties)
      .where(eq(schema.properties.id, IMOVEL_CASA_SEM_ORIGEM)).get();
    assert.equal(propriedade?.status, "ocupado");
    const evento = db.select().from(schema.civilRegistryEvents)
      .where(and(
        eq(schema.civilRegistryEvents.campaignId, CAMPANHA),
        eq(schema.civilRegistryEvents.characterId, NPC_CASA_SEM_ORIGEM),
        eq(schema.civilRegistryEvents.acao, "imovel.morar"),
      )).get();
    assert.equal((evento?.depois as Record<string, unknown> | undefined)?.origemFisicaAusente, true);
    assert.equal((evento?.depois as Record<string, unknown> | undefined)?.deslocamentoRealizado, false);
  });

  it("registra bloqueio crítico quando há origem física, mas nenhum imóvel residencial próprio/locado", () => {
    const resultado = db.transaction((tx) =>
      assegurarMoradiaNpcNaTx(tx, CAMPANHA, NPC_SEM_CASA, 345678),
    );
    assert.equal(resultado, null);
    const personagem = db.select().from(schema.characters)
      .where(eq(schema.characters.id, NPC_SEM_CASA)).get();
    const estado = (personagem?.data as Record<string, unknown> | undefined)?.__moradiaStatus as Record<string, unknown> | undefined;
    assert.deepEqual(estado, {
      status: "bloqueada",
      motivo: "sem_moradia_propria_ou_locada_alcancavel",
      desdeMundoMs: 345678,
    });
    const alerta = db.select().from(schema.auditLogs)
      .where(and(
        eq(schema.auditLogs.campaignId, CAMPANHA),
        eq(schema.auditLogs.action, "npc.moradia_sem_solucao"),
      )).all().find((linha) =>
        (linha.detail as Record<string, unknown> | null)?.characterId === NPC_SEM_CASA);
    assert.equal((alerta?.detail as Record<string, unknown> | undefined)?.severidade, "critica");
  });

  it("limpa o alerta quando o NPC volta a ter moradia cadastrada e válida", () => {
    const agora = new Date();
    const lugarValido = "place-npc-moradia-valido";
    const imovelValido = "prop-npc-moradia-valido";
    db.insert(schema.worldPlaces).values({
      id: lugarValido, campaignId: CAMPANHA, nome: "Residência válida",
      tipo: "residencia", acesso: "livre", data: {}, arquivado: false,
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.properties).values({
      id: imovelValido, campaignId: CAMPANHA, worldPlaceId: lugarValido,
      tipo: "casa", characterId: NPC, status: "disponivel",
      createdAt: agora, updatedAt: agora,
    }).run();
    db.update(schema.characters).set({ residencePropertyId: imovelValido, updatedAt: agora })
      .where(eq(schema.characters.id, NPC)).run();

    const resultado = db.transaction((tx) =>
      assegurarMoradiaNpcNaTx(tx, CAMPANHA, NPC, 234567),
    );
    assert.equal(resultado, imovelValido);
    const personagem = db.select().from(schema.characters)
      .where(eq(schema.characters.id, NPC)).get();
    assert.equal((personagem?.data as Record<string, unknown> | undefined)?.__moradiaStatus, undefined);
    const resolucao = db.select().from(schema.auditLogs)
      .where(and(
        eq(schema.auditLogs.campaignId, CAMPANHA),
        eq(schema.auditLogs.action, "npc.moradia_solucao_encontrada"),
      )).get();
    assert.ok(resolucao, "a recuperação deve limpar e auditar o alerta");
  });
});
