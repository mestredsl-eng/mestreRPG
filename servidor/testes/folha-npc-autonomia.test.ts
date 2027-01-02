import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

const CAMPANHA = "cmp-folha-npc-optin";
const USUARIO = "usr-folha-npc-optin";
const MEMBRESIA = "mem-folha-npc-optin";
const NPC = "char-folha-npc";
const JOGADOR = "char-folha-jogador";
const NPC_BLOQUEADO = "char-folha-npc-bloqueado";
const NPC_EXISTENTE = "char-folha-npc-existente";

let db: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema: typeof import("../src/db/schema.js");
let contaCorrentePersonagemNaTx: typeof import("../src/lib/folha.js")["contaCorrentePersonagemNaTx"];

before(async () => {
  const temporario = await criarBancoTemporario();
  db = temporario.db;
  schema = await import("../src/db/schema.js");
  ({ contaCorrentePersonagemNaTx } = await import("../src/lib/folha.js"));

  const agora = new Date();
  db.insert(schema.users).values({
    id: USUARIO, username: "folha-npc-optin-test", passwordHash: "x",
    createdAt: agora, updatedAt: agora,
  }).run();
  db.insert(schema.campaigns).values({
    id: CAMPANHA, name: "Teste conta de folha NPC", ownerId: USUARIO,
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
      name: "Funcionário NPC", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, createdAt: agora, updatedAt: agora,
    },
    {
      id: JOGADOR, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "Funcionário jogador", data: {}, overrides: {}, status: "aprovada",
      isNpc: false, createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC_BLOQUEADO, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC com despesas bloqueadas", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC_EXISTENTE, campaignId: CAMPANHA, membershipId: MEMBRESIA,
      name: "NPC com conta antiga", data: {}, overrides: {}, status: "aprovada",
      isNpc: true, createdAt: agora, updatedAt: agora,
    },
  ]).run();
  db.insert(schema.financialAccounts).values([
    {
      id: "acc-npc-bloqueado", campaignId: CAMPANHA, characterId: NPC_BLOQUEADO,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta bloqueada", currency: "BRL", balanceCents: 0,
      data: { npcAutonomia: false }, createdAt: agora, updatedAt: agora,
    },
    {
      id: "acc-npc-existente", campaignId: CAMPANHA, characterId: NPC_EXISTENTE,
      shopId: null, companyId: null, territoryId: null, type: "banco",
      name: "Conta antiga", currency: "BRL", balanceCents: 2500,
      data: {}, createdAt: agora, updatedAt: agora,
    },
  ]).run();
});

after(async () => {
  await fecharBanco();
});

describe("opt-in financeiro criado pela folha", () => {
  it("habilita despesas autônomas na conta criada para NPC, mas não na de jogador", () => {
    const contaNpc = db.transaction((tx) =>
      contaCorrentePersonagemNaTx(tx, CAMPANHA, NPC, "BRL"),
    );
    assert.notEqual(contaNpc, "conta_ambigua");
    if (contaNpc === "conta_ambigua") return;
    assert.equal(contaNpc.type, "banco");
    assert.equal((contaNpc.data as Record<string, unknown>).npcAutonomia, true);

    const contaJogador = db.transaction((tx) =>
      contaCorrentePersonagemNaTx(tx, CAMPANHA, JOGADOR, "BRL"),
    );
    assert.notEqual(contaJogador, "conta_ambigua");
    if (contaJogador === "conta_ambigua") return;
    assert.equal((contaJogador.data as Record<string, unknown>).npcAutonomia, undefined);
    assert.deepEqual(contaJogador.data, {});
  });

  it("habilita conta antiga de NPC quando não há escolha explícita anterior", () => {
    const conta = db.transaction((tx) =>
      contaCorrentePersonagemNaTx(tx, CAMPANHA, NPC_EXISTENTE, "BRL"),
    );
    assert.notEqual(conta, "conta_ambigua");
    if (conta === "conta_ambigua") return;
    assert.equal((conta.data as Record<string, unknown>).npcAutonomia, true);
    const persistida = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-npc-existente")).get();
    assert.equal((persistida?.data as Record<string, unknown>).npcAutonomia, true);
  });

  it("respeita bloqueio explícito do Mestre em conta existente", () => {
    const conta = db.transaction((tx) =>
      contaCorrentePersonagemNaTx(tx, CAMPANHA, NPC_BLOQUEADO, "BRL"),
    );
    assert.notEqual(conta, "conta_ambigua");
    if (conta === "conta_ambigua") return;
    assert.equal((conta.data as Record<string, unknown>).npcAutonomia, false);
    const persistida = db.select().from(schema.financialAccounts)
      .where(eq(schema.financialAccounts.id, "acc-npc-bloqueado")).get();
    assert.equal((persistida?.data as Record<string, unknown>).npcAutonomia, false);
  });
});
