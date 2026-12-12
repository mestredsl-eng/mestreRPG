import assert from "node:assert/strict";
import test from "node:test";
import { ordenarPublicacoesPorDependencia } from "../src/lib/ordenar-publicacoes.js";

test("restauro insere a publicação original antes das retificações em cadeia", () => {
  const dados = [
    { id: "retificacao-2", corrigePublicacaoId: "retificacao-1" },
    { id: "independente", corrigePublicacaoId: null },
    { id: "retificacao-1", corrigePublicacaoId: "original" },
    { id: "original", corrigePublicacaoId: null },
  ];
  const ordenadas = ordenarPublicacoesPorDependencia(dados);
  const indice = new Map(ordenadas.map((item, i) => [item.id, i]));
  assert.ok(indice.get("original")! < indice.get("retificacao-1")!);
  assert.ok(indice.get("retificacao-1")! < indice.get("retificacao-2")!);
  assert.equal(ordenadas.length, dados.length);
});

test("restauro rejeita uma cadeia de retificações cíclica", () => {
  assert.throws(() => ordenarPublicacoesPorDependencia([
    { id: "a", corrigePublicacaoId: "b" },
    { id: "b", corrigePublicacaoId: "a" },
  ]), /ciclo na cadeia de retificações/);
});
