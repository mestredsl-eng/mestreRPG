import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { createServer, type Server } from "node:http";
import { eq } from "drizzle-orm";
import Database from "better-sqlite3";
import type { AddressInfo } from "node:net";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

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

  it("remove efeito ativo com justificativa, preserva o histórico e aceita replay idempotente", async () => {
    const criar = await requisicao("POST", base, {
      requestId: "combate-efeito-remocao-encontro",
      participantes: [{ tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A }],
    });
    assert.equal(criar.status, 201, await criar.clone().text());
    const { encontro } = await criar.json() as { encontro: { id: string; participantes: { atorId: string }[] } };
    const effectId = "effect-http-remove-1";
    const agora = new Date().toISOString();
    const definicao = {
      key: "controle_raiz",
      categoria: "controle",
      unidade: "nivel",
      magnitudesPermitidas: [1, 2],
      duracaoMaximaRodadas: 4,
      politicaEmpilhamento: "rejeitar",
    };
    const baseEvento = {
      tipo: "efeito_aplicado",
      encounterId: encontro.id,
      requestId: "efeito:aplicar:http-remove-1",
      sequence: 1,
      rodada: 1,
      effectId,
      testId: "test-http-remove-1",
      sourceActorId: encontro.participantes[0]!.atorId,
      sourceCharacterId: CHAR_A,
      targetActorId: encontro.participantes[0]!.atorId,
      targetCharacterId: CHAR_A,
      effectKey: "controle_raiz",
      ruleSetId: "ruleset-http",
      ruleSetFingerprint: "fingerprint-http",
      categoria: "controle",
      categoriaAcao: "controle",
      unidade: "nivel",
      magnitude: 1,
      duracaoRodadas: 4,
      expiraAposRodada: 4,
      definicao,
      em: agora,
    };
    const evento = {
      ...baseEvento,
      hash: createHash("sha256").update(JSON.stringify(baseEvento)).digest("hex"),
    };
    db.insert(schema.combatEncounterActions).values({
      encounterId: encontro.id,
      sequence: 1,
      requestId: evento.requestId,
      payloadHash: createHash("sha256").update(JSON.stringify(evento)).digest("hex"),
      payload: evento,
      createdAt: new Date(),
    }).run();

    const pathRemover = base + "/" + encontro.id + "/efeitos/" + effectId + "/remover";
    const dados = {
      requestId: "remocao-efeito-http-0001",
      motivo: "O Mestre encerrou o controle após a fuga do alvo.",
    };
    const jogadorNaoPodeRemover = await requisicao("POST", pathRemover, dados, TOKEN_JOGADOR);
    assert.equal(jogadorNaoPodeRemover.status, 403, await jogadorNaoPodeRemover.clone().text());
    const resposta = await requisicao("POST", pathRemover, dados);
    assert.equal(resposta.status, 200, await resposta.clone().text());
    const corpo = await resposta.json() as {
      replay: boolean;
      encontro: { data: { acoes: Record<string, unknown>[] } };
    };
    assert.equal(corpo.replay, false);
    const removido = corpo.encontro.data.acoes.find((acao) => acao.tipo === "efeito_removido");
    assert.ok(removido);
    assert.equal(removido?.effectId, effectId);
    assert.equal(removido?.motivo, dados.motivo);

    const replay = await requisicao("POST", pathRemover, dados);
    assert.equal(replay.status, 200, await replay.clone().text());
    assert.equal((await replay.json() as { replay: boolean }).replay, true);
    assert.equal(db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.encounterId, encontro.id)).all().length, 2);

    const arquivoBackup = join(tmpdir(), `mestreRPG-efeitos-${randomUUID()}.sqlite`);
    let restaurado: InstanceType<typeof Database> | null = null;
    try {
      await db.$client.backup(arquivoBackup);
      restaurado = new Database(arquivoBackup, { readonly: true });
      const eventosRestaurados = restaurado.prepare(
        "SELECT sequence, request_id, payload_hash, payload FROM combat_encounter_actions WHERE encounter_id = ? ORDER BY sequence",
      ).all(encontro.id) as Array<{
        sequence: number; request_id: string; payload_hash: string; payload: unknown;
      }>;
      assert.equal(eventosRestaurados.length, 2);
      assert.equal(eventosRestaurados[0]?.sequence, 1);
      assert.equal(eventosRestaurados[1]?.sequence, 2);
      for (const linha of eventosRestaurados) {
        const payloadRestaurado = typeof linha.payload === "string"
          ? JSON.parse(linha.payload) as unknown : linha.payload;
        assert.equal(linha.payload_hash,
          createHash("sha256").update(JSON.stringify(payloadRestaurado)).digest("hex"));
      }
    } finally {
      restaurado?.close();
      rmSync(arquivoBackup, { force: true });
    }

    const divergente = await requisicao("POST", pathRemover, {
      ...dados, motivo: "Outro motivo para o mesmo requestId.",
    });
    assert.equal(divergente.status, 409, await divergente.clone().text());
  });

  it("materializa expiração no ledger quando o Mestre avança a rodada", async () => {
    const criar = await requisicao("POST", base, {
      requestId: "combate-efeito-expiracao-encontro",
      participantes: [
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_A },
        { tipo: "jogador", membershipId: MEM_JOGADOR, characterId: CHAR_B },
      ],
    });
    assert.equal(criar.status, 201, await criar.clone().text());
    const { encontro } = await criar.json() as { encontro: { id: string; participantes: { atorId: string }[] } };
    const effectId = "effect-http-expire-1";
    const agora = new Date().toISOString();
    const definicao = {
      key: "controle_raiz",
      categoria: "controle",
      unidade: "nivel",
      magnitudesPermitidas: [1],
      duracaoMaximaRodadas: 1,
      politicaEmpilhamento: "rejeitar",
    };
    const baseEvento = {
      tipo: "efeito_aplicado",
      encounterId: encontro.id,
      requestId: "efeito:aplicar:http-expire-1",
      sequence: 1,
      rodada: 1,
      effectId,
      testId: "test-http-expire-1",
      sourceActorId: encontro.participantes[0]!.atorId,
      sourceCharacterId: CHAR_A,
      targetActorId: encontro.participantes[0]!.atorId,
      targetCharacterId: CHAR_A,
      effectKey: "controle_raiz",
      ruleSetId: "ruleset-http",
      ruleSetFingerprint: "fingerprint-http",
      categoria: "controle",
      categoriaAcao: "controle",
      unidade: "nivel",
      magnitude: 1,
      duracaoRodadas: 1,
      expiraAposRodada: 1,
      definicao,
      em: agora,
    };
    const evento = {
      ...baseEvento,
      hash: createHash("sha256").update(JSON.stringify(baseEvento)).digest("hex"),
    };
    db.insert(schema.combatEncounterActions).values({
      encounterId: encontro.id,
      sequence: 1,
      requestId: evento.requestId,
      payloadHash: createHash("sha256").update(JSON.stringify(evento)).digest("hex"),
      payload: evento,
      createdAt: new Date(),
    }).run();

    const primeiroAvanco = await requisicao("POST", base + "/" + encontro.id + "/turno", { acao: "avancar" });
    assert.equal(primeiroAvanco.status, 200, await primeiroAvanco.clone().text());
    assert.equal(((await primeiroAvanco.json()) as { encontro: { rodada: number } }).encontro.rodada, 1);
    const resposta = await requisicao("POST", base + "/" + encontro.id + "/turno", { acao: "avancar" });
    assert.equal(resposta.status, 200, await resposta.clone().text());
    const corpo = await resposta.json() as {
      encontro: { rodada: number; data: { acoes: Record<string, unknown>[] } };
    };
    assert.equal(corpo.encontro.rodada, 2);
    const expirado = corpo.encontro.data.acoes.find((acao) => acao.tipo === "efeito_expirado");
    assert.ok(expirado, "a transição de rodada deve anexar o evento de expiração");
    assert.equal(expirado?.effectId, effectId);
    assert.equal(expirado?.rodada, 2);

    const linhas = db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.encounterId, encontro.id)).all();
    assert.equal(linhas.length, 2);
    for (const linha of linhas) {
      assert.equal(linha.payloadHash,
        createHash("sha256").update(JSON.stringify(linha.payload)).digest("hex"));
    }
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
});
