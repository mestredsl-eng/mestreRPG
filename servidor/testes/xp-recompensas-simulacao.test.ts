import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CALIBRACAO_INICIAL_XP_RECOMPENSA,
  calcularRecompensaXp,
  type ContribuicaoXpPersonagem,
} from "../src/lib/xp-recompensas.js";

/**
 * Harness de simulação N-XP-3.
 *
 * Não cria campanhas, encontros, XP, ledger ou audit_logs: executa somente
 * o motor puro de cálculo sobre cenários determinísticos. O objetivo é
 * detectar distribuição inválida e regressões matemáticas, não declarar
 * que a calibração foi aprovada pelo Dono/Mestre.
 */
function contribuicao(
  membershipId: string,
  characterId: string,
  indice: number,
): ContribuicaoXpPersonagem {
  return {
    membershipId,
    characterId,
    primeiraParticipacaoEm: new Date(Date.UTC(2026, 11, 22, 12, indice)).toISOString(),
    valores: {
      quantidade: 1 + indice * 3,
      impactoTatico: indice % 2 === 0 ? indice * 5 : indice * 2,
      objetivos: indice % 3,
      momentoCritico: indice % 4 === 0 ? 1 : 0,
      controle: indice % 3 === 0 ? 1 : 0,
      suporte: indice % 2,
      resultadoColetivo: 0,
    },
  };
}

function simular(
  tier: "boss" | "mvp" | "deus",
  participantes: number,
  dificuldade: number[],
  risco: number[],
) {
  const fatoresRodada = dificuldade.map((valor, indice) => ({
    rodada: indice + 1,
    dificuldade: valor,
    risco: risco[indice]!,
  }));
  const contribuicoes = Array.from({ length: participantes }, (_, indice) =>
    contribuicao("membership-" + indice, "character-" + indice, indice));
  return calcularRecompensaXp({
    tier,
    configuracao: CALIBRACAO_INICIAL_XP_RECOMPENSA,
    fatoresRodada,
    contribuicoes,
  });
}

describe("N-XP-3 — simulações determinísticas de distribuição", () => {
  it("fecha o total e garante o piso para Boss/MVP/DEUS com 1, 2, 4, 6 e 8 participantes", () => {
    for (const tier of ["boss", "mvp", "deus"] as const) {
      for (const quantidade of [1, 2, 4, 6, 8]) {
        const resultado = simular(
          tier,
          quantidade,
          [0.5, 1, 1.5, 2],
          [2, 1.5, 1, 0.75],
        );
        assert.equal(
          resultado.parcelas.reduce((total, parcela) => total + parcela.quantidade, 0),
          resultado.totalXp,
          tier + "/" + quantidade + ": soma distribuída precisa fechar o total",
        );
        assert.equal(resultado.parcelas.length, quantidade);
        assert.ok(resultado.parcelas.every((parcela) => parcela.quantidade >= 1));
      }
    }
  });

  it("é determinística para a mesma entrada e não depende de estado persistente", () => {
    const primeira = simular("mvp", 6, [0.75, 1, 1.25], [1.5, 1, 0.5]);
    const segunda = simular("mvp", 6, [0.75, 1, 1.25], [1.5, 1, 0.5]);
    assert.deepEqual(segunda, primeira);
  });

  it("cobre cenários de risco/dificuldade baixos, neutros e altos", () => {
    const cenarios = [
      { dificuldade: [0.5, 0.75], risco: [0.5, 0.75] },
      { dificuldade: [1, 1], risco: [1, 1] },
      { dificuldade: [1.5, 2], risco: [1.5, 2] },
    ];
    for (const cenario of cenarios) {
      const resultado = simular("boss", 4, cenario.dificuldade, cenario.risco);
      assert.ok(Number.isSafeInteger(resultado.totalXp));
      assert.ok(resultado.totalXp > 0);
      assert.equal(
        resultado.parcelas.reduce((total, parcela) => total + parcela.quantidade, 0),
        resultado.totalXp,
      );
    }
  });

  it("seleciona uma única ficha por membership e não soma fichas alternativas", () => {
    const entradas = [
      contribuicao("membership-dupla", "ficha-fraca", 0),
      contribuicao("membership-dupla", "ficha-forte", 4),
      contribuicao("membership-unica", "ficha-outro", 2),
    ];
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao: CALIBRACAO_INICIAL_XP_RECOMPENSA,
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: entradas,
    });
    assert.equal(resultado.parcelas.length, 2);
    assert.ok(resultado.parcelas.some((parcela) => parcela.characterId === "ficha-forte"));
    assert.ok(!resultado.parcelas.some((parcela) => parcela.characterId === "ficha-fraca"));
    assert.equal(resultado.personagensDescartadosPorMembership.length, 1);
  });

  it("não gera XP nem remove participantes quando o total não cobre o piso mínimo", () => {
    assert.throws(() => calcularRecompensaXp({
      tier: "boss",
      configuracao: {
        ...CALIBRACAO_INICIAL_XP_RECOMPENSA,
        // Base 2 × dificuldade 0,5 × risco 0,5 = 0,5; round gera 1 XP,
        // abaixo das 2 parcelas mínimas, exercitando o erro específico do piso.
        bases: { boss: 2, mvp: 2, deus: 3 },
      },
      fatoresRodada: [{ rodada: 1, dificuldade: 0.5, risco: 0.5 }],
      contribuicoes: [
        contribuicao("membership-a", "character-a", 0),
        contribuicao("membership-b", "character-b", 1),
      ],
    }), (erro: unknown) => erro instanceof Error
      && "codigo" in erro
      && erro.codigo === "total_insuficiente_contribuicao_minima");
  });
});
