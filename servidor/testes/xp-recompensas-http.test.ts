import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";
import { atorIdJogador } from "../src/lib/combate-identidade.js";
import {
  acoesRodadaXpVazias,
  criarSnapshotAvaliacaoXpRodada,
  type PerfilPersonagemXpRodada,
} from "../src/lib/xp-avaliacao-rodada.js";

const MESTRE_ID = "usr-xp-mestre";
const JOGADOR_ID = "usr-xp-jogador";
const JOGADOR_B_ID = "usr-xp-jogador-b";
const USUARIO_PONTE_ID = "usr-xp-ponte-externa";
const CAMPANHA_PONTE_ID = "cmp-xp-ponte-externa";
const MEM_JOGADOR = "mem-xp-jogador";
const PERSONAGEM_JOGADOR = "char-xp-jogador";
const MEM_JOGADOR_B = "mem-xp-jogador-b";
const PERSONAGEM_JOGADOR_C = "char-xp-jogador-c";
const ATOR_ANTI_FARM_A = atorIdJogador(MEM_JOGADOR, PERSONAGEM_JOGADOR);
const ATOR_ANTI_FARM_B = atorIdJogador(MEM_JOGADOR_B, PERSONAGEM_JOGADOR_C);
const NPC_BOSS_ANTI_FARM_ATIVO = "npc-xp-boss-antifarm-ativo";
const NPC_BOSS_ANTI_FARM_REVOGADO = "npc-xp-boss-antifarm-revogado";
const ENCONTRO_ANTI_FARM_ATIVO = "enc-xp-antifarm-ativo";
const ENCONTRO_ANTI_FARM_REVOGADO = "enc-xp-antifarm-revogado";
const CAMPANHA_ID = "cmp-xp-http";
const MEM_MESTRE = "mem-xp-mestre";
const PERSONAGEM_JOGADOR_B = "char-xp-jogador-b";
const ATOR_JOGADOR_A = atorIdJogador(MEM_JOGADOR, PERSONAGEM_JOGADOR);
const ATOR_JOGADOR_B = atorIdJogador(MEM_JOGADOR, PERSONAGEM_JOGADOR_B);
const ENCONTRO_MULTIFICHAS_ID = "enc-xp-multifichas-http";
const NPC_BOSS = "npc-xp-boss";
const NPC_BOSS_REJEICAO_ID = "npc-xp-boss-rejeicao";
const NPC_BOSS_MULTIFICHAS_ID = "npc-xp-boss-multifichas";
const ENCONTRO_ID = "enc-xp-http";
const ENCONTRO_DUPLICADO_ID = "enc-xp-duplicado-http";
const ENCONTRO_REJEICAO_ID = "enc-xp-rejeicao-http";
const TOKEN_MESTRE = "token-xp-mestre-secreto";
const TOKEN_JOGADOR = "token-xp-jogador-secreto";
const TOKEN_JOGADOR_B = "token-xp-jogador-b-secreto";

let db!: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema!: typeof import("../src/db/schema.js");
let servidor: Server | undefined;
let baseUrl = "";

const configuracao = {
  versao: 1,
  pesos: {
    quantidade: 1,
    impactoTatico: 1,
    objetivos: 1,
    momentoCritico: 0.08,
    controle: 0.10,
    suporte: 0.10,
    resultadoColetivo: 0.12,
  },
  bases: { boss: 100, mvp: 200, deus: 300 },
  multiplicadores: { dificuldade: 1, risco: 1 },
  arredondamentoTotal: "round",
} as const;

const payloadProposta = {
  requestId: "proposta-xp-http-0001",
  encontroId: ENCONTRO_ID,
  desafioCharacterId: NPC_BOSS,
  // Campo legado deliberadamente divergente: o servidor deve ignorá-lo e
  // usar os fatores derivados dos snapshots íntegros.
  fatoresRodada: [{ rodada: 1, dificuldade: 2, risco: 2 }],
  contribuicoes: [{
    characterId: PERSONAGEM_JOGADOR,
    justificativa: "Participou ativamente do combate e contribuiu para a derrota do Boss.",
  }],
};

const resolucao = {
  requestId: "atk-xp-http-0001",
  hash: "hash-atk-xp-http-0001",
  em: "2026-12-20T10:30:00.000Z",
  rodada: 1,
  atacante: {
    atorId: MEM_JOGADOR, nome: "Jogador", characterId: PERSONAGEM_JOGADOR,
  },
  alvo: {
    atorId: "npc:" + NPC_BOSS, nome: "Boss Teste", characterId: NPC_BOSS,
  },
  resultado: {
    sucesso: true,
    testes: [{ etapa: "armas_de_fogo", passou: true, pool: 3 }],
    defesa: { teste: null, esquivou: false, motivo: null },
    imunidade: false,
    dano: { quantidade: 1, lados: 20, resultados: [30], bruto: 30, protecao: 0, final: 30 },
  },
  danoHp: { antes: 30, depois: 0, morte: true, morteEm: "2026-12-20T10:30:00.000Z" },
  arma: { tipo: "arma_fogo", entryId: "arma-teste" },
  municaoConsumida: { itemId: "ammo-xp-http", tipo: "calibre-xp-http", quantidade: 1 },
};

const movimento = {
  requestId: "movimento:" + ENCONTRO_ID + ":" + MEM_JOGADOR + ":1",
  hash: "hash-movimento-xp-http-0001",
  atorId: MEM_JOGADOR,
  characterId: PERSONAGEM_JOGADOR,
  tipo: "movimento",
  rodada: 1,
  em: "2026-12-20T10:15:00.000Z",
};

const testeObjetivo = {
  requestId: "teste:" + ENCONTRO_ID + ":test-xp-objetivo",
  hash: "hash-teste-xp-objetivo-0001",
  atorId: MEM_JOGADOR,
  characterId: PERSONAGEM_JOGADOR,
  tipo: "teste",
  testId: "test-xp-objetivo",
  categoria: "objetivo",
  estado: "decidida",
  outcomeMestre: "acerto",
  resultadoObjetivo: "avanco",
  justificativaMestre: "O jogador avançou o objetivo tático do encontro.",
  momentoCriticoConfirmado: true,
  poderKey: "celeridade",
  sangueGasto: 1,
  rodada: 1,
  em: "2026-12-20T10:16:00.000Z",
};

function perfilSnapshotXp(input: {
  atorId: string;
  characterId: string;
  nome: string;
  tipo: "jogador" | "npc";
  tier: "comum" | "boss" | "mvp" | "deus";
}): PerfilPersonagemXpRodada {
  return {
    ...input,
    geracao: null,
    especie: "H",
    progressao: { estatisticas: [], geracao: null, tier: input.tier },
    sobrevivencia: {
      hpMaximo: 30,
      hpAtual: 30,
      vitalidadeNivel: 0,
      vitalidadeNome: null,
      penalidadeVitalidade: null,
      bloqueiaAcoes: null,
      poolEsquiva: 1,
      defesaGenerica: true,
      protecaoArmadura: [],
      protecaoNatural: [],
    },
    ofensiva: { pools: {}, armas: [], poderes: [] },
    recursos: {
      sangueSaldo: 0,
      sangueCapacidade: 0,
      sangueValido: true,
      municoes: [],
      acoes: acoesRodadaXpVazias(),
    },
    capacidadesEspeciais: {
      imunidadesConhecidas: [],
      fraquezasConhecidas: [],
      naturezaOculta: null,
      emTorpor: false,
      caixaoDestruido: false,
      poderesAtivos: [],
      defeitos: [],
    },
  };
}

function snapshotXpDoEncontro(npcId = NPC_BOSS) {
  return criarSnapshotAvaliacaoXpRodada({
    rodada: 1,
    capturadaEm: "2026-12-20T10:00:00.000Z",
    origem: "inicio_encontro",
    participantes: [
      perfilSnapshotXp({
        atorId: MEM_JOGADOR, characterId: PERSONAGEM_JOGADOR,
        nome: "Jogador", tipo: "jogador", tier: "comum",
      }),
      perfilSnapshotXp({
        atorId: "npc:" + npcId, characterId: npcId,
        nome: "Boss Teste", tipo: "npc", tier: "boss",
      }),
    ],
  });
}


function snapshotXpMultifichasDoEncontro() {
  return criarSnapshotAvaliacaoXpRodada({
    rodada: 1,
    capturadaEm: "2026-12-20T10:00:00.000Z",
    origem: "inicio_encontro",
    participantes: [
      perfilSnapshotXp({
        atorId: ATOR_JOGADOR_A, characterId: PERSONAGEM_JOGADOR,
        nome: "Personagem A", tipo: "jogador", tier: "comum",
      }),
      perfilSnapshotXp({
        atorId: ATOR_JOGADOR_B, characterId: PERSONAGEM_JOGADOR_B,
        nome: "Personagem B", tipo: "jogador", tier: "comum",
      }),
      perfilSnapshotXp({
        atorId: "npc:" + NPC_BOSS_MULTIFICHAS_ID, characterId: NPC_BOSS_MULTIFICHAS_ID,
        nome: "Boss Teste", tipo: "npc", tier: "boss",
      }),
    ],
  });
}

function snapshotXpDoEncontroAntiFarm(npcId: string) {
  return criarSnapshotAvaliacaoXpRodada({
    rodada: 1,
    capturadaEm: "2026-12-20T10:00:00.000Z",
    origem: "inicio_encontro",
    participantes: [
      perfilSnapshotXp({
        atorId: ATOR_ANTI_FARM_A,
        characterId: PERSONAGEM_JOGADOR,
        nome: "Conta vinculada A",
        tipo: "jogador",
        tier: "comum",
      }),
      perfilSnapshotXp({
        atorId: ATOR_ANTI_FARM_B,
        characterId: PERSONAGEM_JOGADOR_C,
        nome: "Conta vinculada B",
        tipo: "jogador",
        tier: "comum",
      }),
      perfilSnapshotXp({
        atorId: "npc:" + npcId,
        characterId: npcId,
        nome: "Boss Anti-farm",
        tipo: "npc",
        tier: "boss",
      }),
    ],
  });
}

function resolucaoMultificha(input: {
  atorId: string;
  characterId: string;
  requestId: string;
  hash: string;
  em: string;
  danoFinal?: number;
  hpAntes?: number;
  hpDepois?: number;
  morte?: boolean;
}): Record<string, unknown> {
  const danoFinal = input.danoFinal ?? 10;
  const hpAntes = input.hpAntes ?? 30;
  const hpDepois = input.hpDepois ?? (hpAntes - danoFinal);
  const morte = input.morte ?? false;
  return {
    requestId: input.requestId,
    hash: input.hash,
    em: input.em,
    rodada: 1,
    atacante: {
      atorId: input.atorId,
      nome: input.characterId,
      characterId: input.characterId,
    },
    alvo: {
      atorId: "npc:" + NPC_BOSS_MULTIFICHAS_ID,
      nome: "Boss Teste",
      characterId: NPC_BOSS_MULTIFICHAS_ID,
    },
    resultado: {
      sucesso: true,
      testes: [{ etapa: "armas_de_fogo", passou: true, pool: 3 }],
      defesa: { teste: null, esquivou: false, motivo: null },
      imunidade: false,
      dano: { quantidade: 1, lados: 20, resultados: [danoFinal], bruto: danoFinal, protecao: 0, final: danoFinal },
    },
    danoHp: { antes: hpAntes, depois: hpDepois, morte, morteEm: morte ? input.em : null },
    arma: { tipo: "arma_fogo", entryId: "arma-teste" },
  };
}

const identidadesXpEncontro = {
  [MEM_JOGADOR]: PERSONAGEM_JOGADOR,
  ["npc:" + NPC_BOSS]: NPC_BOSS,
};

async function requisicao(
  method: string,
  path: string,
  body?: unknown,
  token = TOKEN_MESTRE,
) {
  const headers: Record<string, string> = { authorization: "Bearer " + token };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return fetch(baseUrl + path, init);
}

