import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

const CAMPANHA = "cmp-npc-aluguel";
const USUARIO = "usr-npc-aluguel";
const MEMBRESIA = "mem-npc-aluguel";
const LOCADOR = "char-locador-aluguel";
const NPC = "char-locatario-aluguel";
const NPC_SEM_SALDO = "char-locatario-sem-saldo";
const NPC_ATRASO = "char-locatario-atraso";
const NPC_GRATUITO = "char-locatario-gratuito";
const LUGAR = "place-npc-aluguel";
const IMOVEL = "prop-npc-aluguel";
const IMOVEL_SEM_SALDO = "prop-npc-aluguel-sem-saldo";
const IMOVEL_ATRASO = "prop-npc-aluguel-atraso";
const IMOVEL_GRATUITO = "prop-npc-aluguel-gratuito";
const IMOVEL_ENCERRAMENTO = "prop-npc-aluguel-encerramento";

let db: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema: typeof import("../src/db/schema.js");
let liquidarAluguelNpcNaTx: typeof import("../src/lib/npc-aluguel.js")["liquidarAluguelNpcNaTx"];
let DIA_MUNDO_MS: number;

before(async () => {
  const temporario = await criarBancoTemporario();
  db = temporario.db;
  schema = await import("../src/db/schema.js");
  ({ liquidarAluguelNpcNaTx } = await import("../src/lib/npc-aluguel.js"));
  ({ DIA_MUNDO_MS } = await import("../src/lib/fase-temporal-mundo.js"));

  const agora = new Date();
  db.insert(schema.users).values({
    id: USUARIO, username: "npc-aluguel-test", passwordHash: "x",
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.campaigns).values({
    id: CAMPANHA, name: "Teste aluguel NPC", ownerId: USUARIO,
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.memberships).values({
    id: MEMBRESIA, campaignId: CAMPANHA, userId: USUARIO,
    role: "mestre", status: "ativo", permissions: {},
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.characters).values([
    {
      id: LOCADOR, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Locador NPC", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: LUGAR, createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Locatário NPC", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: LUGAR, residencePropertyId: IMOVEL,
      createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC_SEM_SALDO, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Locatário sem saldo", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: LUGAR, residencePropertyId: IMOVEL_SEM_SALDO,
      createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC_ATRASO, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Locatário com atraso", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: LUGAR, residencePropertyId: IMOVEL_ATRASO,
      createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC_GRATUITO, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Locatário gratuito", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, currentPlaceId: LUGAR, residencePropertyId: IMOVEL_GRATUITO,
      createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.worldPlaces).values({
    id: LUGAR, campaignId: CAMPANHA, nome: "Edifício residencial",
    tipo: "residencia", acesso: "livre", data: {}, arquivado: false,
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.properties).values([
    {
      id: IMOVEL, campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "apartamento", characterId: LOCADOR,
      occupantCharacterId: NPC, aluguelCents: 12500,
      aluguelPeriodicidade: "mensal", status: "alugado",
      createdAt: agora, updatedAt: agora,
    },
    {
      id: IMOVEL_SEM_SALDO, campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "casa", characterId: LOCADOR,
      occupantCharacterId: NPC_SEM_SALDO, aluguelCents: 50000,
      aluguelPeriodicidade: "mensal", status: "alugado",
      createdAt: agora, updatedAt: agora,
    },
    {
      id: IMOVEL_ATRASO, campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "apartamento", characterId: LOCADOR,
      occupantCharacterId: NPC_ATRASO, aluguelCents: 10000,
      aluguelPeriodicidade: "mensal", status: "alugado",
      createdAt: agora, updatedAt: agora,
    },
    {
      id: IMOVEL_GRATUITO, campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "apartamento", characterId: LOCADOR,
      occupantCharacterId: NPC_GRATUITO, aluguelCents: 0,
      aluguelPeriodicidade: "mensal", status: "alugado",
      createdAt: agora, updatedAt: agora,
    },
    {
      id: IMOVEL_ENCERRAMENTO, campaignId: CAMPANHA, worldPlaceId: LUGAR,
      tipo: "apartamento", characterId: LOCADOR,
      occupantCharacterId: NPC_SEM_SALDO, aluguelCents: 50000,
      aluguelPeriodicidade: "mensal", status: "alugado",
      createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.financialAccounts).values([
    {
      id: "acc-locador", campaignId: CAMPANHA, characterId: LOCADOR,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta do locador", currency: "BRL", balanceCents: 10000,
      data: {}, createdAt: agora, updatedAt: agora,
    },
    {
      id: "acc-locatario", campaignId: CAMPANHA, characterId: NPC,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta do locatário", currency: "BRL", balanceCents: 100000,
      data: { npcAutonomia: true }, createdAt: agora, updatedAt: agora,
    },
    {
      id: "acc-locatario-sem-saldo", campaignId: CAMPANHA, characterId: NPC_SEM_SALDO,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta sem saldo", currency: "BRL", balanceCents: 10000,
      data: { npcAutonomia: true }, createdAt: agora, updatedAt: agora,
    },
    {
      id: "acc-locatario-atraso", campaignId: CAMPANHA, characterId: NPC_ATRASO,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta para atraso", currency: "BRL", balanceCents: 100000,
      data: { npcAutonomia: true }, createdAt: agora, updatedAt: agora,
    },
  ]).run();
});

after(async () => {
  await fecharBanco();
});

describe("pagamento autônomo de aluguel NPC", () => {
  it("ancora o contrato, paga por período e não duplica no retry", () => {
    const inicio = 1000;
    let dadosNpc: Record<string, unknown> = {};

    const primeiraLeitura = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC, inicio, dadosNpc),
    );
    dadosNpc = primeiraLeitura.dados;
    assert.equal(primeiraLeitura.parcelasPagas, 0);
    assert.equal(primeiraLeitura.status, "em_dia");
    assert.equal(db.select().from(schema.moneyTransactions).all().length, 0,
      "não deve cobrar retroativamente no primeiro tick");

    const vencimento = inicio + 30 * DIA_MUNDO_MS;
    const pagamento = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC, vencimento, dadosNpc),
    );
    dadosNpc = pagamento.dados;
    assert.equal(pagamento.parcelasPagas, 1);
    assert.equal(pagamento.status, "em_dia");

    const contaNpc = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-locatario")).get();
    const contaLocador = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-locador")).get();
    assert.equal(contaNpc?.balanceCents, 87500);
    assert.equal(contaLocador?.balanceCents, 22500);

    const pernas = db.select().from(schema.moneyTransactions).where(and(
      eq(schema.moneyTransactions.campaignId, CAMPANHA),
      eq(schema.moneyTransactions.kind, "imovel_aluguel"),
    )).all();
    assert.equal(pernas.length, 2);
    assert.deepEqual(pernas.map((perna) => perna.amountCents).sort((a, b) => a! - b!), [-12500, 12500]);

    const retry = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC, vencimento, dadosNpc),
    );
    dadosNpc = retry.dados;
    assert.equal(retry.parcelasPagas, 0);
    assert.equal(db.select().from(schema.moneyTransactions).where(eq(schema.moneyTransactions.kind, "imovel_aluguel")).all().length, 2,
      "repetir o mesmo instante não pode gerar outro débito/crédito");
  });

  it("mantém parcela inadimplente e liquida ao recuperar saldo", () => {
    const inicio = 5000;
    let dadosNpc: Record<string, unknown> = {};
    const primeiraLeitura = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_SEM_SALDO, inicio, dadosNpc),
    );
    dadosNpc = primeiraLeitura.dados;

    const vencimento = inicio + 30 * DIA_MUNDO_MS;
    const semSaldo = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_SEM_SALDO, vencimento, dadosNpc),
    );
    dadosNpc = semSaldo.dados;
    assert.equal(semSaldo.parcelasPagas, 0);
    assert.equal(semSaldo.status, "inadimplente");
    assert.equal(db.select().from(schema.moneyTransactions)
      .where(eq(schema.moneyTransactions.kind, "imovel_aluguel")).all().length, 2,
    "falha por saldo não pode gerar perna parcial");

    db.update(schema.financialAccounts).set({ balanceCents: 150000, updatedAt: new Date() })
      .where(eq(schema.financialAccounts.id, "acc-locatario-sem-saldo")).run();
    const regularizado = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_SEM_SALDO, vencimento, dadosNpc),
    );
    dadosNpc = regularizado.dados;
    assert.equal(regularizado.parcelasPagas, 1);
    assert.equal(regularizado.status, "em_dia");

    const contaNpc = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-locatario-sem-saldo")).get();
    const contaLocador = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-locador")).get();
    assert.equal(contaNpc?.balanceCents, 100000);
    assert.equal(contaLocador?.balanceCents, 72500);
    const auditoria = db.select().from(schema.auditLogs).where(and(
      eq(schema.auditLogs.campaignId, CAMPANHA),
      eq(schema.auditLogs.action, "npc.aluguel_estado"),
    )).all();
    assert.ok(auditoria.some((item) =>
      (item.detail as Record<string, unknown> | undefined)?.estadoNovo === "inadimplente"));
    assert.ok(db.select().from(schema.auditLogs).where(and(
      eq(schema.auditLogs.campaignId, CAMPANHA),
      eq(schema.auditLogs.action, "npc.aluguel_regularizado"),
    )).get());
  });

  it("trata locação gratuita como contrato válido sem exigir conta ou criar ledger", () => {
    const transacoesAntes = db.select().from(schema.moneyTransactions)
      .where(eq(schema.moneyTransactions.kind, "imovel_aluguel")).all().length;
    const resultado = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_GRATUITO, 7777, {}),
    );
    assert.equal(resultado.status, "sem_custo");
    assert.equal(resultado.parcelasPagas, 0);
    const estado = (resultado.dados.__moradiaPagamento ?? {}) as Record<string, unknown>;
    assert.equal(estado.status, "sem_custo");
    assert.equal(db.select().from(schema.moneyTransactions)
      .where(eq(schema.moneyTransactions.kind, "imovel_aluguel")).all().length, transacoesAntes,
    "locação gratuita não deve criar pernas financeiras");
  });

  it("preserva dívida de aluguel no histórico interno quando o vínculo residencial termina", () => {
    const inicio = 12000;
    db.update(schema.properties).set({
      status: "disponivel", occupantCharacterId: null, updatedAt: new Date(),
    }).where(eq(schema.properties.id, IMOVEL_SEM_SALDO)).run();
    db.update(schema.characters).set({
      residencePropertyId: IMOVEL_ENCERRAMENTO, updatedAt: new Date(),
    }).where(eq(schema.characters.id, NPC_SEM_SALDO)).run();
    db.update(schema.financialAccounts).set({ balanceCents: 10000, updatedAt: new Date() })
      .where(eq(schema.financialAccounts.id, "acc-locatario-sem-saldo")).run();
    let dadosNpc: Record<string, unknown> = {};
    const ancora = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_SEM_SALDO, inicio, dadosNpc),
    );
    dadosNpc = ancora.dados;
    const vencimento = inicio + 30 * DIA_MUNDO_MS;
    const inadimplente = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_SEM_SALDO, vencimento, dadosNpc),
    );
    dadosNpc = inadimplente.dados;
    assert.equal(inadimplente.status, "inadimplente");

    db.update(schema.characters).set({ residencePropertyId: null, updatedAt: new Date() })
      .where(eq(schema.characters.id, NPC_SEM_SALDO)).run();
    const encerrado = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_SEM_SALDO, vencimento + 1, dadosNpc),
    );
    dadosNpc = encerrado.dados;
    assert.equal(encerrado.status, "pendencia_locacao_encerrada");
    assert.equal("__moradiaPagamento" in dadosNpc, false);
    const pendencias = dadosNpc.__moradiaPendenciasAluguel as Array<Record<string, unknown>>;
    assert.equal(pendencias.length, 1);
    assert.equal(pendencias[0]?.status, "locacao_encerrada_com_pendencia");
    assert.equal(pendencias[0]?.atrasoCents, 50000);
    assert.equal(pendencias[0]?.propertyId, IMOVEL_ENCERRAMENTO);
    assert.ok(db.select().from(schema.auditLogs).where(and(
      eq(schema.auditLogs.campaignId, CAMPANHA),
      eq(schema.auditLogs.action, "npc.aluguel_estado"),
    )).all().some((item) =>
      (item.detail as Record<string, unknown> | undefined)?.estadoNovo === "locacao_encerrada_com_pendencia"));
  });

  it("limita parcelas atrasadas por tick e continua a recuperação sem perder o cursor", () => {
    const inicio = 9000;
    let dadosNpc: Record<string, unknown> = {};
    const ancora = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_ATRASO, inicio, dadosNpc),
    );
    dadosNpc = ancora.dados;

    const quatroMeses = inicio + 4 * 30 * DIA_MUNDO_MS;
    const primeiraRecuperacao = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_ATRASO, quatroMeses, dadosNpc),
    );
    dadosNpc = primeiraRecuperacao.dados;
    assert.equal(primeiraRecuperacao.parcelasPagas, 3);
    assert.equal(primeiraRecuperacao.status, "regularizando_atraso");
    assert.equal(db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-locatario-atraso")).get()?.balanceCents, 70000);

    const ultimaParcela = db.transaction((tx) =>
      liquidarAluguelNpcNaTx(tx, CAMPANHA, NPC_ATRASO, quatroMeses, dadosNpc),
    );
    dadosNpc = ultimaParcela.dados;
    assert.equal(ultimaParcela.parcelasPagas, 1);
    assert.equal(ultimaParcela.status, "em_dia");
    assert.equal(db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-locatario-atraso")).get()?.balanceCents, 60000);
  });
});
