import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import {
  calcularExposicaoEfeitos,
  efeitosQueDevemExpirar,
  reproduzirLinhaTemporalEfeitos,
  type EventoEfeitoCombate,
  type LinhaEventoEfeitoPersistida,
} from "../src/lib/xp-efeitos.js";

function linha(sequence: number, payload: EventoEfeitoCombate): LinhaEventoEfeitoPersistida {
  const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return { sequence, requestId: payload.requestId, payloadHash, payload };
}

function aplicado(overrides: Partial<Extract<EventoEfeitoCombate, { tipoEvento: "aplicado" }>> = {}) {
  return {
    tipoEvento: "aplicado" as const,
    requestId: "request-apply-1",
    effectId: "effect-1",
    effectKey: "lento",
    categoria: "controle" as const,
    unidade: "nivel",
    magnitude: 2,
    magnitudeReferenciaXp: 4,
    encontroId: "encounter-1",
    sourceActorId: "actor-source",
    sourceCharacterId: "character-source",
    sourceActionRequestId: "action-1",
    sourceRuleKey: "poder_lento",
    targetCharacterId: "character-target",
    rodada: 1,
    expiresAtRound: 3,
    politicaAcumulacao: "renovar" as const,
    justificativa: "O Poder foi aplicado com sucesso.",
    ...overrides,
  };
}

describe("N-EFEITOS-1 — linha temporal canônica de efeitos", () => {
  it("reproduz aplicação e exposição de magnitude/duração somente dentro da janela real", () => {
    const replay = reproduzirLinhaTemporalEfeitos([linha(0, aplicado())], "encounter-1");
    assert.equal(replay.completo, true);
    assert.equal(replay.ativos.length, 1);
    assert.deepEqual(calcularExposicaoEfeitos(replay, 2), [{
      characterId: "character-target",
      categoria: "controle",
      exposicao: 1,
      alvosDistintos: 1,
    }]);
  });

  it("renovação fecha o intervalo anterior e abre nova magnitude sem contar duas vezes", () => {
    const renovar: EventoEfeitoCombate = {
      tipoEvento: "renovado",
      requestId: "request-refresh-1",
      effectId: "effect-1",
      rodada: 2,
      expiresAtRound: 4,
      magnitude: 4,
      justificativa: "O Mestre renovou o efeito.",
    };
    const replay = reproduzirLinhaTemporalEfeitos([
      linha(0, aplicado()),
      linha(1, renovar),
    ], "encounter-1");
    assert.equal(replay.completo, true);
    assert.equal(replay.intervalos.length, 1);
    assert.equal(replay.ativos[0]?.rodadaUltimaRenovacao, 2);
    assert.equal(calcularExposicaoEfeitos(replay, 3)[0]?.exposicao, 2.5);
  });

  it("remove, expira ou registra resistência sem deixar efeito ativo", () => {
    for (const tipoEvento of ["removido", "expirado", "resistido"] as const) {
      const encerramento: EventoEfeitoCombate = {
        tipoEvento,
        requestId: "request-end-" + tipoEvento,
        effectId: "effect-1",
        rodada: 2,
        justificativa: "Estado final confirmado pelo Mestre.",
      };
      const replay = reproduzirLinhaTemporalEfeitos([
        linha(0, aplicado()),
        linha(1, encerramento),
      ], "encounter-1");
      assert.equal(replay.completo, true, tipoEvento);
      assert.equal(replay.ativos.length, 0, tipoEvento);
      assert.equal(calcularExposicaoEfeitos(replay, 5)[0]?.exposicao, 0.5, tipoEvento);
    }
  });

  it("gera expiração determinística no início da rodada limite e não depende do cliente", () => {
    const replay = reproduzirLinhaTemporalEfeitos([linha(0, aplicado())], "encounter-1");
    const expiracoes = efeitosQueDevemExpirar(replay.ativos, 3);
    assert.equal(expiracoes.length, 1);
    assert.deepEqual(expiracoes[0], {
      tipoEvento: "expirado",
      requestId: "efeito:expirar:effect-1:3",
      effectId: "effect-1",
      rodada: 3,
      justificativa: "Expiração determinística ao iniciar a rodada 3",
    });
    assert.equal(efeitosQueDevemExpirar(replay.ativos, 2).length, 0);
  });

  it("agrega cada categoria por alvo e mantém unidades diferentes normalizadas por seu próprio template", () => {
    const segundo = aplicado({
      requestId: "request-apply-2",
      effectId: "effect-2",
      effectKey: "escudo",
      categoria: "suporte",
      unidade: "pontos",
      magnitude: 5,
      magnitudeReferenciaXp: 10,
      targetCharacterId: "character-other",
    });
    const replay = reproduzirLinhaTemporalEfeitos([
      linha(0, aplicado()),
      linha(1, segundo),
    ], "encounter-1");
    assert.equal(replay.completo, true);
    const exposicao = calcularExposicaoEfeitos(replay, 2);
    assert.equal(exposicao.length, 2);
    assert.deepEqual(exposicao.map(x => [x.characterId, x.categoria, x.exposicao]), [
      ["character-other", "suporte", 1],
      ["character-target", "controle", 1],
    ]);
  });

  it("bloqueia buraco na sequência, requestId repetido, hash inválido e encontro divergente", () => {
    const base = linha(0, aplicado());
    assert.equal(reproduzirLinhaTemporalEfeitos([{ ...base, sequence: 2 }], "encounter-1").completo, false);
    assert.equal(reproduzirLinhaTemporalEfeitos([
      base,
      { ...linha(1, { ...aplicado(), requestId: base.requestId, effectId: "effect-2" }), sequence: 1 },
    ], "encounter-1").completo, false);
    assert.equal(reproduzirLinhaTemporalEfeitos([
      { ...base, payloadHash: "0".repeat(64) },
    ], "encounter-1").completo, false);
    assert.equal(reproduzirLinhaTemporalEfeitos([
      linha(0, aplicado({ encontroId: "other-encounter" })),
    ], "encounter-1").completo, false);
  });

  it("bloqueia transição sem efeito ativo e renovação inválida", () => {
    const removeSemApply: EventoEfeitoCombate = {
      tipoEvento: "removido",
      requestId: "request-orphan-remove",
      effectId: "missing-effect",
      rodada: 1,
      justificativa: "Tentativa inválida.",
    };
    const renovaSemExpiracao: EventoEfeitoCombate = {
      tipoEvento: "renovado",
      requestId: "request-bad-refresh",
      effectId: "effect-1",
      rodada: 2,
      expiresAtRound: 2,
      magnitude: 2,
      justificativa: "Duração inválida.",
    };
    assert.equal(reproduzirLinhaTemporalEfeitos([linha(0, removeSemApply)], "encounter-1").completo, false);
    assert.equal(reproduzirLinhaTemporalEfeitos([
      linha(0, aplicado()), linha(1, renovaSemExpiracao),
    ], "encounter-1").completo, false);
  });
});