before(async () => {
  process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS = "60000";
  const temporario = await criarBancoTemporario();
  db = temporario.db;
  schema = await import("../src/db/schema.js");
  const { hashToken } = await import("../src/lib/password.js");
  const tokenHashMestre = await hashToken(TOKEN_MESTRE);
  const tokenHashJogador = await hashToken(TOKEN_JOGADOR);
  const tokenHashJogadorB = await hashToken(TOKEN_JOGADOR_B);
  const agora = new Date();

  db.insert(schema.users).values([
    {
      id: MESTRE_ID, username: "mestre-xp-http", email: "mestre-xp@example.test",
      displayName: "Mestre XP", passwordHash: "hash", createdAt: agora, updatedAt: agora,
    },
    {
      id: JOGADOR_ID, username: "jogador-xp-http", email: "jogador-xp@example.test",
      displayName: "Jogador XP", passwordHash: "hash", createdAt: agora, updatedAt: agora,
    },
    {
      id: JOGADOR_B_ID, username: "jogador-xp-http-b", email: "jogador-xp-b@example.test",
      displayName: "Jogador XP B", passwordHash: "hash", createdAt: agora, updatedAt: agora,
    },
    {
      id: USUARIO_PONTE_ID, username: "conta-ponte-externa", email: "ponte@example.test",
      displayName: "Conta Ponte (outra campanha)", passwordHash: "hash", createdAt: agora, updatedAt: agora,
    },
  ]).run();

  db.insert(schema.campaigns).values({
    id: CAMPANHA_ID,
    name: "Campanha XP HTTP",
    ownerId: MESTRE_ID,
    createdAt: agora,
    updatedAt: agora,
  }).run();
  db.insert(schema.campaigns).values({
    id: CAMPANHA_PONTE_ID,
    name: "Outra campanha — conta intermediária",
    ownerId: MESTRE_ID,
    createdAt: agora,
    updatedAt: agora,
  }).run();

  db.insert(schema.memberships).values([
    {
      id: MEM_MESTRE, campaignId: CAMPANHA_ID, userId: MESTRE_ID, role: "mestre",
      status: "ativo", permissions: {}, createdAt: agora, updatedAt: agora,
    },
    {
      id: MEM_JOGADOR, campaignId: CAMPANHA_ID, userId: JOGADOR_ID, role: "jogador",
      status: "ativo", permissions: {}, createdAt: agora, updatedAt: agora,
    },
    {
      id: MEM_JOGADOR_B, campaignId: CAMPANHA_ID, userId: JOGADOR_B_ID, role: "jogador",
      status: "ativo", permissions: {}, createdAt: agora, updatedAt: agora,
    },
    {
      id: "mem-xp-ponte-outra-campanha", campaignId: CAMPANHA_PONTE_ID,
      userId: USUARIO_PONTE_ID, role: "jogador", status: "ativo",
      permissions: {}, createdAt: agora, updatedAt: agora,
    },
  ]).run();

  db.insert(schema.authSessions).values([
    {
      id: "sess-xp-mestre", userId: MESTRE_ID, tokenHash: tokenHashMestre,
      expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora,
    },
    {
      id: "sess-xp-jogador", userId: JOGADOR_ID, tokenHash: tokenHashJogador,
      expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora,
    },
    {
      id: "sess-xp-jogador-b", userId: JOGADOR_B_ID, tokenHash: tokenHashJogadorB,
      expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora,
    },
  ]).run();

  db.insert(schema.characters).values([
    {
      id: PERSONAGEM_JOGADOR, campaignId: CAMPANHA_ID, membershipId: MEM_JOGADOR,
      name: "Personagem Jogador", status: "aprovada", isNpc: false,
      data: {
        __pontos: {
          bonus: 0,
          historico: [],
          selo: { em: "2026-12-20T10:00:00.000Z", autorId: MESTRE_ID, autorNome: "Mestre XP" },
        },
      },
      createdAt: agora, updatedAt: agora,
    },
    {
      id: PERSONAGEM_JOGADOR_B, campaignId: CAMPANHA_ID, membershipId: MEM_JOGADOR,
      name: "Personagem B", status: "aprovada", isNpc: false,
      data: {
        __pontos: {
          bonus: 0,
          historico: [],
          selo: { em: "2026-12-20T10:00:00.000Z", autorId: MESTRE_ID, autorNome: "Mestre XP" },
        },
      },
      createdAt: agora, updatedAt: new Date(agora.getTime() + 1),
    },
    {
      id: PERSONAGEM_JOGADOR_C, campaignId: CAMPANHA_ID, membershipId: MEM_JOGADOR_B,
      name: "Personagem Jogador C", status: "aprovada", isNpc: false,
      data: {
        __pontos: {
          bonus: 0,
          historico: [],
          selo: { em: "2026-12-20T10:00:00.000Z", autorId: MESTRE_ID, autorNome: "Mestre XP" },
        },
      },
      createdAt: agora, updatedAt: new Date(agora.getTime() + 2),
    },
    {
      id: NPC_BOSS, campaignId: CAMPANHA_ID, membershipId: MEM_MESTRE,
      name: "Boss Teste", status: "aprovada", isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{ em: "2026-12-20T10:30:00.000Z", causa: "Derrotado no encontro de teste", revertidaEm: null }],
      },
      createdAt: agora, updatedAt: agora,
    },
    {
      id: NPC_BOSS_REJEICAO_ID, campaignId: CAMPANHA_ID, membershipId: MEM_MESTRE,
      name: "Boss da rejeição", status: "aprovada", isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{ em: "2026-12-20T10:30:00.000Z", causa: "Derrotado no encontro de rejeição", revertidaEm: null }],
      },
      createdAt: new Date(agora.getTime() + 1), updatedAt: new Date(agora.getTime() + 1),
    },
    {
      id: NPC_BOSS_MULTIFICHAS_ID, campaignId: CAMPANHA_ID, membershipId: MEM_MESTRE,
      name: "Boss do cenário multifichas", status: "aprovada", isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{ em: "2026-12-20T10:21:00.000Z", causa: "Derrotado no cenário multifichas", revertidaEm: null }],
      },
      createdAt: new Date(agora.getTime() + 2), updatedAt: new Date(agora.getTime() + 2),
    },
    {
      id: NPC_BOSS_ANTI_FARM_ATIVO, campaignId: CAMPANHA_ID, membershipId: MEM_MESTRE,
      name: "Boss Anti-farm ativo", status: "aprovada", isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{ em: "2026-12-20T10:30:00.000Z", causa: "Derrotado no encontro anti-farm", revertidaEm: null }],
      },
      createdAt: new Date(agora.getTime() + 3), updatedAt: new Date(agora.getTime() + 3),
    },
    {
      id: NPC_BOSS_ANTI_FARM_REVOGADO, campaignId: CAMPANHA_ID, membershipId: MEM_MESTRE,
      name: "Boss Anti-farm após revogação", status: "aprovada", isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{ em: "2026-12-20T10:30:00.000Z", causa: "Derrotado após revogação", revertidaEm: null }],
      },
      createdAt: new Date(agora.getTime() + 4), updatedAt: new Date(agora.getTime() + 4),
    },
  ]).run();


  db.insert(schema.combatEncounters).values({
    id: ENCONTRO_ID,
    campaignId: CAMPANHA_ID,
    nome: "Encontro de teste",
    estado: "encerrado",
    rodada: 1,
    iniciativa: [],
    ordem: [],
    atual: 0,
    participantes: [
      { atorId: MEM_JOGADOR, nome: "Jogador", tipo: "jogador", refId: MEM_JOGADOR },
      { atorId: "npc:" + NPC_BOSS, nome: "Boss Teste", tipo: "npc", refId: NPC_BOSS },
    ],
    data: {
      resolucoes: [],
      acoes: [movimento, testeObjetivo],
      __xpPersonagens: identidadesXpEncontro,
      __xpRodadas: [snapshotXpDoEncontro()],
    },
    createdBy: MESTRE_ID,
    createdAt: new Date("2026-12-20T10:00:00.000Z"),
    updatedAt: new Date("2026-12-20T10:45:00.000Z"),
  }).run();
  db.insert(schema.combatEncounterResolutions).values({
    encounterId: ENCONTRO_ID,
    sequence: 0,
    requestId: resolucao.requestId,
    payloadHash: createHash("sha256").update(JSON.stringify(resolucao)).digest("hex"),
    payload: resolucao,
    createdAt: new Date("2026-12-20T10:30:00.000Z"),
  }).run();

  const encontroMultifichasAgora = new Date("2026-12-20T10:00:00.000Z");
  db.insert(schema.combatEncounters).values({
    id: ENCONTRO_MULTIFICHAS_ID,
    campaignId: CAMPANHA_ID,
    nome: "Encontro com duas fichas da mesma membership",
    estado: "encerrado",
    rodada: 1,
    iniciativa: [],
    ordem: [ATOR_JOGADOR_A, ATOR_JOGADOR_B, "npc:" + NPC_BOSS_MULTIFICHAS_ID],
    atual: 0,
    participantes: [
      { atorId: ATOR_JOGADOR_A, nome: "Personagem A", tipo: "jogador", refId: MEM_JOGADOR, characterId: PERSONAGEM_JOGADOR },
      { atorId: ATOR_JOGADOR_B, nome: "Personagem B", tipo: "jogador", refId: MEM_JOGADOR, characterId: PERSONAGEM_JOGADOR_B },
      { atorId: "npc:" + NPC_BOSS_MULTIFICHAS_ID, nome: "Boss Teste", tipo: "npc", refId: NPC_BOSS_MULTIFICHAS_ID },
    ],
    data: {
      resolucoes: [
        resolucaoMultificha({
          atorId: ATOR_JOGADOR_A,
          characterId: PERSONAGEM_JOGADOR,
          requestId: "atk-xp-multificha-a-0001",
          hash: "hash-atk-xp-multificha-a-0001",
          em: "2026-12-20T10:20:00.000Z",
          danoFinal: 15, hpAntes: 30, hpDepois: 15, morte: false,
        }),
        resolucaoMultificha({
          atorId: ATOR_JOGADOR_B,
          characterId: PERSONAGEM_JOGADOR_B,
          requestId: "atk-xp-multificha-b-0001",
          hash: "hash-atk-xp-multificha-b-0001",
          em: "2026-12-20T10:21:00.000Z",
          danoFinal: 15, hpAntes: 15, hpDepois: 0, morte: true,
        }),
      ],
      acoes: [],
      __xpPersonagens: {
        [ATOR_JOGADOR_A]: PERSONAGEM_JOGADOR,
        [ATOR_JOGADOR_B]: PERSONAGEM_JOGADOR_B,
        ["npc:" + NPC_BOSS_MULTIFICHAS_ID]: NPC_BOSS_MULTIFICHAS_ID,
      },
      __xpRodadas: [snapshotXpMultifichasDoEncontro()],
    },
    createdBy: MESTRE_ID,
    createdAt: encontroMultifichasAgora,
    updatedAt: new Date("2026-12-20T10:45:00.000Z"),
  }).run();

  const express = (await import("express")).default;
  const { xpRecompensasRouter } = await import("../src/routes/xp-recompensas.js");
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  const { accountIdentityRouter } = await import("../src/routes/account-links.js");
  app.use("/api/campaigns", xpRecompensasRouter);
  app.use("/api/account-links", accountIdentityRouter);
  servidor = createServer(app);
  await new Promise<void>((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  baseUrl = "http://127.0.0.1:" + (servidor.address() as AddressInfo).port;
});

after(async () => {
  if (servidor?.listening) {
    await new Promise<void>((resolve, reject) => {
      servidor.close((err) => err ? reject(err) : resolve());
    });
  }
  await fecharBanco();
});

