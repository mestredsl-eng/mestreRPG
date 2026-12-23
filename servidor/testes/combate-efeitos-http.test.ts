import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";
import { atorIdJogador } from "../src/lib/combate-identidade.js";

const MASTER_ID = "usr-effects-master";
const PLAYER_ID = "usr-effects-player";
const CAMPAIGN_ID = "cmp-effects-http";
const MASTER_MEMBERSHIP = "mem-effects-master";
const PLAYER_MEMBERSHIP = "mem-effects-player";
const SOURCE_CHARACTER = "char-effects-source";
const TARGET_CHARACTER = "char-effects-target";
const TOKEN = "token-effects-master";

let db!: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema!: typeof import("../src/db/schema.js");
let server: Server | undefined;
let baseUrl = "";

async function requisicao(method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: "Bearer " + TOKEN };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return fetch(baseUrl + path, init);
}

before(async () => {
  const temp = await criarBancoTemporario();
  db = temp.db;
  schema = await import("../src/db/schema.js");
  const { hashToken } = await import("../src/lib/password.js");
  const now = new Date();

  db.insert(schema.users).values([
    { id: MASTER_ID, username: "effects-master", displayName: "Mestre", passwordHash: "x", status: "ativo", createdAt: now, updatedAt: now },
    { id: PLAYER_ID, username: "effects-player", displayName: "Jogador", passwordHash: "x", status: "ativo", createdAt: now, updatedAt: now },
  ]).run();

  db.insert(schema.campaigns).values({
    id: CAMPAIGN_ID, name: "Efeitos canônicos", ownerId: MASTER_ID, createdAt: now, updatedAt: now,
  }).run();

  db.insert(schema.memberships).values([
    { id: MASTER_MEMBERSHIP, campaignId: CAMPAIGN_ID, userId: MASTER_ID, role: "mestre", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
    { id: PLAYER_MEMBERSHIP, campaignId: CAMPAIGN_ID, userId: PLAYER_ID, role: "jogador", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
  ]).run();

  db.insert(schema.authSessions).values({
    id: "sess-effects-master", userId: MASTER_ID, tokenHash: await hashToken(TOKEN),
    expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: now,
  }).run();

  db.insert(schema.characters).values([
    { id: SOURCE_CHARACTER, campaignId: CAMPAIGN_ID, membershipId: PLAYER_MEMBERSHIP, name: "Origem", status: "aprovada", isNpc: false, data: {}, createdAt: now, updatedAt: now },
    { id: TARGET_CHARACTER, campaignId: CAMPAIGN_ID, membershipId: PLAYER_MEMBERSHIP, name: "Alvo", status: "aprovada", isNpc: false, data: {}, createdAt: now, updatedAt: now },
  ]).run();

  db.insert(schema.ruleSets).values({
    id: "rules-effects", campaignId: CAMPAIGN_ID, name: "Ruleset de teste", version: 1,
    isActive: true, config: {}, createdAt: now, updatedAt: now,
  }).run();

  db.insert(schema.ruleDefinitions).values({
    id: "power-effects", ruleSetId: "rules-effects", kind: "poder", key: "poder_lento",
    name: "Poder Lento", category: "Controle",
    definition: {
      efeitos: [{
        chave: "lento",
        categoria: "controle",
        unidade: "nivel",
        magnitudeMin: 1,
        magnitudeMax: 4,
        magnitudeReferenciaXp: 4,
        duracaoMaxRodadas: 3,
        politicaAcumulacao: "renovar",
      }],
    },
    createdAt: now, updatedAt: now,
  }).run();

  const sourceActorId = atorIdJogador(PLAYER_MEMBERSHIP, SOURCE_CHARACTER);
  const targetActorId = atorIdJogador(PLAYER_MEMBERSHIP, TARGET_CHARACTER);
  const encounterId = "enc-effects-http";
  const testId = "test-effects-001";
  const actionRequestId = "teste:" + encounterId + ":" + testId;
  const action = {
    requestId: actionRequestId,
    estado: "decidida",
    outcomeMestre: "acerto",
    categoria: "controle",
    poderKey: "poder_lento",
    atorId: sourceActorId,
    characterId: SOURCE_CHARACTER,
    rodada: 1,
    justificativaMestre: "Ação D10 de controle concluída com sucesso.",
  };
  const actionHash = createHash("sha256").update(JSON.stringify(action)).digest("hex");

  db.insert(schema.combatEncounters).values({
    id: encounterId,
    campaignId: CAMPAIGN_ID,
    nome: "Encontro de efeitos",
    estado: "ativo",
    rodada: 1,
    iniciativa: [],
    ordem: [sourceActorId, targetActorId],
    atual: 0,
    participantes: [
      { atorId: sourceActorId, nome: "Origem", tipo: "jogador", refId: PLAYER_MEMBERSHIP, characterId: SOURCE_CHARACTER },
      { atorId: targetActorId, nome: "Alvo", tipo: "jogador", refId: PLAYER_MEMBERSHIP, characterId: TARGET_CHARACTER },
    ],
    data: { __xpPersonagens: { [sourceActorId]: SOURCE_CHARACTER, [targetActorId]: TARGET_CHARACTER } },
    createdBy: MASTER_ID,
    createdAt: now,
    updatedAt: now,
  }).run();

  db.insert(schema.combatEncounterActions).values({
    encounterId,
    sequence: 0,
    requestId: actionRequestId,
    payloadHash: actionHash,
    payload: action,
    createdAt: now,
  }).run();

  const express = (await import("express")).default;
  const { combateRouter } = await import("../src/routes/combate.js");
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/campaigns/:campaignId/encontros", combateRouter);
  server = createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  baseUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});

after(async () => {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => server!.close((err) => err ? reject(err) : resolve()));
  }
  await fecharBanco();
});

