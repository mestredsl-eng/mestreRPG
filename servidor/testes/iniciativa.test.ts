import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calcularIniciativa } from "../src/lib/iniciativa.js";
import { npcFichaVisivel } from "../src/lib/npc-visibility.js";
import {
  lerCursorSimulacaoNpc,
  lerNpcSimBudget,
  salvarCursorSimulacaoNpc,
} from "../src/lib/npc-simulacao.js";

describe("calcularIniciativa", () => {
  it("rola a quantidade configurada de d20 e ordena pela soma", () => {
    const valores = [10, 4, 10, 5, 20, 1];
    let chamadas = 0;
    const resultados = calcularIniciativa([
      { atorId: "jogador-b", nome: "Bia" },
      { atorId: "jogador-a", nome: "Ana" },
      { atorId: "npc:1", nome: "Oponente" },
    ], 2, (quantidade) => Array.from({ length: quantidade }, () => valores[chamadas++]));

    assert.equal(chamadas, 6);
    assert.deepEqual(resultados.map((r) => [r.atorId, r.total]), [
      ["npc:1", 21], ["jogador-a", 15], ["jogador-b", 14],
    ]);
    assert.deepEqual(resultados[0].dados, [20, 1]);
  });

  it("desempata por nome sem diferenciar caixa ou acentos", () => {
    const resultados = calcularIniciativa([
      { atorId: "z", nome: "Zelda" },
      { atorId: "b", nome: "Bia" },
      { atorId: "a", nome: "Álvaro" },
    ], 1, (quantidade) => Array.from({ length: quantidade }, () => 10));

    assert.deepEqual(resultados.map((r) => r.atorId), ["a", "b", "z"]);
  });

  it("rejeita quantidade de dados fora do limite", () => {
    assert.throws(() => calcularIniciativa([], 0, () => []), RangeError);
    assert.throws(() => calcularIniciativa([], 11, () => []), RangeError);
  });
});

describe("npcFichaVisivel", () => {
  it("só libera NPC com metadado explicitamente verdadeiro", () => {
    assert.equal(npcFichaVisivel({ __npcVisivel: { visivel: true } }), true);
    assert.equal(npcFichaVisivel({ __npcVisivel: { visivel: false } }), false);
    assert.equal(npcFichaVisivel({}), false);
    assert.equal(npcFichaVisivel(null), false);
  });
});

describe("N-VIVO-1 — configuração e cursor do simulador", () => {
  it("usa o orçamento padrão para valores ausentes ou inválidos", () => {
    for (const valor of [undefined, null, "32", Number.NaN, Number.POSITIVE_INFINITY, [], {}]) {
      assert.equal(lerNpcSimBudget({ npcSimBudget: valor }), 32);
    }
    assert.equal(lerNpcSimBudget(null), 32);
    assert.equal(lerNpcSimBudget([]), 32);
  });

  it("normaliza orçamento inteiro e limita os extremos", () => {
    assert.equal(lerNpcSimBudget({ npcSimBudget: 3.9 }), 3);
    assert.equal(lerNpcSimBudget({ npcSimBudget: 0 }), 1);
    assert.equal(lerNpcSimBudget({ npcSimBudget: -100 }), 1);
    assert.equal(lerNpcSimBudget({ npcSimBudget: 999 }), 256);
  });

  it("lê cursor malformado com defaults seguros", () => {
    assert.deepEqual(lerCursorSimulacaoNpc({ npcSimulacao: {
      cursorCharacterId: 42,
      processadosNoAvanco: "10",
      ultimoAvancoEm: null,
      ultimoErroSimulacao: false,
    } }), {
      cursorCharacterId: null,
      processadosNoAvanco: 0,
      ultimoAvancoEm: null,
      ultimoErroSimulacao: null,
    });
  });

  it("preserva settings alheios ao salvar o cursor e não muta a origem", () => {
    const original = {
      npcSimBudget: 12,
      tema: "gótico",
      outroModulo: { ativo: true },
      npcSimulacao: { cursorCharacterId: "antigo" },
    };
    const cursor = {
      cursorCharacterId: "char-42",
      processadosNoAvanco: 7,
      ultimoAvancoEm: 123456,
      ultimoErroSimulacao: null,
    };

    const salvo = salvarCursorSimulacaoNpc(original, cursor);

    assert.deepEqual(salvo, {
      npcSimBudget: 12,
      tema: "gótico",
      outroModulo: { ativo: true },
      npcSimulacao: cursor,
    });
    assert.deepEqual(original.npcSimulacao, { cursorCharacterId: "antigo" });
    assert.equal(salvo.npcSimBudget, original.npcSimBudget);
    assert.notEqual(salvo, original);
  });
});