describe("N-XP-1 — homologação HTTP/SQLite do fluxo Mestre de recompensa", () => {
  it("exporta resoluções normalizadas e preserva resoluções legadas no pacote da campanha", async () => {
    const { exportarCampanha } = await import("../src/lib/estado.js");
    const pacote = await exportarCampanha(CAMPANHA_ID);

    const novas = (pacote.combatEncounterResolutions ?? [])
      .filter((linha) => linha.encounterId === ENCONTRO_ID);
    assert.equal(novas.length, 1);
    assert.equal(novas[0].sequence, 0);
    assert.equal(novas[0].requestId, resolucao.requestId);
    assert.equal(novas[0].payloadHash, createHash("sha256").update(JSON.stringify(resolucao)).digest("hex"));
    assert.deepEqual(novas[0].payload, resolucao);
    assert.throws(() => db.insert(schema.combatEncounterResolutions).values({
      encounterId: ENCONTRO_ID,
      sequence: 1,
      requestId: resolucao.requestId,
      payloadHash: "hash-duplicado",
      payload: { requestId: resolucao.requestId, hash: "hash-duplicado" },
      createdAt: new Date(),
    }).run(), /UNIQUE constraint failed/i, "requestId deve ser único dentro do encontro");

    const legado = pacote.combatEncounters?.find((encontro) => encontro.id === ENCONTRO_MULTIFICHAS_ID);
    assert.ok(legado, "encontro legado deve continuar no pacote");
    const dadosLegados = legado.data as Record<string, unknown>;
    assert.equal(Array.isArray(dadosLegados.resolucoes), true);
    assert.equal((dadosLegados.resolucoes as unknown[]).length, 2);
  });

  it("exporta histórico normalizado em ordem estável por encontro e sequência", async () => {
    const { exportarCampanha } = await import("../src/lib/estado.js");
    const ids = ["enc-xp-export-ordem-a", "enc-xp-export-ordem-b"];
    const agora = new Date("2026-12-20T12:00:00.000Z");

    db.insert(schema.combatEncounters).values(ids.map((id) => ({
      id,
      campaignId: CAMPANHA_ID,
      nome: id,
      estado: "em_andamento",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [],
      data: { resolucoes: [], acoes: [] },
      createdBy: MESTRE_ID,
      createdAt: agora,
      updatedAt: agora,
    }))).run();

    // Inserção propositalmente fora da ordem natural esperada.
    db.insert(schema.combatEncounterResolutions).values([
      { encounterId: ids[1], sequence: 2, requestId: "export-b-2", payloadHash: "hash-b-2", payload: { ordem: "b2" }, createdAt: agora },
      { encounterId: ids[0], sequence: 2, requestId: "export-a-2", payloadHash: "hash-a-2", payload: { ordem: "a2" }, createdAt: agora },
      { encounterId: ids[1], sequence: 1, requestId: "export-b-1", payloadHash: "hash-b-1", payload: { ordem: "b1" }, createdAt: agora },
      { encounterId: ids[0], sequence: 1, requestId: "export-a-1", payloadHash: "hash-a-1", payload: { ordem: "a1" }, createdAt: agora },
    ]).run();

    try {
      const pacote = await exportarCampanha(CAMPANHA_ID);
      const linhas = (pacote.combatEncounterResolutions ?? [])
        .filter((linha) => ids.includes(linha.encounterId));
      assert.deepEqual(
        linhas.map((linha) => [linha.encounterId, linha.sequence]),
        [
          [ids[0], 1],
          [ids[0], 2],
          [ids[1], 1],
          [ids[1], 2],
        ],
      );
    } finally {
      for (const id of ids) {
        db.delete(schema.combatEncounters).where(eq(schema.combatEncounters.id, id)).run();
      }
    }
  });

  it("pagina todo o histórico com cursor estável e rejeita parâmetros inválidos", async () => {
    const inicio = Date.now() + 60_000;
    const ids = Array.from({ length: 5 }, (_, i) => "enc-xp-paginacao-" + String(i).padStart(2, "0"));
    db.insert(schema.combatEncounters).values(ids.map((id, indice) => {
      const instante = new Date(inicio + indice * 1000);
      return {
        id,
        campaignId: CAMPANHA_ID,
        nome: "Encontro paginado " + indice,
        estado: "encerrado",
        rodada: 1,
        iniciativa: [],
        ordem: [],
        atual: 0,
        participantes: [],
        data: {
          xpRecompensa: { id: "proposta-" + indice, status: "pendente" },
          ...(indice === 4 ? { __xpEvidenciaImportadaNaoVerificada: true } : {}),
        },
        createdBy: MESTRE_ID,
        createdAt: instante,
        updatedAt: instante,
      };
    })).run();
    // Um encontro mais recente sem proposta não pode consumir a primeira página.
    const semPropostaEm = new Date(inicio + 10_000);
    db.insert(schema.combatEncounters).values({
      id: "enc-xp-sem-proposta-paginacao",
      campaignId: CAMPANHA_ID,
      nome: "Encontro sem proposta",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [],
      data: {},
      createdBy: MESTRE_ID,
      createdAt: semPropostaEm,
      updatedAt: semPropostaEm,
    }).run();

    const baseEncontros = "/api/campaigns/" + CAMPANHA_ID + "/xp-recompensas/encontros";
    const primeiraPaginaEncontrosResp = await requisicao("GET", baseEncontros + "?limite=2");
    assert.equal(primeiraPaginaEncontrosResp.status, 200, await primeiraPaginaEncontrosResp.clone().text());
    const primeiraPaginaEncontros = await primeiraPaginaEncontrosResp.json() as {
      encontros: { id: string; evidenciaVerificavel: boolean }[];
      paginacao: { limite: number; temMais: boolean; proximoCursor: string | null };
    };
    assert.equal(primeiraPaginaEncontros.paginacao.limite, 2);
    assert.equal(primeiraPaginaEncontros.paginacao.temMais, true);
    assert.ok(primeiraPaginaEncontros.paginacao.proximoCursor);
    assert.deepEqual(primeiraPaginaEncontros.encontros.map((e) => e.id),
      ["enc-xp-sem-proposta-paginacao", ids[4]]);
    assert.equal(primeiraPaginaEncontros.encontros[1].evidenciaVerificavel, false);
    // updatedAt muda quando uma proposta é criada/ajustada, mas não pode
    // deslocar um encontro já paginado. A ordenação da lista usa createdAt.
    db.update(schema.combatEncounters).set({ updatedAt: new Date(inicio + 60_000) })
      .where(eq(schema.combatEncounters.id, ids[3])).run();

    const segundaPaginaEncontrosResp = await requisicao(
      "GET", baseEncontros + "?limite=2&cursor=" + encodeURIComponent(primeiraPaginaEncontros.paginacao.proximoCursor!),
    );
    assert.equal(segundaPaginaEncontrosResp.status, 200, await segundaPaginaEncontrosResp.clone().text());
    const segundaPaginaEncontros = await segundaPaginaEncontrosResp.json() as {
      encontros: { id: string }[];
      paginacao: { temMais: boolean; proximoCursor: string | null };
    };
    assert.deepEqual(segundaPaginaEncontros.encontros.map((e) => e.id), [ids[3], ids[2]]);
    assert.equal(segundaPaginaEncontros.paginacao.temMais, true);
    assert.ok(segundaPaginaEncontros.paginacao.proximoCursor);

    const terceiraPaginaEncontrosResp = await requisicao(
      "GET", baseEncontros + "?limite=2&cursor=" + encodeURIComponent(segundaPaginaEncontros.paginacao.proximoCursor!),
    );
    assert.equal(terceiraPaginaEncontrosResp.status, 200, await terceiraPaginaEncontrosResp.clone().text());
    const terceiraPaginaEncontros = await terceiraPaginaEncontrosResp.json() as {
      encontros: { id: string }[];
      paginacao: { temMais: boolean; proximoCursor: string | null };
    };
    assert.deepEqual(terceiraPaginaEncontros.encontros.map((e) => e.id), [ids[1], ids[0]]);
    assert.equal(terceiraPaginaEncontros.paginacao.temMais, true,
      "os dois encontros-base mais antigos ainda precisam estar disponíveis");
    assert.ok(terceiraPaginaEncontros.paginacao.proximoCursor);
    const quartaPaginaEncontrosResp = await requisicao(
      "GET", baseEncontros + "?limite=2&cursor=" + encodeURIComponent(terceiraPaginaEncontros.paginacao.proximoCursor!),
    );
    assert.equal(quartaPaginaEncontrosResp.status, 200, await quartaPaginaEncontrosResp.clone().text());
    const quartaPaginaEncontros = await quartaPaginaEncontrosResp.json() as {
      encontros: { id: string }[];
      paginacao: { temMais: boolean; proximoCursor: string | null };
    };
    assert.deepEqual(quartaPaginaEncontros.encontros.map((e) => e.id),
      [ENCONTRO_MULTIFICHAS_ID, ENCONTRO_ID]);
    assert.equal(quartaPaginaEncontros.paginacao.temMais, false);
    assert.equal(quartaPaginaEncontros.paginacao.proximoCursor, null);
    // Restaura o fixture antes da verificação independente de ordenação de propostas.
    db.update(schema.combatEncounters).set({ updatedAt: new Date(inicio + 3_000) })
      .where(eq(schema.combatEncounters.id, ids[3])).run();
    const jogadorEncontros = await requisicao("GET", baseEncontros + "?limite=2", undefined, TOKEN_JOGADOR);
    assert.equal(jogadorEncontros.status, 403, "jogadores não podem consultar a lista do Mestre");
    for (const query of ["?limite=0", "?limite=101", "?limite=1.5", "?limite=2&cursor=inválido"]) {
      const resposta = await requisicao("GET", baseEncontros + query);
      assert.equal(resposta.status, 400, "encontros " + query);
    }

    const base = "/api/campaigns/" + CAMPANHA_ID + "/xp-recompensas/propostas";
    const cursorEncontroNaListaPropostas = await requisicao(
      "GET",
      base + "?limite=2&cursor=" + encodeURIComponent(primeiraPaginaEncontros.paginacao.proximoCursor!),
    );
    assert.equal(cursorEncontroNaListaPropostas.status, 400,
      "cursor de encontros não pode ser reutilizado na lista de propostas");
    const primeiraResposta = await requisicao("GET", base + "?limite=2");
    assert.equal(primeiraResposta.status, 200, await primeiraResposta.clone().text());
    const primeira = await primeiraResposta.json() as {
      propostas: { encontroId: string; evidenciaVerificavel: boolean }[];
      paginacao: { limite: number; temMais: boolean; proximoCursor: string | null };
    };
    assert.equal(primeira.paginacao.limite, 2);
    assert.equal(primeira.paginacao.temMais, true);
    assert.ok(primeira.paginacao.proximoCursor);
    assert.deepEqual(primeira.propostas.map((p) => p.encontroId), ids.slice().reverse().slice(0, 2));
    assert.equal(primeira.propostas[0].evidenciaVerificavel, false,
      "proposta importada deve ser exibida como não verificável");
    assert.equal(primeira.propostas[1].evidenciaVerificavel, true);
    const cursorPropostaNaListaEncontros = await requisicao(
      "GET",
      baseEncontros + "?limite=2&cursor=" + encodeURIComponent(primeira.paginacao.proximoCursor!),
    );
    assert.equal(cursorPropostaNaListaEncontros.status, 400,
      "cursor de propostas não pode ser reutilizado na lista de encontros");

    const segundaResposta = await requisicao(
      "GET", base + "?limite=2&cursor=" + encodeURIComponent(primeira.paginacao.proximoCursor!),
    );
    assert.equal(segundaResposta.status, 200, await segundaResposta.clone().text());
    const segunda = await segundaResposta.json() as {
      propostas: { encontroId: string }[];
      paginacao: { temMais: boolean; proximoCursor: string | null };
    };
    assert.equal(segunda.paginacao.temMais, true);
    assert.deepEqual(segunda.propostas.map((p) => p.encontroId), ids.slice().reverse().slice(2, 4));

    const terceiraResposta = await requisicao(
      "GET", base + "?limite=2&cursor=" + encodeURIComponent(segunda.paginacao.proximoCursor!),
    );
    assert.equal(terceiraResposta.status, 200, await terceiraResposta.clone().text());
    const terceira = await terceiraResposta.json() as {
      propostas: { encontroId: string }[];
      paginacao: { temMais: boolean; proximoCursor: string | null };
    };
    assert.equal(terceira.paginacao.temMais, false);
    assert.equal(terceira.paginacao.proximoCursor, null);
    assert.deepEqual(terceira.propostas.map((p) => p.encontroId), [ids[0]]);

    for (const query of ["?limite=0", "?limite=101", "?limite=1.5", "?limite=2&cursor=inválido"]) {
      const resposta = await requisicao("GET", base + query);
      assert.equal(resposta.status, 400, query);
    }
    const jogador = await requisicao("GET", base + "?limite=2", undefined, TOKEN_JOGADOR);
    assert.equal(jogador.status, 403, "jogadores não podem consultar propostas do Mestre");
  });

  it("não inclui absorção passiva no rateio e preserva o impacto na evidência HTTP", async () => {
    const base = "/api/campaigns/" + CAMPANHA_ID + "/xp-recompensas";
    const ENCONTRO_ABSORCAO_PASSIVA = "enc-xp-absorcao-passiva-http";
    const NPC = NPC_BOSS_MULTIFICHAS_ID;
    const campanhaAntes = db.select().from(schema.campaigns)
      .where(eq(schema.campaigns.id, CAMPANHA_ID)).get();
    assert.ok(campanhaAntes);
    const settingsOriginais = campanhaAntes.settings;
    try {
      const configurada = await requisicao("PUT", base + "/config", configuracao);
      assert.equal(configurada.status, 200, await configurada.clone().text());
    const ataqueLetal = resolucaoMultificha({
      atorId: ATOR_JOGADOR_A,
      characterId: PERSONAGEM_JOGADOR,
      requestId: "atk-xp-absorver-passivo-final",
      hash: "hash-atk-xp-absorver-passivo-final",
      em: "2026-12-20T10:21:00.000Z",
      hpAntes: 15,
      hpDepois: 0,
      danoFinal: 15,
      morte: true,
    });
    const ataqueAbsorvidoPeloOutroJogador = {
      requestId: "atk-boss-contra-ficha-passiva",
      hash: "hash-boss-contra-ficha-passiva",
      em: "2026-12-20T10:20:00.000Z",
      rodada: 1,
      atacante: { atorId: "npc:" + NPC, nome: "Boss Teste", characterId: NPC },
      alvo: { atorId: ATOR_JOGADOR_B, nome: "Personagem B", characterId: PERSONAGEM_JOGADOR_B },
      resultado: {
        sucesso: true,
        testes: [{ etapa: "ataque", passou: true, pool: 3 }],
        defesa: { teste: null, esquivou: false, motivo: null },
        imunidade: false,
        dano: { quantidade: 1, lados: 10, resultados: [10], bruto: 10, protecao: 10, final: 0 },
      },
      danoHp: null,
      arma: { tipo: "arma_branca", entryId: "arma-boss-passivo" },
    };
    db.insert(schema.combatEncounters).values({
      id: ENCONTRO_ABSORCAO_PASSIVA,
      campaignId: CAMPANHA_ID,
      nome: "Absorção passiva não elegível",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [ATOR_JOGADOR_A, ATOR_JOGADOR_B, "npc:" + NPC],
      atual: 0,
      participantes: [
        { atorId: ATOR_JOGADOR_A, nome: "Personagem A", tipo: "jogador", refId: MEM_JOGADOR, characterId: PERSONAGEM_JOGADOR },
        { atorId: ATOR_JOGADOR_B, nome: "Personagem B", tipo: "jogador", refId: MEM_JOGADOR, characterId: PERSONAGEM_JOGADOR_B },
        { atorId: "npc:" + NPC, nome: "Boss Teste", tipo: "npc", refId: NPC },
      ],
      data: {
        resolucoes: [ataqueLetal, ataqueAbsorvidoPeloOutroJogador],
        acoes: [],
        __xpPersonagens: {
          [ATOR_JOGADOR_A]: PERSONAGEM_JOGADOR,
          [ATOR_JOGADOR_B]: PERSONAGEM_JOGADOR_B,
          ["npc:" + NPC]: NPC,
        },
        __xpRodadas: [snapshotXpMultifichasDoEncontro()],
      },
      createdBy: MESTRE_ID,
      createdAt: new Date("2026-12-20T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:45:00.000Z"),
    }).run();

    const evidenciaResp = await requisicao(
      "GET", base + "/encontros/" + ENCONTRO_ABSORCAO_PASSIVA + "/evidencias",
    );
    assert.equal(evidenciaResp.status, 200, await evidenciaResp.clone().text());
    const evidencia = await evidenciaResp.json() as {
      participantes: Array<{ characterId: string; indicadoresAutomaticos: { quantidade: number; impactoTatico: number } }>;
      participantesSemContribuicaoMinima: Array<{
        characterId: string;
        motivo: string;
        indicadoresAutomaticos: { quantidade: number; impactoTatico: number };
        evidenciaContribuicaoMinima: { unidades: number };
      }>;
    };
    assert.deepEqual(evidencia.participantes.map((p) => p.characterId), [PERSONAGEM_JOGADOR],
      "somente a ficha com oportunidade consumida aparece como elegível");
    const passivo = evidencia.participantesSemContribuicaoMinima.find(
      (p) => p.characterId === PERSONAGEM_JOGADOR_B,
    );
    assert.ok(passivo, "o Mestre deve conseguir auditar a ficha sem oportunidade elegível");
    assert.equal(passivo.evidenciaContribuicaoMinima.unidades, 0);
    assert.equal(passivo.indicadoresAutomaticos.quantidade, 0);
    assert.equal(passivo.indicadoresAutomaticos.impactoTatico, 10,
      "absorção passiva continua visível como impacto tático");

    const proposta = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-absorcao-passiva",
      encontroId: ENCONTRO_ABSORCAO_PASSIVA,
      desafioCharacterId: NPC,
      contribuicoes: [{
        characterId: PERSONAGEM_JOGADOR,
        justificativa: "Consumiu ação principal e concluiu o combate.",
      }],
    });
    assert.equal(proposta.status, 201, await proposta.clone().text());
    const criada = await proposta.json() as {
      proposta: { calculo: { parcelas: Array<{ characterId: string }> } };
    };
    assert.deepEqual(criada.proposta.calculo.parcelas.map((p) => p.characterId), [PERSONAGEM_JOGADOR],
      "a ficha que só absorveu dano não pode bloquear a proposta nem receber o piso");
    } finally {
      db.delete(schema.combatEncounters)
        .where(eq(schema.combatEncounters.id, ENCONTRO_ABSORCAO_PASSIVA)).run();
      db.update(schema.campaigns).set({ settings: settingsOriginais })
        .where(eq(schema.campaigns.id, CAMPANHA_ID)).run();
    }
  });

  it("configura, propõe, ajusta, aprova e repete sem duplicar XP", async () => {
    const base = "/api/campaigns/" + CAMPANHA_ID + "/xp-recompensas";

    const acessoJogador = await requisicao("PUT", base + "/config", configuracao, TOKEN_JOGADOR);
    assert.equal(acessoJogador.status, 403, await acessoJogador.clone().text());

    const propostaSemConfig = await requisicao("POST", base + "/propostas", payloadProposta);
    assert.equal(propostaSemConfig.status, 409);
    assert.equal((await propostaSemConfig.json() as { codigo: string }).codigo, "configuracao_xp_ausente");

    const configurada = await requisicao("PUT", base + "/config", configuracao);
    assert.equal(configurada.status, 200, await configurada.clone().text());
    const respostaConfig = await configurada.json() as { ok: boolean; revisao: number; configuracao: unknown };
    assert.equal(respostaConfig.ok, true);
    assert.equal(respostaConfig.revisao, 1);

    const clienteTentaDefinirCriteriosAutomaticos = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-objetivo-forjado",
      contribuicoes: payloadProposta.contribuicoes.map((entrada) => ({
        ...entrada,
        valores: { quantidade: 999, impactoTatico: 999, objetivos: 10, momentoCritico: 10, controle: 10, suporte: 10, resultadoColetivo: 10 },
      })),
    });
    assert.equal(clienteTentaDefinirCriteriosAutomaticos.status, 400,
      "o cliente não pode enviar nem forjar notas dos indicadores automáticos");

    // Vampiro: a morte só é definitiva após a destruição do caixão pessoal.
    // As duas ordens são válidas (HP zero antes ou depois do caixão), desde que
    // ambos os fatos ocorram na janela do encontro e a morte não anteceda o caixão.
    const NPC_VAMPIRO_VALIDO = "npc-xp-vampiro-valido";
    const ENCONTRO_VAMPIRO_VALIDO = "enc-xp-vampiro-valido";
    const EM_DESTRUICAO_CAIXAO = "2026-12-20T10:30:00.000Z";
    const dadosVampiroValido = {
      __npcTier: "boss",
      __vampiro: {
        geracao: 1,
        progenitorCharacterId: null,
        caixaoInventoryEntryId: "caixao-vampiro-valido",
        caixaoDestruidoEm: EM_DESTRUICAO_CAIXAO,
        caixaoDestruidoPor: MESTRE_ID,
        torporIniciadoEm: null,
        torporDentroCaixao: false,
        torporInicioMundoMs: null,
      },
      __morte: [{
        em: EM_DESTRUICAO_CAIXAO,
        causa: "Destruição do caixão pessoal",
        revertidaEm: null,
      }],
    };
    db.insert(schema.characters).values({
      id: NPC_VAMPIRO_VALIDO,
      campaignId: CAMPANHA_ID,
      membershipId: MEM_MESTRE,
      name: "Vampiro Boss com caixão destruído",
      status: "aprovada",
      isNpc: true,
      data: dadosVampiroValido,
      createdAt: new Date("2026-12-19T10:00:00.000Z"),
      updatedAt: new Date(EM_DESTRUICAO_CAIXAO),
    }).run();
    db.insert(schema.combatEncounters).values({
      id: ENCONTRO_VAMPIRO_VALIDO,
      campaignId: CAMPANHA_ID,
      nome: "Encontro de destruição do caixão",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [
        { atorId: MEM_JOGADOR, nome: "Jogador", tipo: "jogador", refId: MEM_JOGADOR },
        { atorId: "npc:" + NPC_VAMPIRO_VALIDO, nome: "Vampiro Boss", tipo: "npc", refId: NPC_VAMPIRO_VALIDO },
      ],
      data: {
        resolucoes: [],
        // A única contribuição do jogador neste encontro é uma ação livre
        // confirmada pelo Mestre: ela precisa bastar para elegibilidade,
        // quantidade e rateio, sem depender de ataque ou D10.
        acoes: [{
          requestId: "acao-livre:" + ENCONTRO_VAMPIRO_VALIDO + ":protegendo-aliado",
          hash: "hash-acao-livre-vampiro-valido",
          atorId: MEM_JOGADOR,
          characterId: PERSONAGEM_JOGADOR,
          tipo: "acao_livre",
          categoria: "suporte",
          descricao: "Ajudou um aliado a alcançar cobertura.",
          justificativaMestre: "Ajudou um aliado a alcançar cobertura.",
          impactoTaticoConfirmado: true,
          estado: "decidida",
          rodada: 1,
          em: "2026-12-20T10:30:00.000Z",
        }],
        __xpPersonagens: {
          [MEM_JOGADOR]: PERSONAGEM_JOGADOR,
          ["npc:" + NPC_VAMPIRO_VALIDO]: NPC_VAMPIRO_VALIDO,
        },
        __xpRodadas: [snapshotXpDoEncontro(NPC_VAMPIRO_VALIDO)],
      },
      createdBy: MESTRE_ID,
      createdAt: new Date("2026-12-20T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:45:00.000Z"),
    }).run();
    const propostaVampiroValido = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-vampiro-valido",
      encontroId: ENCONTRO_VAMPIRO_VALIDO,
      desafioCharacterId: NPC_VAMPIRO_VALIDO,
    });
    assert.equal(propostaVampiroValido.status, 201, await propostaVampiroValido.clone().text());

    // A janela termina no updatedAt congelado pela proposta. Salvar a
    // proposta altera combat_encounters.updatedAt; isso não pode permitir
    // que uma morte/caixão de outro momento seja retroativamente atribuída
    // ao encontro encerrado.
    const EM_APOS_JANELA_CONGELADA = "2026-12-20T10:46:00.000Z";
    db.update(schema.characters).set({
      data: {
        ...dadosVampiroValido,
        __vampiro: {
          ...dadosVampiroValido.__vampiro,
          caixaoDestruidoEm: EM_APOS_JANELA_CONGELADA,
        },
        __morte: [{
          ...dadosVampiroValido.__morte[0],
          em: EM_APOS_JANELA_CONGELADA,
        }],
      },
    }).where(eq(schema.characters.id, NPC_VAMPIRO_VALIDO)).run();
    const fichaJogadorAntesDaAprovacaoInvalida = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    const lotesAntesDaAprovacaoInvalida = db.select().from(schema.xpLotes)
      .where(eq(schema.xpLotes.campaignId, CAMPANHA_ID)).all().length;
    const aprovacaoVampiroForaDaJanela = await requisicao(
      "POST", base + "/propostas/" + ENCONTRO_VAMPIRO_VALIDO + "/aprovar",
      { requestId: "aprovacao-xp-vampiro-fora-da-janela" },
    );
    assert.equal(aprovacaoVampiroForaDaJanela.status, 409,
      "morte e destruição do caixão após o encerramento não podem ser aceitas porque a proposta atualizou updatedAt");
    assert.match(
      (await aprovacaoVampiroForaDaJanela.json() as { erro: string }).erro,
      /derrota definitiva do desafio mudou|precisa estar registrada dentro deste encontro/i,
    );
    const fichaJogadorDepoisDaAprovacaoInvalida = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    const lotesDepoisDaAprovacaoInvalida = db.select().from(schema.xpLotes)
      .where(eq(schema.xpLotes.campaignId, CAMPANHA_ID)).all().length;
    assert.deepEqual(
      fichaJogadorDepoisDaAprovacaoInvalida?.data,
      fichaJogadorAntesDaAprovacaoInvalida?.data,
      "uma aprovação recusada não pode alterar saldo/histórico XP do jogador",
    );
    assert.equal(lotesDepoisDaAprovacaoInvalida, lotesAntesDaAprovacaoInvalida,
      "uma aprovação recusada não pode criar lote no ledger");

    // A leitura de evidências também precisa respeitar o fim congelado:
    // a proposta já atualizou updatedAt, mas uma ação posterior ao encontro
    // não pode aparecer como contribuição válida no detalhe.
    const encontroComProposta = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, ENCONTRO_VAMPIRO_VALIDO)).get();
    assert.ok(encontroComProposta, "encontro com proposta deve continuar disponível");
    const dadosEncontroComProposta = encontroComProposta.data as Record<string, unknown>;
    const acoesOriginais = Array.isArray(dadosEncontroComProposta.acoes)
      ? dadosEncontroComProposta.acoes as Record<string, unknown>[]
      : [];
    assert.equal(acoesOriginais.length, 1, "fixture deve ter uma ação válida dentro da janela");
    const acaoForaDaJanela = {
      ...acoesOriginais[0],
      requestId: "acao-livre:" + ENCONTRO_VAMPIRO_VALIDO + ":fora-da-janela",
      hash: "hash-acao-livre-fora-da-janela",
      em: EM_APOS_JANELA_CONGELADA,
    };
    db.update(schema.combatEncounters).set({
      data: {
        ...dadosEncontroComProposta,
        acoes: [...acoesOriginais, acaoForaDaJanela],
      },
    }).where(eq(schema.combatEncounters.id, ENCONTRO_VAMPIRO_VALIDO)).run();

    const leituraEvidenciaComAcaoTardia = await requisicao(
      "GET", base + "/encontros/" + ENCONTRO_VAMPIRO_VALIDO + "/evidencias",
    );
    assert.equal(leituraEvidenciaComAcaoTardia.status, 200, await leituraEvidenciaComAcaoTardia.clone().text());
    const evidenciaComAcaoTardia = await leituraEvidenciaComAcaoTardia.json() as {
      evidencia: { completa: boolean; motivoIncompleto: string | null; acoesInvalidas: number; acoesContadas: number };
      participantes: Array<{ characterId: string; metricasObservadas: { acoesLivres: number } }>;
    };
    assert.equal(evidenciaComAcaoTardia.evidencia.completa, false,
      "ação posterior à janela congelada deve deixar a evidência incompleta");
    assert.equal(evidenciaComAcaoTardia.evidencia.motivoIncompleto, "acoes_invalidas");
    assert.equal(evidenciaComAcaoTardia.evidencia.acoesInvalidas, 1);
    assert.equal(evidenciaComAcaoTardia.evidencia.acoesContadas, 1,
      "somente a ação originalmente registrada dentro da janela pode ser contada");
    assert.equal(
      evidenciaComAcaoTardia.participantes.find((p) => p.characterId === PERSONAGEM_JOGADOR)?.metricasObservadas.acoesLivres,
      1,
      "o painel não pode atribuir a ação posterior ao combate",
    );

    const NPC_VAMPIRO_CAIXAO_PRIMEIRO = "npc-xp-vampiro-divergente";
    const ENCONTRO_VAMPIRO_CAIXAO_PRIMEIRO = "enc-xp-vampiro-divergente";
    db.insert(schema.characters).values({
      id: NPC_VAMPIRO_CAIXAO_PRIMEIRO,
      campaignId: CAMPANHA_ID,
      membershipId: MEM_MESTRE,
      name: "Vampiro com caixão destruído antes do HP zero",
      status: "aprovada",
      isNpc: true,
      data: {
        ...dadosVampiroValido,
        __vampiro: {
          ...dadosVampiroValido.__vampiro,
          caixaoInventoryEntryId: "caixao-vampiro-caixao-primeiro",
        },
        __morte: [{
          em: "2026-12-20T10:31:00.000Z",
          causa: "Epoch divergente",
          revertidaEm: null,
        }],
      },
      createdAt: new Date("2026-12-19T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:31:00.000Z"),
    }).run();
    db.insert(schema.combatEncounters).values({
      id: ENCONTRO_VAMPIRO_CAIXAO_PRIMEIRO,
      campaignId: CAMPANHA_ID,
      nome: "Encontro com caixão destruído antes do HP zero",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [
        { atorId: MEM_JOGADOR, nome: "Jogador", tipo: "jogador", refId: MEM_JOGADOR },
        { atorId: "npc:" + NPC_VAMPIRO_CAIXAO_PRIMEIRO, nome: "Vampiro com caixão destruído primeiro", tipo: "npc", refId: NPC_VAMPIRO_CAIXAO_PRIMEIRO },
      ],
      data: {
        resolucoes: [],
        acoes: [{
          ...movimento,
          requestId: "movimento:" + ENCONTRO_VAMPIRO_CAIXAO_PRIMEIRO + ":" + MEM_JOGADOR + ":1",
          hash: "hash-movimento-vampiro-caixao-primeiro",
        }, {
          ...testeObjetivo,
          requestId: "teste:" + ENCONTRO_VAMPIRO_CAIXAO_PRIMEIRO + ":objetivo",
          hash: "hash-teste-vampiro-caixao-primeiro",
        }],
        __xpPersonagens: {
          [MEM_JOGADOR]: PERSONAGEM_JOGADOR,
          ["npc:" + NPC_VAMPIRO_CAIXAO_PRIMEIRO]: NPC_VAMPIRO_CAIXAO_PRIMEIRO,
        },
        __xpRodadas: [snapshotXpDoEncontro(NPC_VAMPIRO_CAIXAO_PRIMEIRO)],
      },
      createdBy: MESTRE_ID,
      createdAt: new Date("2026-12-20T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:45:00.000Z"),
    }).run();
    const propostaVampiroCaixaoPrimeiro = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-vampiro-caixao-primeiro",
      encontroId: ENCONTRO_VAMPIRO_CAIXAO_PRIMEIRO,
      desafioCharacterId: NPC_VAMPIRO_CAIXAO_PRIMEIRO,
    });
    assert.equal(propostaVampiroCaixaoPrimeiro.status, 201, await propostaVampiroCaixaoPrimeiro.clone().text(),
      "caixão destruído antes do HP zero deve permitir a recompensa após a morte definitiva");

    const evidenciaResp = await requisicao("GET", base + "/encontros/" + ENCONTRO_ID + "/evidencias");
    assert.equal(evidenciaResp.status, 200, await evidenciaResp.clone().text());
    const evidencia = await evidenciaResp.json() as {
      fatoresAutomaticosDisponiveis: boolean;
      fatoresAutomaticosRodada: { rodada: number; dificuldade: number; risco: number }[];
      motivoFatoresAutomaticos: string | null;
      evidencia: { acoesContadas: number };
      evidenciaPorRodada: {
        rodada: number; ataques: number; defesas: number; testesAcao: number;
        testesAcaoBemSucedidos: number; acoesLivres: number; acoesLegitimas: number;
        momentosCriticosConfirmados: number; acoesPorCategoria: Record<string, number>;
        sucessosPorCategoria: Record<string, number>;
        movimentos: number; etapasD10: number; danoAplicado: number;
        danoAbsorvido: number; curaAplicada: number; poderesUsados: number;
        poderesPorKey: Record<string, number>;
        sangueGasto: number; municaoConsumida: number; municoesPorTipo: Record<string, number>;
        personagensAtuantes: number;
        acoesLivres: number;
        alvosControleConfirmados: number;
        alvosSuporteConfirmados: number;
        objetivosAvancados: number;
        objetivosConcluidos: number;
      }[];
      participantes: {
        characterId: string;
        indicadoresAutomaticos: { quantidade: number; impactoTatico: number; objetivos: number; momentoCritico: number; controle: number; suporte: number; resultadoColetivo: number };
        metricasObservadas: {
          acoesLivres: number; acoesLegitimas: number;
          acoesPorCategoria: Record<string, number>;
          sucessosPorCategoria: Record<string, number>;
          acoesObjetivoD10ComSucesso: number;
          momentosCriticosConfirmados: number;
          municaoConsumida: number;
          municoesPorTipo: Record<string, number>;
          poderesUsados: number; poderesPorKey: Record<string, number>; sangueGasto: number;
          evidenciaContribuicaoMinima: {
            tiposAcoes: {
              ataques: number; defesas: number; movimentos: number; testesD10: number;
              acoesLegitimas: number; acoesGratuitasComImpacto: number;
            };
            oportunidadesConsumidas: { acaoPrincipal: number; reacao: number; movimento: number };
            recursosGastos: { sangue: number; municao: number; poderes: number };
            unidades: number;
          };
        };
      }[];
    };
    assert.equal(evidencia.evidencia.acoesContadas, 2);
    assert.equal(evidencia.fatoresAutomaticosDisponiveis, true);
    assert.equal(evidencia.motivoFatoresAutomaticos, null);
    assert.equal(evidencia.fatoresAutomaticosRodada.length, 1);
    assert.equal(evidencia.fatoresAutomaticosRodada[0].rodada, 1);
    assert.ok([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].includes(evidencia.fatoresAutomaticosRodada[0].dificuldade));
    assert.ok([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].includes(evidencia.fatoresAutomaticosRodada[0].risco));
    const participanteXp = evidencia.participantes.find((p) => p.characterId === PERSONAGEM_JOGADOR);
    assert.deepEqual(participanteXp?.indicadoresAutomaticos, {
      quantidade: 3,
      impactoTatico: 30,
      objetivos: 1,
      momentoCritico: 1,
      controle: 0,
      suporte: 0,
      resultadoColetivo: 0,
    });
    assert.equal(participanteXp?.metricasObservadas.acoesLegitimas, 0);
    assert.deepEqual(participanteXp?.metricasObservadas.acoesPorCategoria, { objetivo: 1 });
    assert.deepEqual(participanteXp?.metricasObservadas.sucessosPorCategoria, { objetivo: 1 });
    assert.equal(participanteXp?.metricasObservadas.acoesObjetivoD10ComSucesso, 1);
    assert.equal(participanteXp?.metricasObservadas.municaoConsumida, 1);
    assert.deepEqual(participanteXp?.metricasObservadas.municoesPorTipo, { "calibre-xp-http": 1 });
    assert.equal(participanteXp?.metricasObservadas.poderesUsados, 1);
    assert.deepEqual(participanteXp?.metricasObservadas.poderesPorKey, { celeridade: 1 });
    assert.deepEqual(participanteXp?.metricasObservadas.evidenciaContribuicaoMinima, {
      tiposAcoes: {
        ataques: 1, defesas: 0, movimentos: 1, testesD10: 1,
        acoesLegitimas: 0, acoesGratuitasComImpacto: 0,
      },
      oportunidadesConsumidas: { acaoPrincipal: 2, reacao: 0, movimento: 1 },
      recursosGastos: { sangue: 1, municao: 1, poderes: 1 },
      unidades: 3,
    });
    assert.deepEqual(evidencia.evidenciaPorRodada[0], {
      rodada: 1, ataques: 1, defesas: 0, testesAcao: 1, testesAcaoBemSucedidos: 1,
      acoesLivres: 0, acoesLegitimas: 0,
      acoesPorCategoria: { objetivo: 1 }, sucessosPorCategoria: { objetivo: 1 },
      poderesUsados: 1, poderesPorKey: { celeridade: 1 }, movimentos: 1, etapasD10: 1,
      danoAplicado: 30, danoAbsorvido: 0, curaAplicada: 0,
      alvosControleConfirmados: 0, alvosSuporteConfirmados: 0,
      objetivosAvancados: 1, objetivosConcluidos: 0, momentosCriticosConfirmados: 1,
      sangueGasto: 1, municaoConsumida: 1, municoesPorTipo: { "calibre-xp-http": 1 },
      personagensAtuantes: 2,
      acoesLivres: 0, alvosControleConfirmados: 0, alvosSuporteConfirmados: 0,
      objetivosAvancados: 1, objetivosConcluidos: 0,
    });

    const payloadAdulterado = {
      ...payloadProposta,
      requestId: "proposta-xp-http-adulterada",
      contribuicoes: [{
        ...payloadProposta.contribuicoes[0],
        valores: { quantidade: 999, impactoTatico: 999, objetivos: 999, momentoCritico: 999, controle: 999, suporte: 999, resultadoColetivo: 999 },
      }],
    };
    const tentativaAdulterada = await requisicao("POST", base + "/propostas", payloadAdulterado);
    assert.equal(tentativaAdulterada.status, 400, "cliente não pode escolher indicadores calculados do combate");

    // Morte anterior ao combate não pode habilitar uma recompensa nova.
    const npcMortoAntes = "npc-xp-morte-anterior";
    const encontroMorteAnterior = "enc-xp-morte-anterior";
    db.insert(schema.characters).values({
      id: npcMortoAntes,
      campaignId: CAMPANHA_ID,
      membershipId: MEM_MESTRE,
      name: "Boss morto antes do encontro",
      status: "aprovada",
      isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{ em: "2026-12-20T09:30:00.000Z", causa: "Morte anterior", revertidaEm: null }],
      },
      createdAt: new Date("2026-12-19T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T09:30:00.000Z"),
    }).run();
    db.insert(schema.combatEncounters).values({
      id: encontroMorteAnterior,
      campaignId: CAMPANHA_ID,
      nome: "Encontro iniciado depois da morte",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [
        { atorId: MEM_JOGADOR, nome: "Jogador", tipo: "jogador", refId: MEM_JOGADOR },
        { atorId: "npc:" + npcMortoAntes, nome: "Boss morto antes", tipo: "npc", refId: npcMortoAntes },
      ],
      data: {
        resolucoes: [],
        acoes: [{
          ...movimento,
          requestId: "movimento:" + encontroMorteAnterior + ":" + MEM_JOGADOR + ":1",
          hash: "hash-movimento-morte-anterior",
        }, {
          ...testeObjetivo,
          requestId: "teste:" + encontroMorteAnterior + ":objetivo",
          hash: "hash-teste-morte-anterior",
        }],
        __xpPersonagens: {
          [MEM_JOGADOR]: PERSONAGEM_JOGADOR,
          ["npc:" + npcMortoAntes]: npcMortoAntes,
        },
        __xpRodadas: [snapshotXpDoEncontro(npcMortoAntes)],
      },
      createdBy: MESTRE_ID,
      createdAt: new Date("2026-12-20T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:45:00.000Z"),
    }).run();
    const propostaDeMorteAnterior = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-morte-anterior",
      encontroId: encontroMorteAnterior,
      desafioCharacterId: npcMortoAntes,
    });
    assert.equal(propostaDeMorteAnterior.status, 409, await propostaDeMorteAnterior.clone().text());
    assert.equal(
      (await propostaDeMorteAnterior.json() as { codigo: string }).codigo,
      "desafio_nao_derrotado",
      "um NPC já morto antes do encontro não pode ser usado para criar XP",
    );

    // Uma morte posterior não pode ser atribuída retroativamente a um
    // ataque letal antigo apenas porque ambas cabem no updatedAt ampliado.
    const npcMortoDepois = "npc-xp-morte-posterior";
    const encontroMortePosterior = "enc-xp-morte-posterior";
    db.insert(schema.characters).values({
      id: npcMortoDepois,
      campaignId: CAMPANHA_ID,
      membershipId: MEM_MESTRE,
      name: "Boss morto novamente depois do encontro",
      status: "aprovada",
      isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{ em: "2026-12-20T10:40:00.000Z", causa: "Nova morte após o combate", revertidaEm: null }],
      },
      createdAt: new Date("2026-12-19T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:40:00.000Z"),
    }).run();
    db.insert(schema.combatEncounters).values({
      id: encontroMortePosterior,
      campaignId: CAMPANHA_ID,
      nome: "Encontro com morte posterior divergente",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [
        { atorId: MEM_JOGADOR, nome: "Jogador", tipo: "jogador", refId: MEM_JOGADOR },
        { atorId: "npc:" + npcMortoDepois, nome: "Boss com morte posterior", tipo: "npc", refId: npcMortoDepois },
      ],
      data: {
        resolucoes: [{
          ...resolucao,
          requestId: "atk-xp-morte-posterior",
          hash: "hash-atk-xp-morte-posterior",
          alvo: { atorId: "npc:" + npcMortoDepois, nome: "Boss com morte posterior", characterId: npcMortoDepois },
        }],
        acoes: [{
          ...movimento,
          requestId: "movimento:" + encontroMortePosterior + ":" + MEM_JOGADOR + ":1",
          hash: "hash-movimento-morte-posterior",
        }, {
          ...testeObjetivo,
          requestId: "teste:" + encontroMortePosterior + ":objetivo",
          hash: "hash-teste-morte-posterior",
        }],
        __xpPersonagens: {
          [MEM_JOGADOR]: PERSONAGEM_JOGADOR,
          ["npc:" + npcMortoDepois]: npcMortoDepois,
        },
        __xpRodadas: [snapshotXpDoEncontro(npcMortoDepois)],
      },
      createdBy: MESTRE_ID,
      createdAt: new Date("2026-12-20T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:45:00.000Z"),
    }).run();
    const propostaDeMortePosterior = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-morte-posterior",
      encontroId: encontroMortePosterior,
      desafioCharacterId: npcMortoDepois,
    });
    assert.equal(propostaDeMortePosterior.status, 409, await propostaDeMortePosterior.clone().text());
    assert.equal(
      (await propostaDeMortePosterior.json() as { codigo: string }).codigo,
      "desafio_nao_derrotado",
      "a epoch de morte precisa corresponder ao ataque letal registrado",
    );

    // Um pacote externo pode trazer JSON coerente e hashes recomputados,
    // mas o servidor de destino não consegue provar a autoria original.
    // O histórico deve ser consultável apenas como registro, nunca virar XP.
    const encontroImportado = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroMortePosterior)).get();
    assert.ok(encontroImportado);
    const dadosImportados = encontroImportado.data as Record<string, unknown>;
    db.update(schema.combatEncounters).set({
      data: { ...dadosImportados, __xpEvidenciaImportadaNaoVerificada: true },
    }).where(eq(schema.combatEncounters.id, encontroMortePosterior)).run();
    const listaEncontros = await requisicao("GET", base + "/encontros");
    assert.equal(listaEncontros.status, 200, await listaEncontros.clone().text());
    const encontrosListados = await listaEncontros.json() as {
      encontros: { id: string; evidenciaVerificavel: boolean }[];
    };
    assert.equal(
      encontrosListados.encontros.find((item) => item.id === encontroMortePosterior)?.evidenciaVerificavel,
      false,
      "a lista de encontros deve expor a proveniência da evidência",
    );
    const leituraEvidenciaImportada = await requisicao(
      "GET",
      base + "/encontros/" + encontroMortePosterior + "/evidencias",
    );
    assert.equal(leituraEvidenciaImportada.status, 409);
    assert.equal(
      (await leituraEvidenciaImportada.json() as { codigo: string }).codigo,
      "evidencia_importada_nao_verificada",
    );
    const propostaDeEncontroImportado = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-backup-externo",
      encontroId: encontroMortePosterior,
      desafioCharacterId: npcMortoDepois,
    });
    assert.equal(propostaDeEncontroImportado.status, 409);
    assert.equal(
      (await propostaDeEncontroImportado.json() as { codigo: string }).codigo,
      "evidencia_importada_nao_verificada",
    );

    const respostaProposta = await requisicao("POST", base + "/propostas", payloadProposta);
    assert.equal(respostaProposta.status, 201, await respostaProposta.clone().text());
    const criada = await respostaProposta.json() as {
      replay: boolean;
      proposta: {
        id: string;
        status: string;
        avaliacao: {
          origem: string;
          versaoFormulaRodada: number;
          fatoresRodada: { rodada: number; dificuldade: number; risco: number }[];
          indicadoresAutomaticos: Record<string, { quantidade: number; impactoTatico: number; objetivos: number; momentoCritico: number; controle: number; suporte: number; resultadoColetivo: number }>;
          acoesObjetivoComSucesso: Record<string, number>;
          janelaEvidencia: { inicio: string; fim: string; rodadas: number };
          hashEvidenciaCombate: string;
        };
        calculo: { mediaDificuldade: number; mediaRisco: number; totalXp: number; parcelas: { characterId: string; quantidade: number; contribuicaoMinimaGarantida: boolean; valores: { quantidade: number; impactoTatico: number; objetivos: number; momentoCritico: number; controle: number; suporte: number; resultadoColetivo: number } }[] };
      };
    };
    assert.equal(criada.replay, false);
    assert.equal(criada.proposta.status, "pendente");
    assert.equal(criada.proposta.avaliacao.origem, "automatica_parcial");
    assert.equal(criada.proposta.avaliacao.versaoFormulaRodada, 1);
    assert.match(criada.proposta.avaliacao.hashEvidenciaCombate, /^[a-f0-9]{64}$/);
    assert.equal(criada.proposta.avaliacao.janelaEvidencia.rodadas, 1);
    assert.equal(criada.proposta.avaliacao.janelaEvidencia.inicio, "2026-12-20T10:00:00.000Z");
    assert.equal(criada.proposta.avaliacao.janelaEvidencia.fim, "2026-12-20T10:45:00.000Z");
    assert.equal(criada.proposta.avaliacao.fatoresRodada.length, 1);
    assert.equal(criada.proposta.avaliacao.fatoresRodada[0].rodada, 1);
    assert.ok([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].includes(criada.proposta.avaliacao.fatoresRodada[0].dificuldade));
    assert.ok([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].includes(criada.proposta.avaliacao.fatoresRodada[0].risco));
    assert.deepEqual(criada.proposta.avaliacao.indicadoresAutomaticos[PERSONAGEM_JOGADOR], {
      quantidade: 3,
      impactoTatico: 30,
      objetivos: 1,
      momentoCritico: 1,
      controle: 0,
      suporte: 0,
      resultadoColetivo: 10,
    });
    assert.equal(criada.proposta.calculo.parcelas[0].valores.resultadoColetivo, 10,
      "vitória coletiva é calculada e congelada na proposta após derrota definitiva");
    assert.deepEqual(criada.proposta.avaliacao.acoesObjetivoComSucesso, { [PERSONAGEM_JOGADOR]: 1 });
    const fatorAutomatico = criada.proposta.avaliacao.fatoresRodada[0];
    assert.deepEqual(criada.proposta.avaliacao.fatoresRodada, evidencia.fatoresAutomaticosRodada,
      "fatores legados enviados pelo navegador nunca substituem o cálculo do servidor");
    assert.ok(fatorAutomatico.dificuldade !== 2 || fatorAutomatico.risco !== 2,
      "fatores manuais divergentes não podem controlar a recompensa");
    assert.equal(criada.proposta.calculo.mediaDificuldade, fatorAutomatico.dificuldade);
    assert.equal(criada.proposta.calculo.mediaRisco, fatorAutomatico.risco);
    assert.equal(criada.proposta.calculo.totalXp, Math.round(100 * fatorAutomatico.dificuldade * fatorAutomatico.risco));
    assert.deepEqual(criada.proposta.calculo.parcelas.map((p) => [
      p.characterId, p.quantidade, p.valores.quantidade, p.valores.impactoTatico,
      p.valores.objetivos, p.valores.momentoCritico, p.valores.resultadoColetivo,
    ]), [[PERSONAGEM_JOGADOR, criada.proposta.calculo.totalXp, 10, 10, 10, 10, 10]],
    "fatores e critérios contextuais são derivados a partir dos snapshots e eventos no servidor");

    // A aprovação precisa recalcular a proposta a partir dos snapshots e
    // eventos atuais. Uma divergência persistida no cálculo não pode chegar
    // ao ledger mesmo quando o hash geral de combate permanece intacto.
    const encontroAntesCalculoAdulterado = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, ENCONTRO_ID)).get();
    assert.ok(encontroAntesCalculoAdulterado);
    const dadosAntesCalculoAdulterado = encontroAntesCalculoAdulterado.data as Record<string, unknown>;
    const propostaPersistidaOriginal = dadosAntesCalculoAdulterado.xpRecompensa as Record<string, unknown>;
    const avaliacaoPersistidaOriginal = propostaPersistidaOriginal.avaliacao as Record<string, unknown>;
    const fatoresPersistidosOriginais = avaliacaoPersistidaOriginal.fatoresRodada as { rodada: number; dificuldade: number; risco: number }[];
    const indicadoresPersistidosOriginais = avaliacaoPersistidaOriginal.indicadoresAutomaticos as Record<string, { quantidade: number; impactoTatico: number; objetivos: number; momentoCritico: number; controle: number; suporte: number }>;
    const calculoPersistidoOriginal = propostaPersistidaOriginal.calculo as Record<string, unknown>;

    const propostaComFatorAdulterado = {
      ...propostaPersistidaOriginal,
      avaliacao: {
        ...avaliacaoPersistidaOriginal,
        fatoresRodada: fatoresPersistidosOriginais.map((fator) => ({
          ...fator,
          dificuldade: fator.dificuldade === 0.5 ? 0.75 : 0.5,
        })),
      },
    };
    db.update(schema.combatEncounters).set({
      data: { ...dadosAntesCalculoAdulterado, xpRecompensa: propostaComFatorAdulterado },
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();
    const aprovacaoFatorAdulterado = await requisicao(
      "POST", base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-fator-adulterado" },
    );
    assert.equal(aprovacaoFatorAdulterado.status, 409);
    assert.equal((await aprovacaoFatorAdulterado.json() as { codigo: string }).codigo, "fatores_rodada_divergentes");
    db.update(schema.combatEncounters).set({ data: dadosAntesCalculoAdulterado })
      .where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();

    const indicadoresJogadorOriginal = indicadoresPersistidosOriginais[PERSONAGEM_JOGADOR];
    const propostaComIndicadorAdulterado = {
      ...propostaPersistidaOriginal,
      avaliacao: {
        ...avaliacaoPersistidaOriginal,
        indicadoresAutomaticos: {
          ...indicadoresPersistidosOriginais,
          [PERSONAGEM_JOGADOR]: {
            ...indicadoresJogadorOriginal,
            quantidade: indicadoresJogadorOriginal.quantidade + 1,
          },
        },
      },
    };
    db.update(schema.combatEncounters).set({
      data: { ...dadosAntesCalculoAdulterado, xpRecompensa: propostaComIndicadorAdulterado },
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();
    const aprovacaoIndicadorAdulterado = await requisicao(
      "POST", base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-indicador-adulterado" },
    );
    assert.equal(aprovacaoIndicadorAdulterado.status, 409);
    assert.equal((await aprovacaoIndicadorAdulterado.json() as { codigo: string }).codigo, "indicadores_xp_divergentes");
    db.update(schema.combatEncounters).set({ data: dadosAntesCalculoAdulterado })
      .where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();

    db.update(schema.combatEncounters).set({
      data: {
        ...dadosAntesCalculoAdulterado,
        xpRecompensa: {
          ...propostaPersistidaOriginal,
          calculo: { ...calculoPersistidoOriginal, totalXp: Number(calculoPersistidoOriginal.totalXp) + 1 },
        },
      },
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();
    const aprovacaoCalculoAdulterado = await requisicao(
      "POST", base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-calculo-adulterado" },
    );
    assert.equal(aprovacaoCalculoAdulterado.status, 409);
    assert.equal((await aprovacaoCalculoAdulterado.json() as { codigo: string }).codigo, "calculo_xp_divergente");
    const jogadorSemXpCalculoAdulterado = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((jogadorSemXpCalculoAdulterado?.data as Record<string, unknown>).__xp, undefined);
    db.update(schema.combatEncounters).set({ data: dadosAntesCalculoAdulterado })
      .where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();

    const replayProposta = await requisicao("POST", base + "/propostas", payloadProposta);
    assert.equal(replayProposta.status, 200);
    assert.equal((await replayProposta.json() as { replay: boolean }).replay, true);

    // Ajustes também dependem da revisão da configuração que originou
    // a proposta. Configuração alterada exige nova proposta, não um ajuste
    // sobre um cálculo que já deixou de representar a campanha.
    const campanhaAntesConfigObsoleta = db.select().from(schema.campaigns)
      .where(eq(schema.campaigns.id, CAMPANHA_ID)).get();
    assert.ok(campanhaAntesConfigObsoleta);
    const settingsOriginais = campanhaAntesConfigObsoleta.settings as Record<string, unknown>;
    const xpConfigOriginal = settingsOriginais.xpRecompensas as Record<string, unknown>;
    db.update(schema.campaigns).set({
      settings: {
        ...settingsOriginais,
        xpRecompensas: { ...xpConfigOriginal, revisao: Number(xpConfigOriginal.revisao) + 1 },
      },
    }).where(eq(schema.campaigns.id, CAMPANHA_ID)).run();
    const ajusteConfigObsoleta = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/ajustar",
      {
        requestId: "ajuste-xp-config-obsoleta",
        motivo: "Não deve ajustar cálculo de configuração anterior.",
        parcelas: [{ characterId: PERSONAGEM_JOGADOR, quantidade: 999 }],
      },
    );
    assert.equal(ajusteConfigObsoleta.status, 409);
    assert.equal(
      (await ajusteConfigObsoleta.json() as { codigo: string }).codigo,
      "configuracao_xp_alterada",
    );
    db.update(schema.campaigns).set({ settings: settingsOriginais })
      .where(eq(schema.campaigns.id, CAMPANHA_ID)).run();

    const ajuste = await requisicao("POST", base + "/propostas/" + ENCONTRO_ID + "/ajustar", {
      requestId: "ajuste-xp-http-0001",
      motivo: "Ajuste adjudicado pelo Mestre para homologar o fluxo.",
      parcelas: [{ characterId: PERSONAGEM_JOGADOR, quantidade: 120 }],
    });
    assert.equal(ajuste.status, 200, await ajuste.clone().text());
    assert.equal((await ajuste.json() as { proposta: { parcelasAjustadas: { quantidade: number }[] } }).proposta.parcelasAjustadas[0].quantidade, 120);

    const corpoAjuste = {
      requestId: "ajuste-xp-http-0001",
      motivo: "Ajuste adjudicado pelo Mestre para homologar o fluxo.",
      parcelas: [{ characterId: PERSONAGEM_JOGADOR, quantidade: 120 }],
    };
    const replayAjuste = await requisicao("POST", base + "/propostas/" + ENCONTRO_ID + "/ajustar", corpoAjuste);
    assert.equal(replayAjuste.status, 200);
    assert.equal((await replayAjuste.json() as { replay: boolean }).replay, true);
    const segundoCorpoAjuste = {
      requestId: "ajuste-xp-http-0002",
      motivo: "Segundo ajuste deliberado pelo Mestre.",
      parcelas: [{ characterId: PERSONAGEM_JOGADOR, quantidade: 130 }],
    };
    const segundoAjuste = await requisicao(
      "POST", base + "/propostas/" + ENCONTRO_ID + "/ajustar", segundoCorpoAjuste,
    );
    assert.equal(segundoAjuste.status, 200, await segundoAjuste.clone().text());
    assert.equal(
      (await segundoAjuste.json() as { proposta: { parcelasAjustadas: { quantidade: number }[] } })
        .proposta.parcelasAjustadas[0].quantidade,
      130,
    );

    // Repetir o requestId do primeiro ajuste depois do segundo não pode
    // restaurar silenciosamente a parcela antiga.
    const replayAjusteAntigo = await requisicao(
      "POST", base + "/propostas/" + ENCONTRO_ID + "/ajustar", corpoAjuste,
    );
    assert.equal(replayAjusteAntigo.status, 200);
    const replayAntigo = await replayAjusteAntigo.json() as {
      replay: boolean;
      proposta: { parcelasAjustadas: { quantidade: number }[] };
    };
    assert.equal(replayAntigo.replay, true);
    assert.equal(replayAntigo.proposta.parcelasAjustadas[0].quantidade, 130,
      "replay histórico não pode reverter o ajuste mais recente");

    const ajusteDivergente = await requisicao("POST", base + "/propostas/" + ENCONTRO_ID + "/ajustar", {
      ...corpoAjuste,
      parcelas: [{ characterId: PERSONAGEM_JOGADOR, quantidade: 999 }],
    });
    assert.equal(ajusteDivergente.status, 409);
    assert.equal((await ajusteDivergente.json() as { codigo: string }).codigo, "request_id_payload_divergente");


    // A proposta congela também o conjunto de eventos que gerou as métricas.
    // Alterar uma resolução após a avaliação precisa impedir a concessão,
    // mesmo que os snapshots factuais por rodada permaneçam intactos.
    const encontroAntesAlteracao = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, ENCONTRO_ID)).get();
    assert.ok(encontroAntesAlteracao);
    const dadosAntesAlteracao = encontroAntesAlteracao.data as Record<string, unknown>;
    db.update(schema.combatEncounters).set({
      data: { ...dadosAntesAlteracao, __xpEvidenciaImportadaNaoVerificada: true },
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();
    const ajusteDeBackupImportado = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/ajustar",
      {
        requestId: "ajuste-xp-backup-externo",
        motivo: "Tentativa de alterar proposta histórica importada.",
        parcelas: [{ characterId: PERSONAGEM_JOGADOR, quantidade: 999 }],
      },
    );
    assert.equal(ajusteDeBackupImportado.status, 409);
    assert.equal(
      (await ajusteDeBackupImportado.json() as { codigo: string }).codigo,
      "evidencia_importada_nao_verificada",
    );
    const aprovacaoDeBackupImportado = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-backup-externo" },
    );
    assert.equal(aprovacaoDeBackupImportado.status, 409);
    assert.equal(
      (await aprovacaoDeBackupImportado.json() as { codigo: string }).codigo,
      "evidencia_importada_nao_verificada",
    );
    const semXpAposBackupImportado = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((semXpAposBackupImportado?.data as Record<string, unknown>).__xp, undefined);
    db.update(schema.combatEncounters).set({
      data: dadosAntesAlteracao,
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();
    const resolucaoNormalizada = db.select().from(schema.combatEncounterResolutions)
      .where(eq(schema.combatEncounterResolutions.encounterId, ENCONTRO_ID)).get();
    assert.ok(resolucaoNormalizada, "resolução deveria estar na tabela append-only");
    const payloadResolucaoOriginal = resolucaoNormalizada.payload;
    const payloadOriginalObjeto = payloadResolucaoOriginal as Record<string, unknown>;
    const resultadoOriginalObjeto = payloadOriginalObjeto.resultado as Record<string, unknown>;
    const danoOriginalObjeto = resultadoOriginalObjeto.dano as Record<string, unknown>;
    const payloadResolucaoAlterado = {
      ...payloadOriginalObjeto,
      // Mantém o hash da requisição intacto e altera apenas o resultado
      // calculado pelo servidor: o payloadHash deve detectar essa adulteração.
      resultado: {
        ...resultadoOriginalObjeto,
        dano: { ...danoOriginalObjeto, final: Number(danoOriginalObjeto.final) + 1 },
      },
    };
    db.update(schema.combatEncounterResolutions).set({
      payload: payloadResolucaoAlterado,
    }).where(eq(schema.combatEncounterResolutions.encounterId, ENCONTRO_ID)).run();
    const aprovacaoComEvidenciaAlterada = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-evidencia-alterada" },
    );
    assert.equal(aprovacaoComEvidenciaAlterada.status, 409, await aprovacaoComEvidenciaAlterada.clone().text());
    assert.match(
      (await aprovacaoComEvidenciaAlterada.json() as { erro: string }).erro,
      /resoluções, ações ou identidades.*mudaram/i,
    );
    db.update(schema.combatEncounterResolutions).set({
      payload: payloadResolucaoOriginal,
    }).where(eq(schema.combatEncounterResolutions.encounterId, ENCONTRO_ID)).run();
    const jogadorSemXpAposAdulteracao = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((jogadorSemXpAposAdulteracao?.data as Record<string, unknown>).__xp, undefined,
      "evidência alterada nunca pode conceder XP");
    // Restaura os eventos originais do banco de teste para provar que a
    // aprovação normal continua possível após retirar a adulteração.
    db.update(schema.combatEncounters).set({
      data: dadosAntesAlteracao,
      updatedAt: new Date(),
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();

    // A janela original também é parte da evidência congelada. Alterá-la
    // depois da proposta não pode ampliar nem reduzir retroativamente o
    // período aceito para as ações.
    const propostaAntesJanela = dadosAntesAlteracao.xpRecompensa as {
      avaliacao: { janelaEvidencia: { inicio: string; fim: string; rodadas: number } };
    };
    const propostaComJanelaAlterada = {
      ...propostaAntesJanela,
      avaliacao: {
        ...propostaAntesJanela.avaliacao,
        janelaEvidencia: {
          ...propostaAntesJanela.avaliacao.janelaEvidencia,
          fim: "2026-12-20T10:44:59.999Z",
        },
      },
    };
    db.update(schema.combatEncounters).set({
      data: { ...dadosAntesAlteracao, xpRecompensa: propostaComJanelaAlterada },
      updatedAt: new Date(),
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();
    const aprovacaoComJanelaAlterada = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-janela-alterada" },
    );
    assert.equal(aprovacaoComJanelaAlterada.status, 409, await aprovacaoComJanelaAlterada.clone().text());
    const jogadorSemXpAposJanelaAlterada = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((jogadorSemXpAposJanelaAlterada?.data as Record<string, unknown>).__xp, undefined,
      "janela adulterada nunca pode conceder XP");

    db.update(schema.combatEncounters).set({
      data: dadosAntesAlteracao,
      updatedAt: new Date(),
    }).where(eq(schema.combatEncounters.id, ENCONTRO_ID)).run();

    // Tier do desafio também é imutável para a proposta: promovê-lo de
    // Boss a MVP entre proposta e aprovação não pode elevar a recompensa.
    const bossAntesMudancaTier = db.select().from(schema.characters)
      .where(eq(schema.characters.id, NPC_BOSS)).get();
    assert.ok(bossAntesMudancaTier);
    const dadosBossAntesTier = bossAntesMudancaTier.data as Record<string, unknown>;
    db.update(schema.characters).set({
      data: { ...dadosBossAntesTier, __npcTier: "mvp" },
    }).where(eq(schema.characters.id, NPC_BOSS)).run();
    const aprovacaoTierAlterado = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-tier-alterado" },
    );
    assert.equal(aprovacaoTierAlterado.status, 409, await aprovacaoTierAlterado.clone().text());
    assert.match(
      (await aprovacaoTierAlterado.json() as { erro: string }).erro,
      /Tier ou derrota definitiva do desafio mudou/i,
    );
    const jogadorSemXpAposTierAlterado = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((jogadorSemXpAposTierAlterado?.data as Record<string, unknown>).__xp, undefined,
      "alterar o tier depois da proposta nunca pode aumentar ou conceder XP");
    db.update(schema.characters).set({ data: dadosBossAntesTier })
      .where(eq(schema.characters.id, NPC_BOSS)).run();

    // Elegibilidade da ficha é revalidada no momento do pagamento, não
    // apenas congelada quando ela entrou no encontro.
    const fichaAntesBloqueio = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.ok(fichaAntesBloqueio);
    db.update(schema.characters).set({ status: "bloqueada" })
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).run();
    const aprovacaoFichaBloqueada = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-ficha-bloqueada" },
    );
    assert.equal(aprovacaoFichaBloqueada.status, 409, await aprovacaoFichaBloqueada.clone().text());
    assert.match(
      (await aprovacaoFichaBloqueada.json() as { erro: string }).erro,
      /não está mais aprovada/i,
    );
    const fichaSemXpBloqueada = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((fichaSemXpBloqueada?.data as Record<string, unknown>).__xp, undefined,
      "ficha bloqueada não pode receber XP");
    db.update(schema.characters).set({ status: "aprovada" })
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).run();

    // A configuração também é congelada pela proposta. Alteração de revisão
    // invalida a aprovação, mesmo quando tier, ficha e evidências continuam iguais.
    const campanhaAntesConfigAprovacao = db.select().from(schema.campaigns)
      .where(eq(schema.campaigns.id, CAMPANHA_ID)).get();
    assert.ok(campanhaAntesConfigAprovacao);
    const settingsAntesConfigAprovacao = campanhaAntesConfigAprovacao.settings as Record<string, unknown>;
    const xpConfigAntesAprovacao = settingsAntesConfigAprovacao.xpRecompensas as Record<string, unknown>;
    db.update(schema.campaigns).set({
      settings: {
        ...settingsAntesConfigAprovacao,
        xpRecompensas: {
          ...xpConfigAntesAprovacao,
          revisao: Number(xpConfigAntesAprovacao.revisao) + 1,
        },
      },
    }).where(eq(schema.campaigns.id, CAMPANHA_ID)).run();
    const aprovacaoConfigAlterada = await requisicao(
      "POST",
      base + "/propostas/" + ENCONTRO_ID + "/aprovar",
      { requestId: "aprovacao-xp-config-alterada" },
    );
    assert.equal(aprovacaoConfigAlterada.status, 409);
    assert.match(
      (await aprovacaoConfigAlterada.json() as { erro: string }).erro,
      /configuração da campanha mudou após a proposta/i,
    );
    const jogadorSemXpAposConfigAlterada = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((jogadorSemXpAposConfigAlterada?.data as Record<string, unknown>).__xp, undefined);
    db.update(schema.campaigns).set({ settings: settingsAntesConfigAprovacao })
      .where(eq(schema.campaigns.id, CAMPANHA_ID)).run();

    const antesAprovacao = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal((antesAprovacao?.data as Record<string, unknown>).__xp, undefined,
      "proposta e ajuste não podem creditar XP antes da aprovação");

    const requestAprovacao = "aprovacao-xp-http-concorrente-0001";
    // Duas requisições simultâneas com o mesmo requestId devem produzir
    // exatamente uma concessão e uma resposta de replay, nunca dois lotes.
    const [aprovada, aprovacaoConcorrente] = await Promise.all([
      requisicao("POST", base + "/propostas/" + ENCONTRO_ID + "/aprovar", { requestId: requestAprovacao }),
      requisicao("POST", base + "/propostas/" + ENCONTRO_ID + "/aprovar", { requestId: requestAprovacao }),
    ]);
    assert.equal(aprovada.status, 200, await aprovada.clone().text());
    assert.equal(aprovacaoConcorrente.status, 200, await aprovacaoConcorrente.clone().text());
    const resultadosConcorrentes = await Promise.all([
      aprovada.json(),
      aprovacaoConcorrente.json(),
    ]) as {
      ok: boolean; replay: boolean; totalXp: number;
      parcelas: { characterId: string; quantidade: number; saldoResultante: number }[];
    }[];
    assert.equal(resultadosConcorrentes.filter((resultado) => resultado.replay).length, 1,
      "uma requisição concorrente deve receber replay");
    const resultadoAprovacao = resultadosConcorrentes.find((resultado) => !resultado.replay);
    assert.ok(resultadoAprovacao, "exatamente uma requisição precisa efetivar a concessão");
    // A segunda alteração manual acima define a parcela final a aprovar.
    const xpEsperado = segundoCorpoAjuste.parcelas[0].quantidade;
    assert.equal(resultadoAprovacao.ok, true);
    assert.equal(resultadoAprovacao.totalXp, xpEsperado);
    assert.equal(resultadoAprovacao.parcelas[0].saldoResultante, xpEsperado);

    // A listagem Mestre deve recuperar a confirmação persistida, inclusive
    // o total concedido, para que o painel não dependa da resposta efêmera do POST.
    const historicoAposAprovacao = await requisicao("GET", base + "/propostas?limite=50");
    assert.equal(historicoAposAprovacao.status, 200, await historicoAposAprovacao.clone().text());
    const propostasHistorico = (await historicoAposAprovacao.json() as {
      propostas: Array<{ encontroId: string; proposta: { status: string; aprovacao?: { totalXp: number } } }>;
    }).propostas;
    const propostaHistoricoAprovada = propostasHistorico.find((item) => item.encontroId === ENCONTRO_ID);
    assert.equal(propostaHistoricoAprovada?.proposta.status, "aprovada");
    assert.equal(propostaHistoricoAprovada?.proposta.aprovacao?.totalXp, xpEsperado,
      "listagem precisa preservar no histórico o total que foi efetivamente concedido");

    const personagemAtualizado = db.select().from(schema.characters)
      .where((await import("drizzle-orm")).eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    const dadosAtualizados = personagemAtualizado?.data as Record<string, unknown>;
    const estadoXp = dadosAtualizados.__xp as { saldo: number; historico: { tipo: string; quantidade: number; loteRequestId?: string }[] };
    assert.equal(estadoXp.saldo, xpEsperado);
    assert.equal(estadoXp.historico.length, 1);
    assert.equal(estadoXp.historico[0].tipo, "concessao");
    assert.equal(estadoXp.historico[0].quantidade, xpEsperado);
    assert.equal(estadoXp.historico[0].loteRequestId, "xp-encontro-" + ENCONTRO_ID);
    const bossAtualizado = db.select().from(schema.characters)
      .where((await import("drizzle-orm")).eq(schema.characters.id, NPC_BOSS)).get();
    const marcadorDesafio = (bossAtualizado?.data as Record<string, unknown>).__xpRecompensaDefinitiva as {
      campanhaId: string; encontroId: string; propostaId: string; tier: string;
      aprovadoEm: string; loteRequestId: string;
    };
    assert.equal(marcadorDesafio.campanhaId, CAMPANHA_ID);
    assert.equal(marcadorDesafio.encontroId, ENCONTRO_ID);
    assert.equal(marcadorDesafio.propostaId, criada.proposta.id);
    assert.equal(marcadorDesafio.tier, "boss");
    assert.equal(new Date(marcadorDesafio.aprovadoEm).toISOString(), marcadorDesafio.aprovadoEm, "o selo deve usar timestamp ISO canônico");
    assert.equal(marcadorDesafio.loteRequestId, "xp-encontro-" + ENCONTRO_ID);

    const lotes = db.select().from(schema.xpLotes).all();
    assert.equal(lotes.length, 1);
    assert.equal(lotes[0].totalXp, xpEsperado);

    const replayAprovacao = await requisicao("POST", base + "/propostas/" + ENCONTRO_ID + "/aprovar", { requestId: requestAprovacao });
    assert.equal(replayAprovacao.status, 200);
    assert.equal((await replayAprovacao.json() as { replay: boolean }).replay, true);
    assert.equal(db.select().from(schema.xpLotes).all().length, 1);
    const aposReplay = db.select().from(schema.characters)
      .where((await import("drizzle-orm")).eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    assert.equal(((aposReplay?.data as Record<string, unknown>).__xp as { saldo: number }).saldo, 130);

    // Um novo encontro não pode premiar de novo o mesmo Boss já derrotado
    // e recompensado nesta campanha, ainda que tenha outro ID de encontro.
    db.insert(schema.combatEncounters).values({
      id: ENCONTRO_DUPLICADO_ID,
      campaignId: CAMPANHA_ID,
      nome: "Encontro duplicado do mesmo Boss",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [
        { atorId: MEM_JOGADOR, nome: "Jogador", tipo: "jogador", refId: MEM_JOGADOR },
        { atorId: "npc:" + NPC_BOSS, nome: "Boss Teste", tipo: "npc", refId: NPC_BOSS },
      ],
      data: {
        resolucoes: [],
        acoes: [],
        __xpPersonagens: identidadesXpEncontro,
        __xpRodadas: [snapshotXpDoEncontro()],
      },
      createdBy: MESTRE_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
    }).run();
    const tentativaFarm = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-farm-duplicado",
      encontroId: ENCONTRO_DUPLICADO_ID,
    });
    assert.equal(tentativaFarm.status, 409, await tentativaFarm.clone().text());
    assert.equal((await tentativaFarm.json() as { codigo: string }).codigo, "desafio_ja_recompensado");
    assert.equal(db.select().from(schema.xpLotes).all().length, 1,
      "um encontro novo do mesmo Boss não pode criar lote XP adicional");

    db.insert(schema.combatEncounters).values({
      id: ENCONTRO_REJEICAO_ID,
      campaignId: CAMPANHA_ID,
      nome: "Encontro rejeição",
      estado: "encerrado",
      rodada: 1,
      iniciativa: [],
      ordem: [],
      atual: 0,
      participantes: [
        { atorId: MEM_JOGADOR, nome: "Jogador", tipo: "jogador", refId: MEM_JOGADOR },
        { atorId: "npc:" + NPC_BOSS_REJEICAO_ID, nome: "Boss da rejeição", tipo: "npc", refId: NPC_BOSS_REJEICAO_ID },
      ],
      data: {
        resolucoes: [{
          ...resolucao,
          requestId: "atk-xp-http-rejeicao-0001",
          hash: "hash-atk-xp-http-rejeicao-0001",
          alvo: { atorId: "npc:" + NPC_BOSS_REJEICAO_ID, nome: "Boss da rejeição", characterId: NPC_BOSS_REJEICAO_ID },
        }],
        acoes: [{
          ...movimento,
          requestId: "movimento:" + ENCONTRO_REJEICAO_ID + ":" + MEM_JOGADOR + ":1",
          hash: "hash-movimento-xp-rejeicao-0001",
        }, {
          ...testeObjetivo,
          requestId: "teste:" + ENCONTRO_REJEICAO_ID + ":test-xp-objetivo",
          hash: "hash-teste-xp-objetivo-rejeicao-0001",
        }],
        __xpPersonagens: {
          [MEM_JOGADOR]: PERSONAGEM_JOGADOR,
          ["npc:" + NPC_BOSS_REJEICAO_ID]: NPC_BOSS_REJEICAO_ID,
        },
        __xpRodadas: [snapshotXpDoEncontro(NPC_BOSS_REJEICAO_ID)],
      },
      createdBy: MESTRE_ID,
      createdAt: new Date("2026-12-20T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:45:00.000Z"),
    }).run();
    const propostaRejeicao = await requisicao("POST", base + "/propostas", {
      ...payloadProposta,
      requestId: "proposta-xp-rejeicao-0001",
      encontroId: ENCONTRO_REJEICAO_ID,
      desafioCharacterId: NPC_BOSS_REJEICAO_ID,
    });
    assert.equal(propostaRejeicao.status, 201, await propostaRejeicao.clone().text());
    const corpoRejeicao = { requestId: "rejeicao-xp-http-0001", motivo: "Motivo original." };
    const rejeitada = await requisicao("POST", base + "/propostas/" + ENCONTRO_REJEICAO_ID + "/rejeitar", corpoRejeicao);
    assert.equal(rejeitada.status, 200, await rejeitada.clone().text());
    const replayRejeicao = await requisicao("POST", base + "/propostas/" + ENCONTRO_REJEICAO_ID + "/rejeitar", corpoRejeicao);
    assert.equal(replayRejeicao.status, 200);
    assert.equal((await replayRejeicao.json() as { replay: boolean }).replay, true);
    const rejeicaoDivergente = await requisicao("POST", base + "/propostas/" + ENCONTRO_REJEICAO_ID + "/rejeitar", {
      ...corpoRejeicao,
      motivo: "Tentativa divergente.",
    });
    assert.equal(rejeicaoDivergente.status, 409);
    assert.equal((await rejeicaoDivergente.json() as { codigo: string }).codigo, "request_id_payload_divergente");

    const auditorias = db.select().from(schema.auditLogs).all();
    assert.ok(auditorias.some((a) => a.action === "campanha.xp_recompensas.configurada"));
    assert.ok(auditorias.some((a) => a.action === "campanha.xp_recompensa.proposta_criada"));
    assert.ok(auditorias.some((a) => a.action === "campanha.xp_recompensa.ajustada"));
    assert.ok(auditorias.some((a) => a.action === "campanha.xp_recompensa.aprovada"));
  });

  it("preserva duas fichas da mesma membership e seleciona só a primeira no empate", async () => {
    const base = "/api/campaigns/" + CAMPANHA_ID + "/xp-recompensas";
    const evidenciaResp = await requisicao(
      "GET",
      base + "/encontros/" + ENCONTRO_MULTIFICHAS_ID + "/evidencias",
    );
    assert.equal(evidenciaResp.status, 200, await evidenciaResp.clone().text());
    const evidencia = await evidenciaResp.json() as {
      avaliacaoXp: { snapshotsCompletos: boolean };
      evidencia: { completa: boolean };
      fatoresAutomaticosDisponiveis: boolean;
      fatoresAutomaticosRodada: { rodada: number; dificuldade: number; risco: number }[];
      participantes: Array<{
        membershipId: string;
        characterId: string;
        primeiraParticipacaoEm: string | null;
        indicadoresAutomaticos: { quantidade: number; impactoTatico: number; objetivos: number; momentoCritico: number; controle: number; suporte: number; resultadoColetivo: number };
      }>;
    };
    assert.equal(evidencia.avaliacaoXp.snapshotsCompletos, true);
    assert.equal(evidencia.evidencia.completa, true);
    assert.equal(evidencia.fatoresAutomaticosDisponiveis, true);
    assert.equal(evidencia.fatoresAutomaticosRodada.length, 1);
    assert.deepEqual(
      evidencia.participantes.map((p) => [p.membershipId, p.characterId])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
      [
        [MEM_JOGADOR, PERSONAGEM_JOGADOR],
        [MEM_JOGADOR, PERSONAGEM_JOGADOR_B],
      ],
    );
    assert.deepEqual(
      evidencia.participantes.map((p) => p.indicadoresAutomaticos),
      [
        { quantidade: 1, impactoTatico: 15, objetivos: 0, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 },
        { quantidade: 1, impactoTatico: 15, objetivos: 0, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 },
      ],
    );

    const propostaResp = await requisicao("POST", base + "/propostas", {
      requestId: "proposta-xp-duas-fichas-0001",
      encontroId: ENCONTRO_MULTIFICHAS_ID,
      desafioCharacterId: NPC_BOSS_MULTIFICHAS_ID,
      contribuicoes: [
        {
          characterId: PERSONAGEM_JOGADOR,
          justificativa: "Contribuição da ficha A registrada em seu próprio ator.",
        },
        {
          characterId: PERSONAGEM_JOGADOR_B,
          justificativa: "Contribuição da ficha B registrada em seu próprio ator.",
        },
      ],
    });
    assert.equal(propostaResp.status, 201, await propostaResp.clone().text());
    const proposta = await propostaResp.json() as {
      proposta: {
        avaliacao: { fatoresRodada: { rodada: number; dificuldade: number; risco: number }[] };
        calculo: {
          mediaDificuldade: number; mediaRisco: number; totalXp: number;
          parcelas: Array<{ membershipId: string; characterId: string; quantidade: number }>;
          personagensDescartadosPorMembership: Array<{
            membershipId: string; characterId: string; selecionadoCharacterId: string; motivo: string;
          }>;
        };
      };
    };
    const fatoresMultificha = proposta.proposta.avaliacao.fatoresRodada;
    assert.equal(fatoresMultificha.length, 1);
    assert.equal(proposta.proposta.calculo.mediaDificuldade, fatoresMultificha[0].dificuldade);
    assert.equal(proposta.proposta.calculo.mediaRisco, fatoresMultificha[0].risco);
    assert.equal(proposta.proposta.calculo.totalXp, Math.round(100 * fatoresMultificha[0].dificuldade * fatoresMultificha[0].risco));
    assert.deepEqual(proposta.proposta.calculo.parcelas.map((p) => [
      p.membershipId, p.characterId, p.quantidade,
    ]), [[MEM_JOGADOR, PERSONAGEM_JOGADOR, proposta.proposta.calculo.totalXp]]);
    assert.deepEqual(proposta.proposta.calculo.personagensDescartadosPorMembership, [{
      membershipId: MEM_JOGADOR,
      characterId: PERSONAGEM_JOGADOR_B,
      selecionadoCharacterId: PERSONAGEM_JOGADOR,
      motivo: "desempate_primeira_participacao",
    }]);
  });

  it("restaura pacote legado sem a tabela normalizada e mantém o JSON histórico", async () => {
    const { inserirEstado } = await import("../src/lib/restaurar.js");
    const id = "enc-xp-pacote-legado-sem-tabela";
    const resolucaoLegada = {
      requestId: "atk-legado-0001",
      hash: "hash-atk-legado-0001",
      em: "2026-12-20T10:30:00.000Z",
      rodada: 1,
      atacante: { atorId: MEM_JOGADOR, nome: "Jogador", characterId: PERSONAGEM_JOGADOR },
      alvo: { atorId: "npc:" + NPC_BOSS, nome: "Boss Teste", characterId: NPC_BOSS },
      danoHp: { antes: 30, depois: 0, morte: true },
    };
    // Formato anterior à migration 0110: não declara combatEncounterResolutions.
    const pacoteAntigo = {
      campanha: {},
      combatEncounters: [{
        id,
        campaignId: CAMPANHA_ID,
        nome: "Encontro legado restaurado",
        estado: "encerrado",
        rodada: 1,
        iniciativa: [],
        ordem: [],
        atual: 0,
        participantes: [],
        data: { resolucoes: [resolucaoLegada], acoes: [] },
        createdBy: MESTRE_ID,
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        updatedAt: new Date("2026-12-20T10:45:00.000Z"),
      }],
    } as unknown as Parameters<typeof inserirEstado>[1];

    db.transaction((tx) => inserirEstado(tx, pacoteAntigo, { origem: "interna" }));

    const restaurado = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, id)).get();
    assert.ok(restaurado, "encontro legado deve ser restaurado");
    assert.deepEqual((restaurado.data as Record<string, unknown>).resolucoes, [resolucaoLegada]);
    assert.equal(db.select().from(schema.combatEncounterResolutions)
      .where(eq(schema.combatEncounterResolutions.encounterId, id)).all().length, 0);
  });

  it("restaura linhas normalizadas após inserir o encontro pai", async () => {
    const { inserirEstado } = await import("../src/lib/restaurar.js");
    const id = "enc-xp-pacote-normalizado";
    const agora = new Date("2026-12-20T12:00:00.000Z");
    const payload = {
      requestId: "atk-normalizado-restore-0001",
      hash: "hash-atk-normalizado-restore-0001",
      em: agora.toISOString(),
      rodada: 1,
      atacante: { atorId: "npc:atacante", nome: "Atacante", characterId: "char-atacante" },
      alvo: { atorId: "npc:alvo", nome: "Alvo", characterId: "char-alvo" },
      danoHp: { antes: 20, depois: 10, morte: false },
    };
    const pacoteNovo = {
      campanha: {},
      combatEncounters: [{
        id,
        campaignId: CAMPANHA_ID,
        nome: "Encontro normalizado restaurado",
        estado: "encerrado",
        rodada: 1,
        iniciativa: [],
        ordem: [],
        atual: 0,
        participantes: [],
        data: { resolucoes: [], acoes: [] },
        createdBy: MESTRE_ID,
        createdAt: agora,
        updatedAt: agora,
      }],
      combatEncounterResolutions: [{
        encounterId: id,
        sequence: 0,
        requestId: payload.requestId,
        payloadHash: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
        payload,
        createdAt: agora,
      }],
      combatEncounterActions: [{
        encounterId: id,
        sequence: 0,
        requestId: "teste-acao-normalizada-restore-0001",
        payloadHash: "hash-payload-acao-normalizada",
        payload: {
          requestId: "teste-acao-normalizada-restore-0001",
          hash: "hash-solicitacao-original",
          tipo: "teste",
          estado: "decidida",
          testId: "teste-d10-normalizado",
          categoria: "suporte",
          atorId: "membership-jogador",
          characterId: "char-jogador",
          rodada: 1,
          em: agora.toISOString(),
          outcomeMestre: "acerto",
        },
        createdAt: agora,
      }],
    } as unknown as Parameters<typeof inserirEstado>[1];

    db.transaction((tx) => inserirEstado(tx, pacoteNovo, { origem: "interna" }));

    const restaurado = db.select().from(schema.combatEncounterResolutions)
      .where(eq(schema.combatEncounterResolutions.encounterId, id)).get();
    assert.ok(restaurado, "resolução filha deve ser restaurada");
    assert.equal(restaurado.sequence, 0);
    assert.equal(restaurado.requestId, payload.requestId);
    assert.equal(restaurado.payloadHash, createHash("sha256").update(JSON.stringify(payload)).digest("hex"));
    assert.deepEqual(restaurado.payload, payload);
    assert.equal(restaurado.createdAt.getTime(), agora.getTime());

    const acaoRestaurada = db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.encounterId, id)).get();
    assert.ok(acaoRestaurada, "decisão D10 filha deve ser restaurada");
    assert.equal(acaoRestaurada.sequence, 0);
    assert.equal(acaoRestaurada.requestId, "teste-acao-normalizada-restore-0001");
    assert.equal(acaoRestaurada.payloadHash, "hash-payload-acao-normalizada");
    assert.equal(acaoRestaurada.createdAt.getTime(), agora.getTime());
    assert.equal((acaoRestaurada.payload as Record<string, unknown>).outcomeMestre, "acerto");

    const { exportarCampanha } = await import("../src/lib/estado.js");
    const exportado = await exportarCampanha(CAMPANHA_ID);
    assert.ok(exportado.combatEncounterActions?.some((linha) =>
      linha.encounterId === id && linha.requestId === "teste-acao-normalizada-restore-0001"),
    "exportação precisa preservar decisões D10 append-only");
  });

  it("integra vínculo consentido à proposta XP, congela o grupo e aplica revogação só às propostas novas", async () => {
    const baseXp = "/api/campaigns/" + CAMPANHA_ID + "/xp-recompensas";
    const configResp = await requisicao("PUT", baseXp + "/config", configuracao);
    assert.equal(configResp.status, 200, await configResp.clone().text());

    const linkId = "link-xp-antifarm-consentido";
    const agora = new Date("2026-12-20T09:00:00.000Z");
    db.insert(schema.accountIdentityLinks).values({
      id: linkId,
      userAId: JOGADOR_ID,
      userBId: USUARIO_PONTE_ID,
      invitedByUserId: JOGADOR_ID,
      recipientUserId: USUARIO_PONTE_ID,
      tokenHash: "sha256-test-token-antifarm-a-ponte",
      status: "ativo",
      expiresAt: new Date("2026-12-21T09:00:00.000Z"),
      acceptedAt: agora,
      revokedAt: null,
      createdAt: agora,
      updatedAt: agora,
    }).run();
    db.insert(schema.accountIdentityLinks).values({
      id: "link-xp-antifarm-ponte-b",
      userAId: JOGADOR_B_ID,
      userBId: USUARIO_PONTE_ID,
      invitedByUserId: USUARIO_PONTE_ID,
      recipientUserId: JOGADOR_B_ID,
      tokenHash: "sha256-test-token-antifarm-ponte-b",
      status: "ativo",
      expiresAt: new Date("2026-12-21T09:00:00.000Z"),
      acceptedAt: agora,
      revokedAt: null,
      createdAt: agora,
      updatedAt: agora,
    }).run();

    const criarEncontro = (encontroId: string, bossId: string, sufixo: string) => {
      const emAtaque = "2026-12-20T10:30:00.000Z";
      const ataque = {
        ...resolucao,
        requestId: "atk-antifarm-" + sufixo,
        hash: "hash-atk-antifarm-" + sufixo,
        atacante: {
          atorId: ATOR_ANTI_FARM_A,
          nome: "Personagem da conta A",
          characterId: PERSONAGEM_JOGADOR,
        },
        alvo: {
          atorId: "npc:" + bossId,
          nome: "Boss Anti-farm",
          characterId: bossId,
        },
        em: emAtaque,
        danoHp: { antes: 30, depois: 0, morte: true, morteEm: emAtaque },
      };
      const movimentoA = {
        ...movimento,
        requestId: "movimento:" + encontroId + ":" + ATOR_ANTI_FARM_A + ":1",
        hash: "hash-movimento-antifarm-a-" + sufixo,
        atorId: ATOR_ANTI_FARM_A,
        characterId: PERSONAGEM_JOGADOR,
      };
      const movimentoB = {
        ...movimento,
        requestId: "movimento:" + encontroId + ":" + ATOR_ANTI_FARM_B + ":1",
        hash: "hash-movimento-antifarm-b-" + sufixo,
        atorId: ATOR_ANTI_FARM_B,
        characterId: PERSONAGEM_JOGADOR_C,
      };
      db.insert(schema.combatEncounters).values({
        id: encontroId,
        campaignId: CAMPANHA_ID,
        nome: "Encontro anti-farm " + sufixo,
        estado: "encerrado",
        rodada: 1,
        iniciativa: [],
        ordem: [ATOR_ANTI_FARM_A, ATOR_ANTI_FARM_B, "npc:" + bossId],
        atual: 0,
        participantes: [
          { atorId: ATOR_ANTI_FARM_A, nome: "Conta A", tipo: "jogador", refId: MEM_JOGADOR, characterId: PERSONAGEM_JOGADOR },
          { atorId: ATOR_ANTI_FARM_B, nome: "Conta B", tipo: "jogador", refId: MEM_JOGADOR_B, characterId: PERSONAGEM_JOGADOR_C },
          { atorId: "npc:" + bossId, nome: "Boss Anti-farm", tipo: "npc", refId: bossId },
        ],
        data: {
          resolucoes: [],
          acoes: [movimentoA, movimentoB],
          __xpPersonagens: {
            [ATOR_ANTI_FARM_A]: PERSONAGEM_JOGADOR,
            [ATOR_ANTI_FARM_B]: PERSONAGEM_JOGADOR_C,
            ["npc:" + bossId]: bossId,
          },
          __xpRodadas: [snapshotXpDoEncontroAntiFarm(bossId)],
        },
        createdBy: MESTRE_ID,
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        updatedAt: new Date("2026-12-20T10:45:00.000Z"),
      }).run();
      db.insert(schema.combatEncounterResolutions).values({
        encounterId: encontroId,
        sequence: 0,
        requestId: ataque.requestId,
        payloadHash: createHash("sha256").update(JSON.stringify(ataque)).digest("hex"),
        payload: ataque,
        createdAt: new Date(emAtaque),
      }).run();
    };

    criarEncontro(ENCONTRO_ANTI_FARM_ATIVO, NPC_BOSS_ANTI_FARM_ATIVO, "ativo");
    const propostaAtivaResp = await requisicao("POST", baseXp + "/propostas", {
      requestId: "proposta-xp-antifarm-ativa",
      encontroId: ENCONTRO_ANTI_FARM_ATIVO,
      desafioCharacterId: NPC_BOSS_ANTI_FARM_ATIVO,
      contribuicoes: [
        { characterId: PERSONAGEM_JOGADOR, justificativa: "Ataque e participação registrados pela conta A." },
        { characterId: PERSONAGEM_JOGADOR_C, justificativa: "Movimento legítimo registrado pela conta B." },
      ],
    });
    assert.equal(propostaAtivaResp.status, 201, await propostaAtivaResp.clone().text());
    const propostaAtiva = await propostaAtivaResp.json() as {
      proposta: {
        avaliacao: { identidadesAntiFarmPorFicha?: Record<string, string> };
        calculo: {
          parcelas: Array<{ membershipId: string; characterId: string; quantidade: number }>;
          personagensDescartadosPorMembership: Array<{ characterId: string; selecionadoCharacterId: string }>;
        };
      };
    };
    assert.equal(Object.keys(propostaAtiva.proposta.avaliacao.identidadesAntiFarmPorFicha ?? {}).length, 2,
      "a proposta deve congelar as duas identidades de conta");
    assert.equal(propostaAtiva.proposta.calculo.parcelas.length, 1,
      "duas contas ligadas transitivamente por uma membership externa não podem gerar duas parcelas");
    assert.equal(propostaAtiva.proposta.calculo.parcelas[0]?.characterId, PERSONAGEM_JOGADOR,
      "a ficha com maior contribuição observável deve vencer o grupo anti-farm");
    assert.equal(propostaAtiva.proposta.calculo.personagensDescartadosPorMembership.length, 1);
    assert.equal(propostaAtiva.proposta.calculo.personagensDescartadosPorMembership[0]?.characterId, PERSONAGEM_JOGADOR_C);

    // A conta A revoga a primeira aresta. A conta intermediária continua ligada
    // a B, mas não participa deste encontro nem tem membership nesta campanha.
    const revogacao = await requisicao("DELETE", "/api/account-links/" + linkId, undefined, TOKEN_JOGADOR);
    assert.equal(revogacao.status, 200, await revogacao.clone().text());
    assert.equal((await revogacao.json() as { status: string }).status, "revogado");

    const aprovacaoAntiga = await requisicao(
      "POST",
      baseXp + "/propostas/" + ENCONTRO_ANTI_FARM_ATIVO + "/aprovar",
      { requestId: "aprovacao-xp-antifarm-proposta-congelada" },
    );
    assert.equal(aprovacaoAntiga.status, 200, await aprovacaoAntiga.clone().text());
    const xpContaA = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get();
    const xpContaB = db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR_C)).get();
    assert.ok(Number(((xpContaA?.data as Record<string, unknown>).__xp as { saldo?: number } | undefined)?.saldo ?? 0) > 0);
    assert.equal((xpContaB?.data as Record<string, unknown>).__xp, undefined,
      "a revogação posterior não pode reescrever a proposta já congelada");

    // Uma proposta criada depois da revogação deve voltar a considerar as duas
    // contas separadamente, sem reabrir nem alterar a proposta anterior.
    criarEncontro(ENCONTRO_ANTI_FARM_REVOGADO, NPC_BOSS_ANTI_FARM_REVOGADO, "revogado");
    const propostaDepoisRevogacaoResp = await requisicao("POST", baseXp + "/propostas", {
      requestId: "proposta-xp-antifarm-depois-revogacao",
      encontroId: ENCONTRO_ANTI_FARM_REVOGADO,
      desafioCharacterId: NPC_BOSS_ANTI_FARM_REVOGADO,
      contribuicoes: [
        { characterId: PERSONAGEM_JOGADOR, justificativa: "Participação independente da conta A." },
        { characterId: PERSONAGEM_JOGADOR_C, justificativa: "Participação independente da conta B após revogação." },
      ],
    });
    assert.equal(propostaDepoisRevogacaoResp.status, 201, await propostaDepoisRevogacaoResp.clone().text());
    const propostaDepoisRevogacao = await propostaDepoisRevogacaoResp.json() as {
      proposta: { calculo: { parcelas: Array<{ characterId: string; quantidade: number }> } };
    };
    assert.equal(propostaDepoisRevogacao.proposta.calculo.parcelas.length, 2,
      "novas propostas usam a topologia depois da revogação");
    assert.deepEqual(
      propostaDepoisRevogacao.proposta.calculo.parcelas.map((p) => p.characterId).sort(),
      [PERSONAGEM_JOGADOR, PERSONAGEM_JOGADOR_C].sort(),
    );

    // O vínculo é criado DEPOIS da proposta: as duas identidades congeladas
    // permanecem separadas para esta aprovação histórica.
    const saldoAntesDoVinculoPosterior = (characterId: string) => {
      const ficha = db.select().from(schema.characters)
        .where(eq(schema.characters.id, characterId)).get();
      const xp = ((ficha?.data as Record<string, unknown> | null)?.__xp ?? {}) as { saldo?: number };
      return Number(xp.saldo ?? 0);
    };
    const saldoAntesA = saldoAntesDoVinculoPosterior(PERSONAGEM_JOGADOR);
    const saldoAntesB = saldoAntesDoVinculoPosterior(PERSONAGEM_JOGADOR_C);
    const linkPosteriorId = "link-xp-antifarm-criado-depois-da-proposta";
    db.insert(schema.accountIdentityLinks).values({
      id: linkPosteriorId,
      userAId: JOGADOR_ID,
      userBId: JOGADOR_B_ID,
      invitedByUserId: JOGADOR_ID,
      recipientUserId: JOGADOR_B_ID,
      tokenHash: "sha256-test-token-link-posterior",
      status: "ativo",
      expiresAt: new Date("2026-12-21T09:00:00.000Z"),
      acceptedAt: new Date("2026-12-20T11:00:00.000Z"),
      revokedAt: null,
      createdAt: new Date("2026-12-20T11:00:00.000Z"),
      updatedAt: new Date("2026-12-20T11:00:00.000Z"),
    }).run();
    const aprovacaoAntesDoVinculo = await requisicao(
      "POST",
      baseXp + "/propostas/" + ENCONTRO_ANTI_FARM_REVOGADO + "/aprovar",
      { requestId: "aprovacao-xp-antifarm-link-posterior" },
    );
    assert.equal(aprovacaoAntesDoVinculo.status, 200, await aprovacaoAntesDoVinculo.clone().text());
    assert.ok(saldoAntesDoVinculoPosterior(PERSONAGEM_JOGADOR) > saldoAntesA);
    assert.ok(saldoAntesDoVinculoPosterior(PERSONAGEM_JOGADOR_C) > saldoAntesB,
      "o vínculo posterior não pode fundir duas identidades já congeladas na proposta");

    // Proposta sem retrato congelado deve falhar fechada: nada de recalcular
    // a topologia com os vínculos que existem hoje.
    const ENCONTRO_SEM_RETRATO = "enc-xp-antifarm-sem-retrato";
    const NPC_SEM_RETRATO = "npc-xp-boss-antifarm-sem-retrato";
    db.insert(schema.characters).values({
      id: NPC_SEM_RETRATO,
      campaignId: CAMPANHA_ID,
      membershipId: MEM_MESTRE,
      name: "Boss anti-farm sem retrato congelado",
      status: "aprovada",
      isNpc: true,
      data: {
        __npcTier: "boss",
        __morte: [{
          em: "2026-12-20T10:30:00.000Z",
          causa: "Derrotado no encontro sem retrato",
          revertidaEm: null,
        }],
      },
      createdAt: new Date("2026-12-20T10:00:00.000Z"),
      updatedAt: new Date("2026-12-20T10:30:00.000Z"),
    }).run();
    criarEncontro(ENCONTRO_SEM_RETRATO, NPC_SEM_RETRATO, "sem-retrato");
    const propostaSemRetratoResp = await requisicao("POST", baseXp + "/propostas", {
      requestId: "proposta-xp-antifarm-sem-retrato",
      encontroId: ENCONTRO_SEM_RETRATO,
      desafioCharacterId: NPC_SEM_RETRATO,
      contribuicoes: [
        { characterId: PERSONAGEM_JOGADOR, justificativa: "Ação da conta A." },
        { characterId: PERSONAGEM_JOGADOR_C, justificativa: "Ação da conta B." },
      ],
    });
    assert.equal(propostaSemRetratoResp.status, 201, await propostaSemRetratoResp.clone().text());
    const encontroSemRetrato = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, ENCONTRO_SEM_RETRATO)).get();
    assert.ok(encontroSemRetrato);
    const dataSemRetrato = { ...(encontroSemRetrato.data as Record<string, unknown>) };
    const xpRecompensa = { ...(dataSemRetrato.xpRecompensa as Record<string, unknown>) };
    const avaliacao = { ...(xpRecompensa.avaliacao as Record<string, unknown>) };
    delete avaliacao.identidadesAntiFarmPorFicha;
    delete avaliacao.hashIdentidadesAntiFarm;
    delete avaliacao.titularesMembershipPorFicha;
    delete avaliacao.hashTitularesMembership;
    xpRecompensa.avaliacao = avaliacao;
    dataSemRetrato.xpRecompensa = xpRecompensa;
    db.update(schema.combatEncounters).set({ data: dataSemRetrato })
      .where(eq(schema.combatEncounters.id, ENCONTRO_SEM_RETRATO)).run();
    const xpAntesA = structuredClone((db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get()?.data as Record<string, unknown>).__xp);
    const xpAntesB = structuredClone((db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR_C)).get()?.data as Record<string, unknown>).__xp);
    const aprovacaoSemRetrato = await requisicao(
      "POST",
      baseXp + "/propostas/" + ENCONTRO_SEM_RETRATO + "/aprovar",
      { requestId: "aprovacao-xp-antifarm-sem-retrato" },
    );
    assert.equal(aprovacaoSemRetrato.status, 409, await aprovacaoSemRetrato.clone().text());
    const corpoSemRetrato = await aprovacaoSemRetrato.json() as { codigo?: string };
    assert.equal(corpoSemRetrato.codigo, "identidade_antifarm_ausente");
    assert.deepEqual((db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR)).get()?.data as Record<string, unknown>).__xp, xpAntesA);
    assert.deepEqual((db.select().from(schema.characters)
      .where(eq(schema.characters.id, PERSONAGEM_JOGADOR_C)).get()?.data as Record<string, unknown>).__xp, xpAntesB);
  });

});
