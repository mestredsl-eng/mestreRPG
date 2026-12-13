import assert from "node:assert/strict";
import test from "node:test";
import { atualizarCenasAtivas, atualizarLogRequestsCena, limparCenasAtivasNaRerolagem } from "../src/lib/combate-cenas.js";

test("decisões de cena ativas não são truncadas pelo limite do log de requests", () => {
  const iniciais = Array.from({ length: 240 }, (_, i) => ({
    rodada: 3,
    atacanteAtorId: `ator-${i}`,
    alvoAtorId: "alvo-comum",
    motivo: `decisão-${i}`,
  }));
  const atualizadas = atualizarCenasAtivas(iniciais, {
    rodada: 3, atacanteAtorId: "ator-extra", alvoAtorId: "alvo-comum", motivo: "nova",
  });

  assert.equal(atualizadas.length, 241);
  assert.equal(atualizadas[0].motivo, "decisão-0");
  assert.equal(atualizadas.at(-1)?.motivo, "nova");
});

test("nova declaração substitui só o mesmo par na rodada e preserva cenas de rodadas anteriores", () => {
  const resultado = atualizarCenasAtivas([
    { rodada: 2, atacanteAtorId: "a", alvoAtorId: "b", motivo: "antiga" },
    { rodada: 3, atacanteAtorId: "a", alvoAtorId: "b", motivo: "anterior" },
    { rodada: 3, atacanteAtorId: "c", alvoAtorId: "d", motivo: "outra decisão" },
  ], {
    rodada: 3, atacanteAtorId: "a", alvoAtorId: "b", motivo: "substituta",
  });

  assert.deepEqual(resultado.map((x) => x.motivo), ["antiga", "outra decisão", "substituta"]);
});

test("log de requestId é limitado e mantém a declaração mais recente", () => {
  const log = Array.from({ length: 200 }, (_, i) => ({
    requestId: `req-${i}`, hash: `hash-${i}`,
  }));
  const atualizado = atualizarLogRequestsCena(log, { requestId: "req-final", hash: "novo" });

  assert.equal(atualizado.length, 200);
  assert.equal(atualizado[0].requestId, "req-1");
  assert.equal(atualizado.at(-1)?.requestId, "req-final");
});


test("log de rerrolagens reconhece requestId antigo depois de várias rerrolagens", () => {
  const primeira = atualizarLogRequestsCena([], { requestId: "reroll-1", hash: "hash-1" });
  const segunda = atualizarLogRequestsCena(primeira, { requestId: "reroll-2", hash: "hash-2" });
  const terceira = atualizarLogRequestsCena(segunda, { requestId: "reroll-3", hash: "hash-3" });

  assert.equal(terceira.find((item) => item.requestId === "reroll-1")?.hash, "hash-1");
  assert.equal(terceira.find((item) => item.requestId === "reroll-2")?.hash, "hash-2");
  assert.equal(terceira.find((item) => item.requestId === "reroll-3")?.hash, "hash-3");
});


test("rerolagem invalida cenas ativas sem apagar o log de idempotência", () => {
  const requests = [{ requestId: "request-cena-1", hash: "hash-cena-1" }];
  const estado = {
    cenasC4Ativas: [{ declaracaoId: "cena-antiga", rodada: 1, atacanteAtorId: "a", alvoAtorId: "b" }],
    cenasC4Requests: requests,
    outroEstado: "preservado",
  };

  const reiniciado = limparCenasAtivasNaRerolagem(estado);

  assert.deepEqual(reiniciado.cenasC4Ativas, []);
  assert.deepEqual(reiniciado.cenasC4Requests, requests);
  assert.equal(reiniciado.outroEstado, "preservado");
});


test("assinatura transportável de cena valida origem, encontro e conteúdo", async () => {
  const { assinarDeclaracaoCenaCombate, verificarDeclaracaoCenaCombate } =
    await import("../src/lib/assinatura-cena-combate.js");
  const chaveOrigem = Buffer.alloc(32, 0x31);
  const chaveDestino = Buffer.alloc(32, 0x72);
  const declaracao = {
    declaracaoId: "declaracao-1",
    campanhaIdOrigem: "campaign-1",
    cicloIniciativaId: "ciclo-1",
    linhaDeVisao: false,
    cobertura: "total",
    ajusteDados: 0,
    motivo: "parede entre os participantes",
    atacanteAtorId: "ator-a",
    alvoAtorId: "ator-b",
    rodada: 2,
    atorId: "mestre-1",
    origem: "mestre",
  };
  const assinatura = assinarDeclaracaoCenaCombate(
    chaveOrigem, String(declaracao.campanhaIdOrigem), "encontro-1", declaracao,
  );
  const declaracaoTransportada = { ...declaracao, assinaturaProveniencia: assinatura };

  assert.equal(
    verificarDeclaracaoCenaCombate(
      chaveOrigem, String(declaracao.campanhaIdOrigem), "encontro-1", declaracaoTransportada, assinatura,
    ),
    true,
  );
  // O ID da campanha destino pode mudar durante um import "nova".
  // A prova continua válida pela campanha de origem guardada e assinada.
  const campanhaDestinoRemapeada = "campaign-importada";
  assert.notEqual(campanhaDestinoRemapeada, declaracao.campanhaIdOrigem);
  assert.equal(
    verificarDeclaracaoCenaCombate(
      chaveOrigem, String(declaracao.campanhaIdOrigem), "encontro-1",
      declaracaoTransportada, assinatura,
    ),
    true,
  );
  // Outra instalação não ganha autoridade pelo conteúdo do pacote.
  assert.equal(
    verificarDeclaracaoCenaCombate(
      chaveDestino, String(declaracao.campanhaIdOrigem), "encontro-1",
      declaracaoTransportada, assinatura,
    ),
    false,
  );
  assert.equal(
    verificarDeclaracaoCenaCombate(
      chaveOrigem, "outra-campanha", "encontro-1", declaracaoTransportada, assinatura,
    ),
    false,
  );
  assert.equal(
    verificarDeclaracaoCenaCombate(
      chaveOrigem, "campaign-alterada", "encontro-1",
      { ...declaracaoTransportada, campanhaIdOrigem: "campaign-alterada" }, assinatura,
    ),
    false,
  );
  assert.equal(
    verificarDeclaracaoCenaCombate(chaveOrigem, String(declaracao.campanhaIdOrigem), "outro-encontro", declaracao, assinatura),
    false,
  );
  assert.equal(
    verificarDeclaracaoCenaCombate(
      chaveOrigem, String(declaracao.campanhaIdOrigem), "encontro-1",
      { ...declaracaoTransportada, linhaDeVisao: true }, assinatura,
    ),
    false,
  );
});