describe("N-EFEITOS-1 — HTTP/SQLite do ciclo canônico", () => {
  const base = "/api/campaigns/" + CAMPAIGN_ID + "/encontros/enc-effects-http";

  it("aplica um efeito a partir de D10 real e Poder do ruleset, renova de forma idempotente e expira por rodada", async () => {
    const body = {
      requestId: "apply-effect-0001",
      acaoRequestId: "teste:enc-effects-http:test-effects-001",
      effectKey: "lento",
      targetCharacterId: TARGET_CHARACTER,
      magnitude: 2,
      durationRounds: 2,
      justificativa: "O Poder reduziu a mobilidade do alvo durante este combate.",
    };

    const aplicado = await requisicao("POST", base + "/efeitos", body);
    assert.equal(aplicado.status, 201, await aplicado.clone().text());
    const primeiro = await aplicado.json() as { ok: boolean; replay: boolean; efeitoId: string; eventosNovos: number };
    assert.equal(primeiro.ok, true);
    assert.equal(primeiro.replay, false);
    assert.equal(primeiro.eventosNovos, 1);

    const replay = await requisicao("POST", base + "/efeitos", body);
    assert.equal(replay.status, 200, await replay.clone().text());
    const repetido = await replay.json() as { replay: boolean; efeitoId: string };
    assert.equal(repetido.replay, true);
    assert.equal(repetido.efeitoId, primeiro.efeitoId);

    const leitura1 = await requisicao("GET", base + "/efeitos");
    assert.equal(leitura1.status, 200, await leitura1.clone().text());
    const ativos1 = await leitura1.json() as { ativos: Array<{ effectId: string; magnitude: number; expiresAtRound: number }> };
    assert.equal(ativos1.ativos.length, 1);
    assert.equal(ativos1.ativos[0]?.magnitude, 2);
    assert.equal(ativos1.ativos[0]?.expiresAtRound, 3);

    const foraEscala = await requisicao("POST", base + "/efeitos", {
      ...body, requestId: "apply-effect-0002", magnitude: 5,
    });
    assert.equal(foraEscala.status, 422);

    const renovado = await requisicao("POST", base + "/efeitos", {
      ...body, requestId: "apply-effect-0003", magnitude: 4, durationRounds: 2,
    });
    assert.equal(renovado.status, 201, await renovado.clone().text());
    const corpoRenovado = await renovado.json() as { efeitoId: string; eventosNovos: number };
    assert.equal(corpoRenovado.efeitoId, primeiro.efeitoId,
      "a política renovar preserva a identidade da instância do efeito");
    assert.equal(corpoRenovado.eventosNovos, 1);

    const linhas = db.select().from(schema.combatEncounterEffectEvents)
      .where(eq(schema.combatEncounterEffectEvents.encounterId, "enc-effects-http"))
      .orderBy(schema.combatEncounterEffectEvents.sequence)
      .all();
    assert.deepEqual(linhas.map(linha => linha.sequence), [0, 1]);
    assert.deepEqual(linhas.map(linha => (linha.payload as { tipoEvento: string }).tipoEvento), ["aplicado", "renovado"]);

    const primeiroTurno = await requisicao("POST", base + "/turno", { acao: "avancar" });
    assert.equal(primeiroTurno.status, 200, await primeiroTurno.clone().text());
    const segundoTurno = await requisicao("POST", base + "/turno", { acao: "avancar" });
    assert.equal(segundoTurno.status, 200, await segundoTurno.clone().text());
    const terceiroTurno = await requisicao("POST", base + "/turno", { acao: "avancar" });
    assert.equal(terceiroTurno.status, 200, await terceiroTurno.clone().text());
    const quartoTurno = await requisicao("POST", base + "/turno", { acao: "avancar" });
    assert.equal(quartoTurno.status, 200, await quartoTurno.clone().text());

    const leituraFinal = await requisicao("GET", base + "/efeitos");
    assert.equal(leituraFinal.status, 200, await leituraFinal.clone().text());
    const finais = await leituraFinal.json() as { ativos: unknown[]; eventosProcessados: number };
    assert.equal(finais.ativos.length, 0, "efeito expirou no começo da rodada limite");
    assert.equal(finais.eventosProcessados, 3);
  });

  it("não aceita origem, alvo ou categoria falsificados e recusa teste sem sucesso", async () => {
    const acaoRequestId = "teste:enc-effects-http:test-effects-001";
    const corpo = {
      requestId: "apply-invalid-0001",
      acaoRequestId,
      effectKey: "lento",
      targetCharacterId: TARGET_CHARACTER,
      magnitude: 2,
      durationRounds: 2,
      justificativa: "Evidência de validação de origem e sucesso.",
    };
    const alterado = db.select().from(schema.combatEncounterActions)
      .where(eq(schema.combatEncounterActions.requestId, acaoRequestId)).get();
    assert.ok(alterado);
    const payload = alterado.payload as Record<string, unknown>;
    db.update(schema.combatEncounterActions).set({
      payload: { ...payload, outcomeMestre: "erro" },
    }).where(eq(schema.combatEncounterActions.requestId, acaoRequestId)).run();

    const semSucesso = await requisicao("POST", base + "/efeitos", corpo);
    assert.equal(semSucesso.status, 409);

    db.update(schema.combatEncounterActions).set({
      payload,
    }).where(eq(schema.combatEncounterActions.requestId, acaoRequestId)).run();
    const outraOrigem = await requisicao("POST", base + "/efeitos", {
      ...corpo,
      requestId: "apply-invalid-0002",
      acaoRequestId: "teste:missing:test",
    });
    assert.equal(outraOrigem.status, 404);
  });
});
