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

test("nova declaração substitui só o mesmo par e descarta rodadas antigas", () => {
  const resultado = atualizarCenasAtivas([
    { rodada: 2, atacanteAtorId: "a", alvoAtorId: "b", motivo: "antiga" },
    { rodada: 3, atacanteAtorId: "a", alvoAtorId: "b", motivo: "anterior" },
    { rodada: 3, atacanteAtorId: "c", alvoAtorId: "d", motivo: "outra decisão" },
  ], {
    rodada: 3, atacanteAtorId: "a", alvoAtorId: "b", motivo: "substituta",
  });

  assert.deepEqual(resultado.map((x) => x.motivo), ["outra decisão", "substituta"]);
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
