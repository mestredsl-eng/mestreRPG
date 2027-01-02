import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

const CAMPANHA = "cmp-npc-locacao";
const USUARIO = "usr-npc-locacao";
const MEMBRESIA = "mem-npc-locacao";
const NPC = "char-npc-locatario";
const LOCADOR = "char-locador";
const IMOVEL = "prop-disponivel";
const IMOVEL_ALUGADO = "prop-alugado";
const LUGAR = "place-residencia";
const ORIGEM = "place-origem-npc";

let db: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema: typeof import("../src/db/schema.js");
let contratarLocacaoNpcNaTx: typeof import("../src/lib/npc-moradia.js")["contratarLocacaoNpcNaTx"];

before(async () => {
  const temporario = await criarBancoTemporario();
  db = temporario.db;
  schema = await import("../src/db/schema.js");
  ({ contratarLocacaoNpcNaTx } = await import("../src/lib/npc-moradia.js"));

  const agora = new Date();
  db.insert(schema.users).values({
    id: USUARIO, username: "npc-locacao-test", passwordHash: "x",
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.campaigns).values({
    id: CAMPANHA, name: "Teste locação NPC", ownerId: USUARIO,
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
      isNpc: true, currentPlaceId: ORIGEM, createdAt: agora, updatedAt: agora,
    },
    {
      id: LOCADOR, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Locador", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: null, createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.worldPlaces).values([
    {
      id: LUGAR, campaignId: CAMPANHA, nome: "Edifício residencial",
      tipo: "residencia", acesso: "livre", data: {}, arquivado: false,
      createdAt: agora, updatedAt: agora,
    },
    {
      id: ORIGEM, campaignId: CAMPANHA, nome: "Local atual do NPC",
      tipo: "poi", acesso: "livre", data: {}, arquivado: false,
      createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.properties).values([
    {
      id: IMOVEL, campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "apartamento", characterId: LOCADOR,
      occupantCharacterId: null, aluguelCents: 12500,
      aluguelPeriodicidade: "mensal", status: "disponivel",
      createdAt: agora, updatedAt: agora,
    },
    {
      id: IMOVEL_ALUGADO, campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "casa", characterId: LOCADOR,
      occupantCharacterId: null, aluguelCents: 20000,
      aluguelPeriodicidade: "mensal", status: "alugado",
      createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.financialAccounts).values([
    {
      id: "acc-npc", campaignId: CAMPANHA, characterId: NPC,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta NPC", currency: "BRL", balanceCents: 200000,
      data: { npcAutonomia: true }, createdAt: agora, updatedAt: agora,
    },
    {
      id: "acc-locador", campaignId: CAMPANHA, characterId: LOCADOR,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta do locador", currency: "BRL", balanceCents: 50000,
      data: {}, createdAt: agora, updatedAt: agora,
    },
  ]).run();
});

after(async () => {
  await fecharBanco();
});

describe("nova locação por iniciativa do NPC com caução", () => {
  it("celebra contrato, paga caução + primeiro aluguel, atualiza imóvel e NPC", () => {
    const mundoMs = 1000;
    const resultado = db.transaction((tx) =>
      contratarLocacaoNpcNaTx(tx, CAMPANHA, NPC, mundoMs));

    assert.equal(resultado.contratado, true);
    assert.equal(resultado.motivo, "contratado");
    assert.equal(resultado.propertyId, IMOVEL);
    assert.equal(resultado.caucaoCents, 12500);
    assert.equal(resultado.primeiroAluguelCents, 12500);

    // Imóvel atualizado: alugado, ocupante = NPC
    const prop = db.select().from(schema.properties)
      .where(eq(schema.properties.id, IMOVEL)).get();
    assert.equal(prop.status, "alugado");
    assert.equal(prop.occupantCharacterId, NPC);
    assert.equal(prop.aluguelCents, 12500);
    assert.equal(prop.aluguelPeriodicidade, "mensal");

    // NPC tem residencePropertyId
    const npcAtualizado = db.select().from(schema.characters)
      .where(eq(schema.characters.id, NPC)).get();
    assert.equal(npcAtualizado.residencePropertyId, IMOVEL);

    // Saldo do NPC: 200000 - 12500 (caução) - 12500 (aluguel) = 175000
    const contaNpc = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-npc")).get();
    assert.equal(contaNpc.balanceCents, 175000);

    // Saldo do locador: 50000 + 12500 + 12500 = 75000
    const contaLocador = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-locador")).get();
    assert.equal(contaLocador.balanceCents, 75000);

    // Duas pernas de ledger (caução + aluguel) + crédito ao locador = 3 transações
    const txs = db.select().from(schema.moneyTransactions)
      .where(eq(schema.moneyTransactions.campaignId, CAMPANHA)).all();
    assert.equal(txs.length, 3);
    assert.ok(txs.some((t) => t.kind === "imovel_caucao" && t.amountCents === -12500));
    assert.ok(txs.some((t) => t.kind === "imovel_aluguel" && t.amountCents === -12500));
    assert.ok(txs.some((t) => t.kind === "imovel_aluguel" && t.amountCents === 25000));

    // Pedido de imóvel gravado para idempotência
    const pedidos = db.select().from(schema.propertyRequests)
      .where(eq(schema.propertyRequests.op, "locar")).all();
    assert.equal(pedidos.length, 1);
    assert.equal(pedidos[0].propertyId, IMOVEL);
  });

  it("NPC com contrato existente retorna contrato_existente", () => {
    const mundoMs = 1000;
    // O mesmo NPC já tem contrato do teste anterior
    const resultado = db.transaction((tx) =>
      contratarLocacaoNpcNaTx(tx, CAMPANHA, NPC, mundoMs));
    assert.equal(resultado.contratado, false);
    assert.equal(resultado.motivo, "contrato_existente");
    assert.equal(resultado.propertyId, IMOVEL);
  });

  it("NPC sem conta com opt-in retorna sem_optin", () => {
    const mundoMs = 1000;
    db.insert(schema.characters).values({
      id: "char-sem-conta", campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC sem conta", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: ORIGEM, createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();

    const resultado = db.transaction((tx) =>
      contratarLocacaoNpcNaTx(tx, CAMPANHA, "char-sem-conta", mundoMs));
    assert.equal(resultado.contratado, false);
    assert.equal(resultado.motivo, "sem_optin");
  });

  it("NPC sem saldo suficiente retorna sem_saldo_para_caucao", () => {
    const mundoMs = 1000;
    // Adiciona um imóvel disponível para que o teste chegue até a verificação de saldo
    db.insert(schema.properties).values({
      id: "prop-para-teste-saldo", campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "apartamento", characterId: LOCADOR,
      occupantCharacterId: null, aluguelCents: 50000,
      aluguelPeriodicidade: "mensal", status: "disponivel",
      createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();
    db.insert(schema.characters).values({
      id: "char-sem-saldo", campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC sem saldo", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: ORIGEM, createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();
    db.insert(schema.financialAccounts).values({
      id: "acc-sem-saldo", campaignId: CAMPANHA, characterId: "char-sem-saldo",
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta sem saldo", currency: "BRL", balanceCents: 1000,
      data: { npcAutonomia: true }, createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();

    const resultado = db.transaction((tx) =>
      contratarLocacaoNpcNaTx(tx, CAMPANHA, "char-sem-saldo", mundoMs));
    assert.equal(resultado.contratado, false);
    assert.equal(resultado.motivo, "sem_saldo_para_caucao");
  });

  it("sem imóvel disponível retorna sem_imovel_disponivel", () => {
    const mundoMs = 1000;
    // Marca o imóvel do teste anterior como alugado para não haver disponíveis
    db.update(schema.properties).set({ status: "alugado", updatedAt: new Date(mundoMs) })
      .where(eq(schema.properties.id, "prop-para-teste-saldo")).run();
    // IMOVEL já foi alugado no teste 1, IMOVEL_ALUGADO já era alugado,
    // prop-para-teste-saldo agora também está alugado → nenhum disponível
    db.insert(schema.characters).values({
      id: "char-sem-imovel", campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC sem imóvel disp", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: ORIGEM, createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();
    db.insert(schema.financialAccounts).values({
      id: "acc-sem-imovel", campaignId: CAMPANHA, characterId: "char-sem-imovel",
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta NPC 2", currency: "BRL", balanceCents: 500000,
      data: { npcAutonomia: true }, createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();

    const resultado = db.transaction((tx) =>
      contratarLocacaoNpcNaTx(tx, CAMPANHA, "char-sem-imovel", mundoMs));
    assert.equal(resultado.contratado, false);
    assert.equal(resultado.motivo, "sem_imovel_disponivel");
  });

  it("moeda incompatível entre NPC e locador retorna moeda_incompativel", () => {
    const mundoMs = 1000;
    db.insert(schema.properties).values({
      id: "prop-moeda-dif", campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "apartamento", characterId: LOCADOR,
      occupantCharacterId: null, aluguelCents: 10000,
      aluguelPeriodicidade: "mensal", status: "disponivel",
      createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();
    db.insert(schema.characters).values({
      id: "char-usd", campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC USD", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: ORIGEM, createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();
    db.insert(schema.financialAccounts).values({
      id: "acc-usd-npc", campaignId: CAMPANHA, characterId: "char-usd",
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta USD NPC", currency: "USD", balanceCents: 500000,
      data: { npcAutonomia: true }, createdAt: new Date(mundoMs), updatedAt: new Date(mundoMs),
    }).run();

    const resultado = db.transaction((tx) =>
      contratarLocacaoNpcNaTx(tx, CAMPANHA, "char-usd", mundoMs));
    assert.equal(resultado.contratado, false);
    assert.equal(resultado.motivo, "moeda_incompativel");
  });
});
