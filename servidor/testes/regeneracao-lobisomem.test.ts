import assert from "node:assert/strict";
import test from "node:test";
import { aplicarRegeneracaoLobisomem } from "../src/lib/regeneracao-lobisomem.js";

const estado = (atual: number) => ({ atual, historico: [] });

test("Lobisomem recupera uma rolagem D4 por hora completa", () => {
  const r = aplicarRegeneracaoLobisomem(estado(10), 30, 3, () => 3, "2026-12-06T12:00:00.000Z");
  assert.equal(r.estado.atual, 19);
  assert.equal(r.curado, 9);
  assert.deepEqual(r.rolagens, [3, 3, 3]);
  assert.equal(r.estado.historico.length, 1);
  assert.equal(r.estado.historico[0]?.quantidade, 9);
  assert.match(r.estado.historico[0]?.motivo ?? "", /\/1D4 por hora\): 3 \\\+ 3 \\\+ 3\//);
  assert.equal(r.estado.historico[0]?.tipo, "recuperacao");
});

test("regeneração para no HP máximo e não rola horas excedentes", () => {
  let chamadas = 0;
  const r = aplicarRegeneracaoLobisomem(estado(18), 20, 8, () => { chamadas++; return 4; });
  assert.equal(r.estado.atual, 20);
  assert.equal(r.curado, 2);
  assert.deepEqual(r.rolagens, [4]);
  assert.equal(chamadas, 1);
});

test("não regenera HP cheio, HP zero ou períodos sem hora completa", () => {
  let chamadas = 0;
  const dado = () => { chamadas++; return 4; };
  assert.equal(aplicarRegeneracaoLobisomem(estado(20), 20, 5, dado).curado, 0);
  assert.equal(aplicarRegeneracaoLobisomem(estado(0), 20, 5, dado).curado, 0);
  assert.equal(aplicarRegeneracaoLobisomem(estado(10), 20, 0, dado).curado, 0);
  assert.equal(chamadas, 0);
});

test("não ultrapassa o máximo mesmo quando a soma dos D4 excede o HP faltante", () => {
  const r = aplicarRegeneracaoLobisomem(estado(17), 20, 3, () => 4);
  assert.equal(r.estado.atual, 20);
  assert.equal(r.curado, 3);
  assert.equal(r.rolagens.length, 1);
});

test("rejeita resultado fora do intervalo de um D4", () => {
  assert.throws(
    () => aplicarRegeneracaoLobisomem(estado(10), 20, 1, () => 5),
    /rolagem_d4_invalida/,
  );
});
