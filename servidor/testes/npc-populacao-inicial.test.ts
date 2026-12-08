import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  lerPopulacaoInicialNpc,
  populacaoInicialNpcSchema,
  salvarPopulacaoInicialNpc,
  totalPopulacaoInicialNpc,
} from "../src/lib/npc-populacao-inicial.js";

describe("N2a — configuração inicial da população NPC", () => {
  it("aceita contagens inteiras não negativas para as quatro espécies", () => {
    const valor = { H: 40, MH: 10, V: 5, L: 3 };
    assert.deepEqual(populacaoInicialNpcSchema.parse(valor), valor);
    assert.equal(totalPopulacaoInicialNpc(valor), 58);
  });

  it("aceita zero como decisão explícita e não inventa espécies", () => {
    const valor = { H: 0, MH: 0, V: 0, L: 0 };
    assert.deepEqual(populacaoInicialNpcSchema.parse(valor), valor);
  });

  it("rejeita contagem negativa, fracionária, ausente ou chave extra", () => {
    assert.equal(populacaoInicialNpcSchema.safeParse({ H: -1, MH: 0, V: 0, L: 0 }).success, false);
    assert.equal(populacaoInicialNpcSchema.safeParse({ H: 1.5, MH: 0, V: 0, L: 0 }).success, false);
    assert.equal(populacaoInicialNpcSchema.safeParse({ H: 1, MH: 0, V: 0 }).success, false);
    assert.equal(populacaoInicialNpcSchema.safeParse({ H: 1, MH: 0, V: 0, L: 0, extra: 2 }).success, false);
  });

  it("distingue configuração ausente de objeto inválido", () => {
    assert.equal(lerPopulacaoInicialNpc({ outras: true }), null);
    assert.equal(lerPopulacaoInicialNpc({ npcPopulacaoInicial: { H: -1, MH: 0, V: 0, L: 0 } }), null);
  });

  it("preserva configurações irmãs ao gravar e permite round-trip", () => {
    const settings = { regras: { relogio: "gótico" }, opcaoLegada: 7 };
    const valor = { H: 36, MH: 2, V: 1, L: 1 };
    const gravado = salvarPopulacaoInicialNpc(settings, valor);
    assert.deepEqual(gravado.regras, settings.regras);
    assert.equal(gravado.opcaoLegada, 7);
    assert.deepEqual(lerPopulacaoInicialNpc(gravado), valor);
    assert.deepEqual(settings, { regras: { relogio: "gótico" }, opcaoLegada: 7 });
  });
});
