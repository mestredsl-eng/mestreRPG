import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { createServer, type Server } from "node:http";
import { eq } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";
import { carregarRegrasSincrono, impressaoDigitalRegras } from "../src/lib/regras.js";

const MESTRE_ID = "usr-combate-multi-mestre";
const JOGADOR_ID = "usr-combate-multi-jogador";
const CAMPANHA_ID = "cmp-combate-multi";
const MEM_MESTRE = "mem-combate-multi-mestre";
const MEM_JOGADOR = "mem-combate-multi-jogador";
const CHAR_A = "char-combate-multi-a";
const CHAR_B = "char-combate-multi-b";
const CHAR_OUTRO = "char-combate-multi-outro";
const TOKEN_MESTRE = "token-combate-multi-mestre";
const TOKEN_JOGADOR = "token-combate-multi-jogador";

let db!: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema!: typeof import("../src/db/schema.js");
let servidor: Server | undefined;
let baseUrl = "";

async function requisicao(method: string, path: string, body?: unknown, token = TOKEN_MESTRE) {
  const headers: Record<string, string> = { authorization: "Bearer " + token };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return fetch(baseUrl + path, init);
}

before(async () => {
  const temporario = await criarBancoTemporario();
  db = temporario.db;
  schema = await import("../src/db/schema.js");
  const { hashToken } = await import("../src/lib/password.js");
  const tokenHash = await hashToken(TOKEN_MESTRE);
  const tokenHashJogador = await hashToken(TOKEN_JOGADOR);
  const agora = new Date();

  db.insert(schema.users).values([
    {
      id: MESTRE_ID, username: "mestre-combate-multi", email: "mestre-combate-multi@example.test",
      displayName: "Mestre", passwordHash: "hash", createdAt: agora, updatedAt: agora,
    },
    {
      id: JOGADOR_ID, username: "jogador-combate-multi", email: "jogador-combate-multi@example.test",
      displayName: "Jogador com duas fichas", passwordHash: "hash", createdAt: agora, updatedAt: agora,
    },
  ]).run();

  db.insert(schema.campaigns).values({
    id: CAMPANHA_ID, name: "Combate com várias fichas", ownerId: MESTRE_ID,
    createdAt: agora, updatedAt: agora,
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
  ]).run();

  db.insert(schema.authSessions).values([
    {
      id: "sess-combate-multi-mestre", userId: MESTRE_ID, tokenHash,
      expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora,
    },
    {
      id: "sess-combate-multi-jogador", userId: JOGADOR_ID, tokenHash: tokenHashJogador,
      expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora,
    },
  ]).run();

  db.insert(schema.characters).values([
    {
      id: CHAR_A, campaignId: CAMPANHA_ID, membershipId: MEM_JOGADOR,
      name: "Ficha A", status: "aprovada", isNpc: false, data: {},
      createdAt: agora, updatedAt: agora,
    },
    {
      id: CHAR_B, campaignId: CAMPANHA_ID, membershipId: MEM_JOGADOR,
      name: "Ficha B", status: "aprovada", isNpc: false, data: {},
      createdAt: agora, updatedAt: new Date(agora.getTime() + 1),
    },
    {
      id: CHAR_OUTRO, campaignId: CAMPANHA_ID, membershipId: MEM_MESTRE,
      name: "Ficha de outra membership", status: "aprovada", isNpc: false, data: {},
      createdAt: agora, updatedAt: agora,
    },
  ]).run();

  const express = (await import("express")).default;
  const { combateRouter } = await import("../src/routes/combate.js");
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/campaigns/:campaignId/encontros", combateRouter);
  servidor = createServer(app);
  await new Promise<void>((resolve) => servidor!.listen(0, "127.0.0.1", resolve));
  baseUrl = "http://127.0.0.1:" + (servidor.address() as AddressInfo).port;
});

after(async () => {
  if (servidor?.listening) {
    await new Promise<void>((resolve, reject) => {
      servidor!.close((err) => err ? reject(err) : resolve());
    });
  }
  await fecharBanco();
});

describe("combate — várias fichas de uma membership", () => {
  const base = "/api/campaigns/" + CAMPANHA_ID + "/encontros";

  it("cria atores separados e congela duas fichas aprovadas do mesmo jogador", async () => {
    const resposta = await requisicao("POST", base, {
      requestId: "combate-multi-fichas-0001",
      nome: "Duas fichas do mesmo jogador",
      participantes: [
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A },
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_B },
      ],
    });
    assert.equal(resposta.status, 201, await resposta.clone().text());
    const corpo = await resposta.json() as {
      encontro: {
        id: string;
        rodada: number;
        ordem: string[];
        participantes: { atorId: string; nome: string; tipo: string; refId: string; characterId?: string }[];
        data: {
          __xpPersonagens: Record<string, string>;
          __xpRodadas: { rodada: number; completa: boolean; motivosIncompletude: string[] }[];
        };
      };
    };
    const { encontro } = corpo;
    assert.equal(encontro.participantes.length, 2);
    assert.equal(new Set(encontro.participantes.map((p) => p.atorId)).size, 2);
    assert.equal(new Set(encontro.ordem).size, 2);
    assert.deepEqual(
      encontro.participantes.map((p) => [p.refId, p.characterId, encontro.data.__xpPersonagens[p.atorId]]),
      [
        [MEM_JOGADOR, CHAR_A, CHAR_A],
        [MEM_JOGADOR, CHAR_B, CHAR_B],
      ],
    );
    assert.deepEqual(
      encontro.participantes.map((p) => p.nome).sort(),
      ["Ficha A", "Ficha B"],
    );
    assert.equal(encontro.data.__xpRodadas[0].rodada, 1);

    // Simula a proveniência que o restaurador grava para um backup externo.
    // Nenhuma mutação genérica do combate pode apagar esse marcador.
    const criadoNoBanco = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontro.id)).get();
    assert.ok(criadoNoBanco);
    const dataOriginal = criadoNoBanco.data as Record<string, unknown>;
    db.update(schema.combatEncounters).set({
      data: { ...dataOriginal, __xpEvidenciaImportadaNaoVerificada: true },
    }).where(eq(schema.combatEncounters.id, encontro.id)).run();

    const tentativaRemoverMarcador = await requisicao(
      "POST",
      base + "/" + encontro.id + "/turno",
      { acao: "avancar", data: { __xpEvidenciaImportadaNaoVerificada: false } },
    );
    assert.equal(tentativaRemoverMarcador.status, 400,
      "o schema strict do turno deve rejeitar payload genérico de data");
    const aposPayloadHostil = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontro.id)).get();
    assert.equal(
      (aposPayloadHostil?.data as Record<string, unknown>).__xpEvidenciaImportadaNaoVerificada,
      true,
    );

    const primeiroAvanco = await requisicao("POST", base + "/" + encontro.id + "/turno", { acao: "avancar" });
    assert.equal(primeiroAvanco.status, 200, await primeiroAvanco.clone().text());
    const corpoPrimeiroAvanco = await primeiroAvanco.json() as {
      encontro: { rodada: number; data: Record<string, unknown> };
    };
    assert.equal(corpoPrimeiroAvanco.encontro.rodada, 1);
    assert.equal(corpoPrimeiroAvanco.encontro.data.__xpEvidenciaImportadaNaoVerificada, true,
      "a mutação autorizada do Mestre precisa preservar a proveniência");
    const segundoAvanco = await requisicao("POST", base + "/" + encontro.id + "/turno", { acao: "avancar" });
    assert.equal(segundoAvanco.status, 200, await segundoAvanco.clone().text());
    const rodadaSeguinte = await segundoAvanco.json() as {
      encontro: { rodada: number; data: Record<string, unknown> & {
        __xpRodadas: { rodada: number; completa: boolean; motivosIncompletude: string[] }[];
      } };
    };
    assert.equal(rodadaSeguinte.encontro.data.__xpEvidenciaImportadaNaoVerificada, true);
    assert.equal(rodadaSeguinte.encontro.rodada, 2);
    assert.deepEqual(rodadaSeguinte.encontro.data.__xpRodadas.map((snapshot) => snapshot.rodada), [1, 2]);
    assert.ok(!rodadaSeguinte.encontro.data.__xpRodadas[1].completa,
      "a captura identifica a ausência do template de ficha no fixture, sem fingir snapshot completo");

    const leituraJogador = await requisicao("GET", base + "/" + encontro.id, undefined, TOKEN_JOGADOR);
    assert.equal(leituraJogador.status, 200, await leituraJogador.clone().text());
    const encontroPublico = (await leituraJogador.json() as {
      encontro: {
        data?: unknown;
        participantes: { atorId: string; characterId?: string }[];
      };
    }).encontro;
    assert.equal(encontroPublico.data, undefined, "dados internos de XP não podem ser enviados ao jogador");
    assert.ok(encontroPublico.participantes.every((p) => p.characterId === undefined),
      "IDs reais das fichas não podem ser revelados no elenco público");
    assert.ok(encontroPublico.participantes.every((p) => !p.atorId.includes(CHAR_A) && !p.atorId.includes(CHAR_B)),
      "atores públicos são opacos e não incluem IDs de ficha");

  });

  it("descarta proposta XP e evidências forjadas enviadas pelo cliente na criação", async () => {
    const requestId = "combate-proposta-forjada-0001";
    const resposta = await requisicao("POST", base, {
      requestId,
      nome: "Encontro com metadados reservados forjados",
      participantes: [
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A },
      ],
      data: {
        xpRecompensa: {
          id: "proposta-forjada",
          status: "aprovada",
          calculo: { totalXp: 999999 },
        },
        __xpEvidenciaImportadaNaoVerificada: true,
        resolucoes: [{ requestId: "ataque-forjado", danoHp: { antes: 0, depois: 0 } }],
        acoes: [{
          requestId: "movimento:forjado:1", hash: "hash-acao-forjada",
          atorId: MEM_JOGADOR, characterId: CHAR_A, tipo: "movimento",
          rodada: 1, em: new Date().toISOString(),
        }],
        __xpPersonagens: { [MEM_JOGADOR]: CHAR_OUTRO },
        __xpRodadas: [{ rodada: 99, completa: true, hash: "snapshot-forjado" }],
        __xpMotivosIdentidade: ["identidade forjada"],
      },
    }, TOKEN_JOGADOR);
    assert.equal(resposta.status, 201, await resposta.clone().text());
    const corpo = await resposta.json() as { encontro: { id: string } };
    const row = db.select().from(schema.combatEncounters).all()
      .find((encontro) => encontro.id === corpo.encontro.id);
    assert.ok(row);
    const dados = row.data as Record<string, unknown>;
    assert.equal(dados.xpRecompensa, undefined);
    assert.equal(dados.__xpEvidenciaImportadaNaoVerificada, undefined,
      "o cliente não pode marcar nem desmarcar a proveniência da evidência");
    assert.ok(
      dados.resolucoes === undefined
        || (Array.isArray(dados.resolucoes) && dados.resolucoes.length === 0),
      "resoluções forjadas pelo cliente devem ser descartadas; somente ausência ou lista vazia são válidas",
    );
    assert.equal(dados.acoes, undefined, "ações só podem ser registradas pelas rotas de combate/TEST-1");
    const participantesSalvos = row.participantes as { atorId: string; refId: string }[];
    const atorDaFicha = participantesSalvos.find((p) => p.refId === MEM_JOGADOR)?.atorId;
    assert.ok(atorDaFicha, "o servidor deve persistir o ator opaco do personagem");
    assert.equal((dados.__xpPersonagens as Record<string, string>)[atorDaFicha], CHAR_A,
      "a identidade deve vir do ator congelado pelo servidor, nunca da chave presumida ou do payload");
    assert.deepEqual((dados.__xpRodadas as { rodada: number }[]).map((snapshot) => snapshot.rodada), [1],
      "os snapshots devem ser capturados pelo servidor e começar na rodada real 1");
    assert.ok(
      dados.__xpMotivosIdentidade === undefined
        || (Array.isArray(dados.__xpMotivosIdentidade) && dados.__xpMotivosIdentidade.length === 0),
      "ficha válida não deve produzir motivos de identidade pendentes",
    );
  });


  it("registra ação livre só pelo Mestre, para ficha congelada, com histórico append-only e replay idempotente", async () => {
    const criar = await requisicao("POST", base, {
      requestId: "combate-acao-livre-criar-0001",
      nome: "Ação livre confirmada",
      participantes: [{ tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A }],
    });
    assert.equal(criar.status, 201, await criar.clone().text());
    const { encontro } = await criar.json() as { encontro: { id: string } };
    const pathAcao = base + "/" + encontro.id + "/acoes-livres";
    const dados = {
      requestId: "acao-livre-http-0001",
      characterId: CHAR_A,
      categoria: "suporte",
      descricao: "Ajudou o aliado a alcançar uma posição protegida.",
      impactoTaticoConfirmado: true,
    };

    const jogadorNaoPode = await requisicao("POST", pathAcao, dados, TOKEN_JOGADOR);
    assert.equal(jogadorNaoPode.status, 403, await jogadorNaoPode.clone().text());

    const fichaForaDoEncontro = await requisicao("POST", pathAcao, {
      ...dados, requestId: "acao-livre-http-fora-0001", characterId: CHAR_B,
    });
    assert.equal(fichaForaDoEncontro.status, 422, await fichaForaDoEncontro.clone().text());

    const resposta = await requisicao("POST", pathAcao, dados);
    assert.equal(resposta.status, 200, await resposta.clone().text());
    const corpo = await resposta.json() as {
      replay: boolean;
      encontro: { data: { acoes: Record<string, unknown>[] } };
    };
    assert.equal(corpo.replay, false);
    const actionId = "acao-livre:" + dados.requestId;
    const acao = corpo.encontro.data.acoes.find((item) => item.requestId === actionId);
    assert.ok(acao, "a resposta do Mestre hidrata a ação do histórico append-only");
    assert.equal(acao?.characterId, CHAR_A);
    assert.equal(acao?.tipo, "acao_livre");
    assert.equal(acao?.categoria, "suporte");
    assert.equal(acao?.estado, "decidida");

    const persistida = db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.encounterId, encontro.id)).all();
    assert.equal(persistida.length, 1);
    assert.equal(persistida[0]?.requestId, actionId);
    assert.equal(persistida[0]?.payloadHash,
      createHash("sha256").update(JSON.stringify(persistida[0]?.payload)).digest("hex"));
    const row = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontro.id)).get();
    assert.ok(row);
    assert.equal((row.data as Record<string, unknown>).acoes, undefined,
      "a ação nova não deve reescrever o JSON legado mutável");

    const replay = await requisicao("POST", pathAcao, dados);
    assert.equal(replay.status, 200, await replay.clone().text());
    assert.equal((await replay.json() as { replay: boolean }).replay, true);
    assert.equal(db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.encounterId, encontro.id)).all().length, 1);

    const divergente = await requisicao("POST", pathAcao, {
      ...dados, descricao: "Descrição diferente com o mesmo requestId.",
    });
    assert.equal(divergente.status, 409, await divergente.clone().text());
    assert.equal(db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.encounterId, encontro.id)).all().length, 1);
  });

  it("rejeita uma ficha aprovada pertencente a outra membership", async () => {
    const resposta = await requisicao("POST", base, {
      requestId: "combate-multi-fichas-0002",
      participantes: [
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_OUTRO },
      ],
    });
    assert.equal(resposta.status, 422, await resposta.clone().text());
    assert.equal((await resposta.json() as { erro: string }).erro, "personagem_jogador_invalido");
  });

  it("rejeita repetir a mesma ficha do mesmo jogador no elenco", async () => {
    const resposta = await requisicao("POST", base, {
      requestId: "combate-multi-fichas-0003",
      participantes: [
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A },
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A },
      ],
    });
    assert.equal(resposta.status, 422, await resposta.clone().text());
    assert.equal((await resposta.json() as { erro: string }).erro, "participante_duplicado");
  });
  it("aplica, reproduz, resiste, remove e expira efeitos com identidade e trilha append-only", async () => {
    const agora = new Date();
    const ruleSetId = "rules-combate-efeitos-http";
    db.insert(schema.ruleSets).values({
      id: ruleSetId, campaignId: CAMPANHA_ID, name: "Regras de efeitos HTTP",
      version: 1, isActive: true, config: {}, createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.ruleDefinitions).values([
      {
        id: "rule-poder-atordoar-http", ruleSetId, kind: "poder", key: "atordoar",
        name: "Atordoar", category: "Controle", parentKey: null,
        definition: { efeitos: [
          {
            key: "impacto", categoria: "controle", magnitude: 2, unidade: "dados_d10",
            duracaoRodadas: 2, politicaAcumulo: "renovar", maxStacks: 1,
          },
          {
            key: "area", categoria: "controle", magnitude: 1, unidade: "dados_d10",
            duracaoRodadas: 2, politicaAcumulo: "acumular", maxStacks: 1,
          },
        ] }, createdAt: agora, updatedAt: agora,
      },
      {
        id: "rule-poder-aura-http", ruleSetId, kind: "poder", key: "aura",
        name: "Aura", category: "Buff", parentKey: null,
        definition: { efeitos: [
          {
            key: "vigor", categoria: "buff", magnitude: 2, unidade: "dados_d10",
            duracaoRodadas: 2, politicaAcumulo: "renovar", maxStacks: 1,
            modificadorD10: "bonus_dados",
          },
          {
            key: "fraqueza", categoria: "debuff", magnitude: 1, unidade: "dados_d10",
            duracaoRodadas: 2, politicaAcumulo: "acumular", maxStacks: 2,
            modificadorD10: "penalidade_dados",
          },
        ] }, createdAt: agora, updatedAt: agora,
      },
      {
        id: "rule-poder-proteger-http", ruleSetId, kind: "poder", key: "proteger",
        name: "Proteger", category: "Suporte", parentKey: null,
        definition: { efeitos: [{
          key: "abrigo", categoria: "suporte", magnitude: 3, unidade: "pontos_atributo",
          duracaoRodadas: 1, politicaAcumulo: "acumular", maxStacks: 2,
        }] }, createdAt: agora, updatedAt: agora,
      },
    ]).run();

    const criado = await requisicao("POST", base, {
      requestId: "combate-efeitos-http-criar-0001",
      nome: "Ciclo de efeitos",
      participantes: [
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A },
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_B },
      ],
    });
    assert.equal(criado.status, 201, await criado.clone().text());
    const corpoCriado = await criado.json() as {
      encontro: {
        id: string;
        ordem: string[];
        participantes: { atorId: string; refId: string; characterId?: string }[];
      };
    };
    const encontroId = corpoCriado.encontro.id;
    const atorOrigem = corpoCriado.encontro.participantes.find((p) => p.characterId === CHAR_A)?.atorId
      ?? corpoCriado.encontro.participantes.find((p) => p.refId === MEM_JOGADOR)?.atorId;
    assert.ok(atorOrigem, "o encontro deve congelar a identidade do ator de origem");
    const acaoRequestId = (id: string) => "teste:" + encontroId + ":" + id;

    const adicionarAcaoD10 = (opcoes: {
      id: string;
      categoria: "controle" | "suporte" | "combate" | "investigacao";
      poderKey: string;
      outcome: "acerto" | "erro";
      alvos: string[];
    }) => {
      const requestId = acaoRequestId(opcoes.id);
      const acao = "Ação de teste HTTP";
      const regrasAcao = carregarRegrasSincrono(db, CAMPANHA_ID);
      assert.ok(regrasAcao?.ruleSetId, "a ação D10 deve congelar o ruleset ativo");
      const ruleSetId = regrasAcao.ruleSetId!;
      const ruleSetFingerprint = createHash("sha256").update(impressaoDigitalRegras(regrasAcao!)).digest("hex");
      const hashOriginalAcao = createHash("sha256").update(JSON.stringify({
        encontroId, testId: opcoes.id, atorId: atorOrigem, characterId: CHAR_A,
        rodada: 1, categoria: opcoes.categoria, acao, dadosLados: 10,
        poderKey: opcoes.poderKey, ruleSetId, ruleSetFingerprint,
      })).digest("hex");
      const payload: Record<string, unknown> = {
        requestId,
        hash: hashOriginalAcao,
        testId: opcoes.id,
        atorId: atorOrigem,
        characterId: CHAR_A,
        tipo: "teste",
        categoria: opcoes.categoria,
        dadosLados: 10,
        poderKey: opcoes.poderKey,
        ruleSetId,
        ruleSetFingerprint,
        acao,
        outcomeMestre: opcoes.outcome,
        estado: "decidida",
        justificativaMestre: "Decisão confirmada pelo Mestre no teste HTTP.",
        rodada: 1,
        em: new Date().toISOString(),
        ...(opcoes.outcome === "acerto" ? { alvosEfeitoConfirmado: opcoes.alvos } : {}),
        ...(opcoes.outcome === "erro" ? { alvosEfeitoResistido: opcoes.alvos } : {}),
      };
      const existentes = db.select().from(schema.combatEncounterActions).all()
        .filter((linha) => linha.encounterId === encontroId);
      const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      db.insert(schema.combatEncounterActions).values({
        encounterId: encontroId,
        sequence: existentes.length,
        requestId,
        payloadHash,
        payload,
        createdAt: new Date(),
      }).run();
      return requestId;
    };

    const pathEfeitos = base + "/" + encontroId + "/efeitos";
    const encontroAntesRerrolagem = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.ok(encontroAntesRerrolagem);
    const ordemAntesRerrolagem = encontroAntesRerrolagem.ordem as string[];
    db.update(schema.combatEncounters).set({ atual: ordemAntesRerrolagem.length - 1 })
      .where(eq(schema.combatEncounters.id, encontroId)).run();
    const avancarAntesRerrolagem = await requisicao(
      "POST", base + "/" + encontroId + "/turno", { acao: "avancar" },
    );
    assert.equal(avancarAntesRerrolagem.status, 200, await avancarAntesRerrolagem.clone().text());
    assert.equal(db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get()?.rodada, 2);
    const rerrolagemSemEfeitos = await requisicao(
      "POST", base + "/" + encontroId + "/iniciativa",
      { requestId: "combate-efeitos-rerrolar-sem-eventos-0001", dados: 1 },
    );
    assert.equal(rerrolagemSemEfeitos.status, 200, await rerrolagemSemEfeitos.clone().text());
    const encontroAposRerrolagem = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.equal(encontroAposRerrolagem?.rodada, 1);
    const dadosAposRerrolagem = encontroAposRerrolagem?.data as Record<string, unknown>;
    assert.deepEqual(
      (dadosAposRerrolagem.__xpRodadas as { rodada: number }[]).map((snapshot) => snapshot.rodada),
      [1],
      "a re-rolagem sem eventos de efeito trunca snapshots XP futuros",
    );
    assert.deepEqual(
      (dadosAposRerrolagem.__xpEfeitosRodadas as { rodada: number }[]).map((snapshot) => snapshot.rodada),
      [1],
      "a re-rolagem sem eventos de efeito reconstrói snapshots de efeitos",
    );
    const leituraJogador = await requisicao("GET", pathEfeitos, undefined, TOKEN_JOGADOR);
    assert.equal(leituraJogador.status, 403, "catálogo e alvos internos são exclusivos do Mestre");

    const acaoD8Adulterada = adicionarAcaoD10({
      id: "efeito-origem-nao-d10",
      categoria: "controle",
      poderKey: "atordoar",
      outcome: "acerto",
      alvos: [CHAR_B],
    });
    const linhaAcaoD8 = db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.requestId, acaoD8Adulterada)).get();
    assert.ok(linhaAcaoD8);
    const payloadAcaoD8 = {
      ...(linhaAcaoD8.payload as Record<string, unknown>),
      dadosLados: 8,
    };
    db.update(schema.combatEncounterActions).set({
      payload: payloadAcaoD8,
      payloadHash: createHash("sha256").update(JSON.stringify(payloadAcaoD8)).digest("hex"),
    }).where(eq(schema.combatEncounterActions.requestId, acaoD8Adulterada)).run();
    const tentativaEfeitoD8 = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-nao-d10-0001",
      actionRequestId: acaoD8Adulterada, efeitoKey: "atordoar.impacto",
      targetCharacterId: CHAR_B, motivo: "Tentativa de usar resultado que não veio de D10.",
    });
    assert.equal(tentativaEfeitoD8.status, 409, await tentativaEfeitoD8.clone().text(),
      "uma ação confirmada de D8 não pode originar efeito canônico D10");

    const acaoControle = adicionarAcaoD10({
      id: "efeito-aplicar-controle", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_B],
    });
    const aplicar = {
      operacao: "aplicar", requestId: "efeito-http-aplicar-0001",
      actionRequestId: acaoControle, efeitoKey: "atordoar.impacto",
      targetCharacterId: CHAR_B, motivo: "O Mestre confirmou o atordoamento após o sucesso D10.",
    };
    const respostaAplicar = await requisicao("POST", pathEfeitos, aplicar);
    assert.equal(respostaAplicar.status, 200, await respostaAplicar.clone().text());
    const aplicado = await respostaAplicar.json() as {
      replay: boolean; eventos: { evento: string; effectId: string }[];
      ativos: { effectId: string; targetCharacterId: string; expiresAtRoundExclusive: number }[];
    };
    assert.equal(aplicado.replay, false);
    assert.equal(aplicado.eventos.length, 1);
    assert.equal(aplicado.eventos[0]?.evento, "aplicado");
    assert.equal(aplicado.ativos.length, 1);
    assert.equal(aplicado.ativos[0]?.targetCharacterId, CHAR_B);
    assert.equal(aplicado.ativos[0]?.expiresAtRoundExclusive, 3);
    let encontroComSnapshot = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.ok(encontroComSnapshot);
    let snapshotsDeEfeito = (encontroComSnapshot.data as Record<string, unknown>).__xpEfeitosRodadas as {
      rodada: number; ultimaSequencia: number; eventHash: string; ativos: unknown[];
    }[];
    assert.equal(snapshotsDeEfeito[0]?.ativos.length, 1,
      "o snapshot da rodada atual é atualizado na mesma transação da aplicação");
    assert.ok((snapshotsDeEfeito[0]?.ultimaSequencia ?? -1) >= 1);

    const rerrolarIniciativaComEfeitos = await requisicao(
      "POST", base + "/" + encontroId + "/iniciativa",
      { requestId: "iniciativa-efeitos-block-0001", dados: 1 },
    );
    assert.equal(rerrolarIniciativaComEfeitos.status, 409,
      await rerrolarIniciativaComEfeitos.clone().text(),
      "a re-rolagem não pode redefinir rodada depois do início do ledger de efeitos");
    assert.equal(db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get()?.rodada, 1);

    const replay = await requisicao("POST", pathEfeitos, aplicar);
    assert.equal(replay.status, 200, await replay.clone().text());
    assert.equal((await replay.json() as { replay: boolean }).replay, true);
    const replayDivergente = await requisicao("POST", pathEfeitos, {
      ...aplicar, motivo: "Tentativa de alterar o motivo usando o mesmo requestId.",
    });
    assert.equal(replayDivergente.status, 409, await replayDivergente.clone().text());
    assert.equal(db.select().from(schema.combatEncounterActions).all()
      .filter((linha) => linha.encounterId === encontroId
        && (linha.payload as Record<string, unknown>).tipo === "efeito_evento").length, 1,
    "replay idêntico não duplica e replay divergente é rejeitado");

    const acaoAlvoInvalido = adicionarAcaoD10({
      id: "efeito-alvo-fora", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_OUTRO],
    });
    const alvoForaDoEncontro = await requisicao("POST", pathEfeitos, {
      ...aplicar,
      requestId: "efeito-http-alvo-invalido-0001",
      actionRequestId: acaoAlvoInvalido,
      targetCharacterId: CHAR_OUTRO,
    });
    assert.equal(alvoForaDoEncontro.status, 422, await alvoForaDoEncontro.clone().text(),
      "um alvo da campanha que não participa do encontro não pode receber o efeito");

    const acaoComHashAdulterado = adicionarAcaoD10({
      id: "efeito-hash-original-adulterado", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_B],
    });
    const linhaAcaoHashAdulterado = db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.requestId, acaoComHashAdulterado)).get();
    assert.ok(linhaAcaoHashAdulterado);
    const payloadAcaoHashAdulterado = {
      ...(linhaAcaoHashAdulterado.payload as Record<string, unknown>),
      hash: "f".repeat(64),
    };
    db.update(schema.combatEncounterActions).set({
      payload: payloadAcaoHashAdulterado,
      payloadHash: createHash("sha256").update(JSON.stringify(payloadAcaoHashAdulterado)).digest("hex"),
    }).where(eq(schema.combatEncounterActions.requestId, acaoComHashAdulterado)).run();
    const hashOriginalAdulterado = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-hash-adulterado-0001",
      actionRequestId: acaoComHashAdulterado, efeitoKey: "atordoar.impacto",
      targetCharacterId: CHAR_B, motivo: "Tentativa de usar hash de ação alterado.",
    });
    assert.equal(hashOriginalAdulterado.status, 409, await hashOriginalAdulterado.clone().text(),
      "payloadHash íntegro não substitui a validação do hash original da ação D10");

    const acaoComPoderAdulterado = adicionarAcaoD10({
      id: "efeito-poder-original-adulterado", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_B],
    });
    const linhaAcaoPoderAdulterado = db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.requestId, acaoComPoderAdulterado)).get();
    assert.ok(linhaAcaoPoderAdulterado);
    const payloadAcaoPoderAdulterado = {
      ...(linhaAcaoPoderAdulterado.payload as Record<string, unknown>),
      poderKey: "proteger",
    };
    db.update(schema.combatEncounterActions).set({
      payload: payloadAcaoPoderAdulterado,
      payloadHash: createHash("sha256").update(JSON.stringify(payloadAcaoPoderAdulterado)).digest("hex"),
    }).where(eq(schema.combatEncounterActions.requestId, acaoComPoderAdulterado)).run();
    const poderOriginalAdulterado = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-poder-adulterado-0001",
      actionRequestId: acaoComPoderAdulterado, efeitoKey: "atordoar.impacto",
      targetCharacterId: CHAR_B, motivo: "Tentativa de trocar o Poder da ação D10.",
    });
    assert.equal(poderOriginalAdulterado.status, 409, await poderOriginalAdulterado.clone().text(),
      "payloadHash íntegro não permite trocar o Poder vinculado ao hash original da ação");

    const acaoComRulesetAntigo = adicionarAcaoD10({
      id: "efeito-ruleset-alterado", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_B],
    });
    const definicaoAtordoarOriginal = db.select().from(schema.ruleDefinitions)
      .where(eq(schema.ruleDefinitions.id, "rule-poder-atordoar-http")).get();
    assert.ok(definicaoAtordoarOriginal);
    const definicaoAtordoarAlterada = {
      ...(definicaoAtordoarOriginal.definition as Record<string, unknown>),
      efeitos: [{
        key: "impacto", categoria: "controle", magnitude: 9, unidade: "dados_d10",
        duracaoRodadas: 2, politicaAcumulo: "renovar", maxStacks: 1,
      }],
    };
    db.update(schema.ruleDefinitions).set({
      definition: definicaoAtordoarAlterada,
      updatedAt: new Date(definicaoAtordoarOriginal.updatedAt.getTime() + 1000),
    }).where(eq(schema.ruleDefinitions.id, "rule-poder-atordoar-http")).run();
    const aplicacaoRulesetDivergente = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-ruleset-divergente-0001",
      actionRequestId: acaoComRulesetAntigo, efeitoKey: "atordoar.impacto",
      targetCharacterId: CHAR_B, motivo: "O ruleset mudou depois da declaração D10.",
    });
    assert.equal(aplicacaoRulesetDivergente.status, 409,
      await aplicacaoRulesetDivergente.clone().text(),
      "o servidor deve rejeitar efeito autorizado por uma versão antiga do ruleset");
    const consultaRulesetDivergente = await requisicao("GET", pathEfeitos);
    assert.equal(consultaRulesetDivergente.status, 200, await consultaRulesetDivergente.clone().text());
    const efeitoAntigoBloqueado = (await consultaRulesetDivergente.json() as {
      ativos: { effectKey: string; rulesetCompativel?: boolean }[];
    }).ativos.find((efeito) => efeito.effectKey === "atordoar.impacto");
    assert.equal(efeitoAntigoBloqueado?.rulesetCompativel, false,
      "o painel deve receber o efeito histórico marcado como incompatível com o ruleset atual");
    db.update(schema.ruleDefinitions).set({
      definition: definicaoAtordoarOriginal.definition,
      updatedAt: definicaoAtordoarOriginal.updatedAt,
    }).where(eq(schema.ruleDefinitions.id, "rule-poder-atordoar-http")).run();

    const acaoEfeitoEmLote = adicionarAcaoD10({
      id: "efeito-aplicar-em-lote", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_A, CHAR_B],
    });
    const aplicarEmLote = {
      operacao: "aplicar", requestId: "efeito-http-lote-0001",
      actionRequestId: acaoEfeitoEmLote, efeitoKey: "atordoar.area",
      targetCharacterIds: [CHAR_A, CHAR_B],
      motivo: "O Mestre confirmou o efeito de área nos dois participantes.",
    };
    const respostaLote = await requisicao("POST", pathEfeitos, aplicarEmLote);
    assert.equal(respostaLote.status, 200, await respostaLote.clone().text());
    const corpoLote = await respostaLote.json() as {
      replay: boolean; eventos: { evento: string; effectId: string; targetCharacterId: string }[];
    };
    assert.equal(corpoLote.eventos.length, 2, "o lote deve gerar um evento por alvo");
    assert.deepEqual(corpoLote.eventos.map((evento) => evento.targetCharacterId).sort(), [CHAR_A, CHAR_B].sort());
    const replayLote = await requisicao("POST", pathEfeitos, aplicarEmLote);
    assert.equal(replayLote.status, 200, await replayLote.clone().text());
    assert.equal((await replayLote.json() as { replay: boolean }).replay, true,
      "replay do lote inteiro não pode duplicar eventos");

    const efeitoAreaA = corpoLote.eventos.find((evento) => evento.targetCharacterId === CHAR_A);
    const efeitoAreaB = corpoLote.eventos.find((evento) => evento.targetCharacterId === CHAR_B);
    assert.ok(efeitoAreaA && efeitoAreaB);
    const removerAreaA = await requisicao("POST", pathEfeitos, {
      operacao: "remover", requestId: "efeito-http-lote-remover-a",
      effectId: efeitoAreaA.effectId, motivo: "Encerramento do efeito no primeiro personagem.",
    });
    assert.equal(removerAreaA.status, 200, await removerAreaA.clone().text());

    const acaoAreaReaplicada = adicionarAcaoD10({
      id: "efeito-area-reaplicado-a", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_A],
    });
    const reaplicarAreaA = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-area-reaplicar-a",
      actionRequestId: acaoAreaReaplicada, efeitoKey: "atordoar.area",
      targetCharacterId: CHAR_A, motivo: "O Mestre reaplicou no personagem A após remover seu stack.",
    });
    assert.equal(reaplicarAreaA.status, 200, await reaplicarAreaA.clone().text(),
      "o limite de stacks deve ser isolado por ficha, não compartilhado entre personagens");
    const eventoAreaReaplicado = (await reaplicarAreaA.json() as {
      eventos: { effectId: string }[];
    }).eventos[0];
    assert.ok(eventoAreaReaplicado);
    for (const [indice, effectId] of [[0, efeitoAreaB.effectId], [1, eventoAreaReaplicado.effectId]] as const) {
      const removido = await requisicao("POST", pathEfeitos, {
        operacao: "remover", requestId: "efeito-http-lote-remover-restante-" + indice,
        effectId, motivo: "Encerramento do teste de efeito em lote.",
      });
      assert.equal(removido.status, 200, await removido.clone().text());
    }
    const totalEventosAntesDoLoteInvalido = db.select().from(schema.combatEncounterActions).all()
      .filter((linha) => linha.encounterId === encontroId
        && (linha.payload as Record<string, unknown>).tipo === "efeito_evento").length;
    const acaoLoteComAlvoInvalido = adicionarAcaoD10({
      id: "efeito-lote-alvo-invalido", categoria: "controle", poderKey: "atordoar",
      outcome: "acerto", alvos: [CHAR_A, CHAR_OUTRO],
    });
    const loteComAlvoInvalido = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-lote-invalido-0001",
      actionRequestId: acaoLoteComAlvoInvalido, efeitoKey: "atordoar.area",
      targetCharacterIds: [CHAR_A, CHAR_OUTRO],
      motivo: "Este lote deve falhar integralmente por conter alvo fora do encontro.",
    });
    assert.equal(loteComAlvoInvalido.status, 422, await loteComAlvoInvalido.clone().text());
    const totalEventosDepoisDoLoteInvalido = db.select().from(schema.combatEncounterActions).all()
      .filter((linha) => linha.encounterId === encontroId
        && (linha.payload as Record<string, unknown>).tipo === "efeito_evento").length;
    assert.equal(totalEventosDepoisDoLoteInvalido, totalEventosAntesDoLoteInvalido,
      "um alvo inválido deve desfazer todo o lote, sem persistir efeito para o primeiro alvo");

    const acaoBuff = adicionarAcaoD10({
      id: "efeito-buff-d10-http", categoria: "combate", poderKey: "aura",
      outcome: "acerto", alvos: [CHAR_B],
    });
    const aplicarBuff = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-buff-0001",
      actionRequestId: acaoBuff, efeitoKey: "aura.vigor",
      targetCharacterId: CHAR_B, motivo: "O Mestre confirmou o bônus de dados D10.",
    });
    assert.equal(aplicarBuff.status, 200, await aplicarBuff.clone().text());
    const eventoBuff = (await aplicarBuff.json() as {
      eventos: { categoria: string; modificadorD10?: string }[];
    }).eventos[0];
    assert.equal(eventoBuff?.categoria, "buff");
    assert.equal(eventoBuff?.modificadorD10, "bonus_dados");
    const consultaBuff = await requisicao("GET", pathEfeitos);
    assert.equal(consultaBuff.status, 200, await consultaBuff.clone().text());
    const ativosBuff = (await consultaBuff.json() as {
      ativos: { effectId: string; effectKey: string }[];
    }).ativos.find((efeito) => efeito.effectKey === "aura.vigor");
    assert.ok(ativosBuff);
    const removerBuff = await requisicao("POST", pathEfeitos, {
      operacao: "remover", requestId: "efeito-http-remover-buff-0001",
      effectId: ativosBuff.effectId, motivo: "Fim do teste do bônus D10.",
    });
    assert.equal(removerBuff.status, 200, await removerBuff.clone().text());

    const acaoDebuff = adicionarAcaoD10({
      id: "efeito-debuff-d10-http", categoria: "investigacao", poderKey: "aura",
      outcome: "acerto", alvos: [CHAR_B],
    });
    const aplicarDebuff = await requisicao("POST", pathEfeitos, {
      operacao: "aplicar", requestId: "efeito-http-debuff-0001",
      actionRequestId: acaoDebuff, efeitoKey: "aura.fraqueza",
      targetCharacterId: CHAR_B, motivo: "O Mestre confirmou a penalidade de dados D10.",
    });
    assert.equal(aplicarDebuff.status, 200, await aplicarDebuff.clone().text());
    const eventoDebuff = (await aplicarDebuff.json() as {
      eventos: { categoria: string; modificadorD10?: string }[];
    }).eventos[0];
    assert.equal(eventoDebuff?.categoria, "debuff");
    assert.equal(eventoDebuff?.modificadorD10, "penalidade_dados");
    const consultaDebuff = await requisicao("GET", pathEfeitos);
    assert.equal(consultaDebuff.status, 200, await consultaDebuff.clone().text());
    const ativosDebuff = (await consultaDebuff.json() as {
      ativos: { effectId: string; effectKey: string }[];
    }).ativos.find((efeito) => efeito.effectKey === "aura.fraqueza");
    assert.ok(ativosDebuff);
    const removerDebuff = await requisicao("POST", pathEfeitos, {
      operacao: "remover", requestId: "efeito-http-remover-debuff-0001",
      effectId: ativosDebuff.effectId, motivo: "Fim do teste da penalidade D10.",
    });
    assert.equal(removerDebuff.status, 200, await removerDebuff.clone().text());

    const acaoResistida = adicionarAcaoD10({
      id: "efeito-resistencia", categoria: "controle", poderKey: "atordoar",
      outcome: "erro", alvos: [CHAR_B],
    });
    const resistir = await requisicao("POST", pathEfeitos, {
      operacao: "resistir", requestId: "efeito-http-resistir-0001",
      actionRequestId: acaoResistida, efeitoKey: "atordoar.impacto",
      targetCharacterId: CHAR_B, motivo: "O alvo resistiu à tentativa de controle.",
    });
    assert.equal(resistir.status, 200, await resistir.clone().text());
    const corpoResistir = await resistir.json() as {
      eventos: { evento: string; expiresAtRoundExclusive: number }[]; ativos: { effectId: string }[];
    };
    assert.equal(corpoResistir.eventos[0]?.evento, "resistido");
    assert.equal(corpoResistir.eventos[0]?.expiresAtRoundExclusive, 3,
      "a resistência registra a mesma expiração tipada, sem ativar o efeito");
    assert.equal(corpoResistir.ativos.length, 1,
      "resistência não remove nem acrescenta duração ao efeito já aplicado");

    const efeitoId = aplicado.eventos[0]!.effectId;
    const remover = await requisicao("POST", pathEfeitos, {
      operacao: "remover", requestId: "efeito-http-remover-0001",
      effectId: efeitoId, motivo: "O Mestre encerrou o efeito antes da expiração natural.",
    });
    assert.equal(remover.status, 200, await remover.clone().text());
    assert.equal((await remover.json() as { ativos: unknown[] }).ativos.length, 0);
    encontroComSnapshot = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.ok(encontroComSnapshot);
    snapshotsDeEfeito = (encontroComSnapshot.data as Record<string, unknown>).__xpEfeitosRodadas as {
      rodada: number; ultimaSequencia: number; eventHash: string; ativos: unknown[];
    }[];
    assert.equal(snapshotsDeEfeito[0]?.ativos.length, 0,
      "a remoção também atualiza o retrato da rodada sem apagar a trilha");

    const encontroAntesDoRetrocesso = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.ok(encontroAntesDoRetrocesso);
    const ordemAntesDoRetrocesso = encontroAntesDoRetrocesso.ordem as string[];
    db.update(schema.combatEncounters).set({ atual: ordemAntesDoRetrocesso.length - 1 })
      .where(eq(schema.combatEncounters.id, encontroId)).run();
    const avancarSemExpiracao = await requisicao(
      "POST", base + "/" + encontroId + "/turno", { acao: "avancar" },
    );
    assert.equal(avancarSemExpiracao.status, 200, await avancarSemExpiracao.clone().text());
    const voltarSemEventoFuturo = await requisicao(
      "POST", base + "/" + encontroId + "/turno", { acao: "voltar" },
    );
    assert.equal(voltarSemEventoFuturo.status, 200, await voltarSemEventoFuturo.clone().text(),
      "retrocesso é permitido quando o ledger não tem eventos da rodada futura");
    const encontroAposRetrocesso = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.equal(encontroAposRetrocesso?.rodada, 1);
    const dadosAposRetrocesso = encontroAposRetrocesso?.data as Record<string, unknown>;
    const snapshotsAposRetrocesso = dadosAposRetrocesso.__xpEfeitosRodadas as { rodada: number }[];
    const snapshotsXpAposRetrocesso = dadosAposRetrocesso.__xpRodadas as { rodada: number }[];
    assert.deepEqual(snapshotsAposRetrocesso.map((snapshot) => snapshot.rodada), [1],
      "snapshots futuros de efeitos são truncados e reconstruídos ao avançar novamente");
    assert.deepEqual(snapshotsXpAposRetrocesso.map((snapshot) => snapshot.rodada), [1],
      "snapshots factuais XP futuros são invalidados para recaptura após o retrocesso");

    const acaoSuporte = adicionarAcaoD10({
      id: "efeito-expirar-suporte", categoria: "suporte", poderKey: "proteger",
      outcome: "acerto", alvos: [CHAR_B],
    });
    const corpoSuporte = {
      operacao: "aplicar", requestId: "efeito-http-expirar-0001",
      actionRequestId: acaoSuporte, efeitoKey: "proteger.abrigo",
      targetCharacterId: CHAR_B, motivo: "O Mestre confirmou o benefício por uma rodada.",
    };
    const [suporte, suporteConcorrente] = await Promise.all([
      requisicao("POST", pathEfeitos, corpoSuporte),
      requisicao("POST", pathEfeitos, corpoSuporte),
    ]);
    assert.equal(suporte.status, 200, await suporte.clone().text());
    assert.equal(suporteConcorrente.status, 200, await suporteConcorrente.clone().text());
    const respostasConcorrentes = [
      await suporte.json() as { replay: boolean; ativos: unknown[] },
      await suporteConcorrente.json() as { replay: boolean; ativos: unknown[] },
    ];
    assert.equal(respostasConcorrentes.filter((x) => !x.replay).length, 1);
    assert.equal(respostasConcorrentes.filter((x) => x.replay).length, 1);
    assert.equal(respostasConcorrentes[0]!.ativos.length, 1);
    encontroComSnapshot = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.ok(encontroComSnapshot);
    snapshotsDeEfeito = (encontroComSnapshot.data as Record<string, unknown>).__xpEfeitosRodadas as {
      rodada: number; ultimaSequencia: number; eventHash: string; ativos: unknown[];
    }[];
    assert.equal(snapshotsDeEfeito[0]?.ativos.length, 1);

    const encontroPersistido = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.ok(encontroPersistido);
    const ordem = encontroPersistido.ordem as string[];
    db.update(schema.combatEncounters).set({ atual: ordem.length - 1 })
      .where(eq(schema.combatEncounters.id, encontroId)).run();
    const avancar = await requisicao("POST", base + "/" + encontroId + "/turno", { acao: "avancar" });
    assert.equal(avancar.status, 200, await avancar.clone().text());
    const aposRodada = db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get();
    assert.ok(aposRodada);
    assert.equal(aposRodada.rodada, 2);
    const dadosRodada = aposRodada.data as Record<string, unknown>;
    const snapshotsEfeitos = dadosRodada.__xpEfeitosRodadas as {
      rodada: number; eventHash: string; ativos: unknown[];
    }[];
    assert.deepEqual(snapshotsEfeitos.map((s) => s.rodada), [1, 2]);
    assert.ok(snapshotsEfeitos[1]?.eventHash);
    assert.equal(snapshotsEfeitos[1]?.ativos.length, 0,
      "efeito de uma rodada expira antes do snapshot da rodada seguinte");
    const eventosFinal = db.select().from(schema.combatEncounterActions).all()
      .filter((linha) => linha.encounterId === encontroId)
      .map((linha) => linha.payload as Record<string, unknown>)
      .filter((payload) => payload.tipo === "efeito_evento");
    const expirados = eventosFinal.filter((payload) => payload.evento === "expirado");
    assert.equal(expirados.length, 1);
    assert.equal(expirados[0]?.rodada, 2);
    const retrocederComEfeitosFuturos = await requisicao(
      "POST", base + "/" + encontroId + "/turno", { acao: "voltar" },
    );
    assert.equal(retrocederComEfeitosFuturos.status, 409,
      await retrocederComEfeitosFuturos.clone().text());
    assert.equal(
      (await retrocederComEfeitosFuturos.json() as { erro: string }).erro,
      "nao_pode_recuar_rodada_com_efeitos_registrados",
      "o cursor não pode voltar para uma rodada anterior ao último evento de efeito append-only",
    );
    assert.equal(db.select().from(schema.combatEncounters)
      .where(eq(schema.combatEncounters.id, encontroId)).get()?.rodada, 2);
    assert.ok(eventosFinal.every((payload) =>
      typeof payload.requestId === "string"
      && db.select().from(schema.combatEncounterActions).all().some((linha) =>
        linha.encounterId === encontroId
        && linha.requestId === payload.requestId
        && linha.payloadHash === createHash("sha256").update(JSON.stringify(linha.payload)).digest("hex")),
    ), "cada evento de efeito mantém payloadHash verificável");
  });


});
