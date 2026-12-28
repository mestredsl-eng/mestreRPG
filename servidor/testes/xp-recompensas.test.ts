import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CALIBRACAO_INICIAL_XP_RECOMPENSA,
  FATORES_RODADA_XP_PERMITIDOS,
  ErroCalculoXpRecompensa,
  calcularRecompensaXp,
  configuracaoXpRecompensaSchema,
  calcularIndicadoresAutomaticosXp,
} from "../src/lib/xp-recompensas.js";
import {
  CHAVE_EVIDENCIA_XP_IMPORTADA_NAO_VERIFICADA,
  evidenciaXpImportadaNaoVerificada,
  marcarEncontrosImportadosSemEvidenciaXpVerificavel,
} from "../src/lib/xp-recompensas-evidencia.js";

const configuracao = {
  versao: 1,
  pesos: {
    quantidade: 1,
    impactoTatico: 1,
    objetivos: 1,
    momentoCritico: 1,
    controle: 0,
    suporte: 0,
    resultadoColetivo: 1,
  },
  bases: { boss: 100, mvp: 150, deus: 250 },
  multiplicadores: { dificuldade: 1, risco: 1 },
  arredondamentoTotal: "round",
} as const;

const contribuicao = (
  membershipId: string,
  characterId: string,
  quantidade: number,
  primeiraParticipacaoEm: string,
) => ({
  membershipId,
  characterId,
  primeiraParticipacaoEm,
  valores: {
    quantidade,
    impactoTatico: 0,
    objetivos: 0,
    momentoCritico: 0,
    controle: 0,
    suporte: 0,
    resultadoColetivo: 0,
  },
});

describe("N-XP-1 — indicadores automáticos de contribuição", () => {
  it("inclui ações livres, objetivos, momentos críticos, Controle e Suporte em indicadores próprios", () => {
    assert.deepEqual(calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 1, defesasTentadas: 2, testesAcao: 3, acoesLivres: 4,
      movimentos: 5, danoAplicado: 6, danoAbsorvido: 7, curaAplicada: 8,
      objetivosAvancados: 2, objetivosConcluidos: 1, momentosCriticosConfirmados: 2,
      alvosControleConfirmados: 3, alvosSuporteConfirmados: 4,
    }), { quantidade: 15, impactoTatico: 21, objetivos: 3, momentoCritico: 2, controle: 3, suporte: 4, resultadoColetivo: 0 });
  });

  it("atribui vitória coletiva somente quando o servidor confirma a derrota definitiva", () => {
    const base = {
      ataquesRegistrados: 1, defesasTentadas: 0, testesAcao: 1, movimentos: 0,
      danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
    };
    assert.equal(calcularIndicadoresAutomaticosXp(base).resultadoColetivo, 0);
    assert.equal(calcularIndicadoresAutomaticosXp({
      ...base, resultadoColetivoConfirmado: false,
    }).resultadoColetivo, 0);
    assert.equal(calcularIndicadoresAutomaticosXp({
      ...base, resultadoColetivoConfirmado: true,
    }).resultadoColetivo, 10);
    assert.throws(() => calcularIndicadoresAutomaticosXp({
      ...base, resultadoColetivoConfirmado: "sim" as unknown as boolean,
    }), (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "evidencia_automatica_invalida");
  });

  it("usa apenas avanços/conclusões explicitamente confirmados para o critério Objetivos", () => {
    assert.deepEqual(calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0, defesasTentadas: 0, testesAcao: 2, movimentos: 0,
      danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
      objetivosAvancados: 1, objetivosConcluidos: 2,
    }), { quantidade: 2, impactoTatico: 0, objetivos: 3, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 });
  });

  it("mantém compatibilidade com métricas históricas sem contador de ações livres", () => {
    assert.deepEqual(calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 1, defesasTentadas: 0, testesAcao: 1,
      movimentos: 1, danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
    }), { quantidade: 3, impactoTatico: 0, objetivos: 0, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 });
  });
});

describe("N-XP-1 — proveniência da evidência de encontros importados", () => {
  it("preserva o histórico de backup externo, mas marca a evidência como não verificável", () => {
    const original = {
      id: "encontro-importado",
      data: {
        resolucoes: [{ requestId: "ataque-1" }],
        acoes: [{ requestId: "teste-1" }],
        xpRecompensa: { status: "pendente" },
      },
    };
    const [restaurado] = marcarEncontrosImportadosSemEvidenciaXpVerificavel([original], "externa");
    assert.ok(restaurado);
    assert.equal(evidenciaXpImportadaNaoVerificada(restaurado.data), true);
    assert.deepEqual((restaurado.data as Record<string, unknown>).resolucoes, original.data.resolucoes);
    assert.deepEqual((restaurado.data as Record<string, unknown>).acoes, original.data.acoes);
    assert.deepEqual((restaurado.data as Record<string, unknown>).xpRecompensa, original.data.xpRecompensa);
    assert.equal((original.data as Record<string, unknown>)[CHAVE_EVIDENCIA_XP_IMPORTADA_NAO_VERIFICADA], undefined,
      "a transformação não pode modificar o pacote original");
  });

  it("não altera a proveniência de snapshots internos de recuperação", () => {
    const original = {
      id: "encontro-interno",
      data: { resolucoes: [], __xpPersonagens: { jogador: "ficha" } },
    };
    const [restaurado] = marcarEncontrosImportadosSemEvidenciaXpVerificavel([original], "interna");
    assert.ok(restaurado);
    assert.equal(evidenciaXpImportadaNaoVerificada(restaurado.data), false);
    assert.deepEqual(restaurado.data, original.data);
  });

  it("marca dados nulos como não verificáveis sem inventar eventos", () => {
    const [restaurado] = marcarEncontrosImportadosSemEvidenciaXpVerificavel(
      [{ id: "encontro-sem-data", data: null }],
      "externa",
    );
    assert.ok(restaurado);
    assert.deepEqual(restaurado.data, {
      [CHAVE_EVIDENCIA_XP_IMPORTADA_NAO_VERIFICADA]: true,
    });
  });
});

describe("N-XP-1 — configuração e cálculo de recompensas", () => {
  it("publica uma calibração inicial explícita e válida", () => {
    assert.equal(configuracaoXpRecompensaSchema.safeParse(CALIBRACAO_INICIAL_XP_RECOMPENSA).success, true);
    assert.deepEqual(CALIBRACAO_INICIAL_XP_RECOMPENSA.pesos, {
      quantidade: 0.16, impactoTatico: 0.28, objetivos: 0.16,
      momentoCritico: 0.08, controle: 0.10, suporte: 0.10, resultadoColetivo: 0.12,
    });
    assert.deepEqual(CALIBRACAO_INICIAL_XP_RECOMPENSA.bases, { boss: 100, mvp: 150, deus: 250 });
    assert.deepEqual(FATORES_RODADA_XP_PERMITIDOS, [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
  });

  it("normaliza os seis indicadores automáticos e compara os sete critérios na escala 0–10", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao,
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        {
          membershipId: "m1", characterId: "c1", primeiraParticipacaoEm: "2026-12-19T10:00:00.000Z",
          valores: { quantidade: 10, impactoTatico: 50, objetivos: 5, momentoCritico: 2, controle: 3, suporte: 2, resultadoColetivo: 0 },
        },
        {
          membershipId: "m2", characterId: "c2", primeiraParticipacaoEm: "2026-12-19T10:01:00.000Z",
          valores: { quantidade: 5, impactoTatico: 25, objetivos: 0, momentoCritico: 1, controle: 1, suporte: 0, resultadoColetivo: 0 },
        },
      ],
    });
    assert.equal(resultado.parcelas[0].pontuacao, 8);
    assert.equal(resultado.parcelas[1].pontuacao, 3);
    assert.deepEqual(resultado.parcelas.map((p) => p.quantidade), [72, 28]);
    assert.equal(resultado.parcelas[0].valores.quantidade, 10);
    assert.equal(resultado.parcelas[1].valores.impactoTatico, 5);
    assert.equal(resultado.parcelas[0].valores.objetivos, 10,
      "eventos de objetivo confirmados são normalizados automaticamente");
    assert.equal(resultado.parcelas[1].valores.objetivos, 0);
    assert.equal(resultado.parcelas[0].valores.momentoCritico, 10);
    assert.equal(resultado.parcelas[1].valores.momentoCritico, 5);
    assert.equal(resultado.parcelas[0].valores.controle, 10);
    assert.ok(Math.abs(resultado.parcelas[1].valores.controle - (10 / 3)) < 1e-9);
    assert.equal(resultado.parcelas[0].valores.suporte, 10);
    assert.equal(resultado.parcelas[1].valores.suporte, 0);
  });

  it("rejeita fatores fora da escala calibrada e aceita os extremos", () => {
    for (const fator of [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
      assert.doesNotThrow(() => calcularRecompensaXp({
        tier: "boss", configuracao,
        fatoresRodada: [{ rodada: 1, dificuldade: fator, risco: 1 }],
        contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
      }));
    }
    for (const fator of [0.49, 0.6, 2.01, 3]) {
      assert.throws(() => calcularRecompensaXp({
        tier: "boss", configuracao,
        fatoresRodada: [{ rodada: 1, dificuldade: fator, risco: 1 }],
        contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
      }), (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "fator_rodada_invalido");
    }
  });

  it("deriva momentos críticos apenas de marcações confirmadas e justificadas", () => {
    assert.deepEqual(calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0, defesasTentadas: 0, testesAcao: 1, movimentos: 0,
      danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
      momentosCriticosConfirmados: 2,
    }), { quantidade: 1, impactoTatico: 0, objetivos: 0, momentoCritico: 2, controle: 0, suporte: 0, resultadoColetivo: 0 });
    assert.throws(() => calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0, defesasTentadas: 0, testesAcao: 0, movimentos: 0,
      danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
      momentosCriticosConfirmados: -1,
    }), (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "evidencia_automatica_invalida");
  });

  it("calcula o mínimo por tipo de ação, oportunidade consumida e recursos realmente gastos", () => {
    const evidencia = {
      tiposAcoes: {
        ataques: 0, defesas: 0, movimentos: 0, testesD10: 1,
        acoesLegitimas: 0, acoesGratuitasComImpacto: 0,
      },
      oportunidadesConsumidas: { acaoPrincipal: 1, reacao: 0, movimento: 0 },
      recursosGastos: { sangue: 2, municao: 0, poderes: 1 },
      unidades: 1,
    };
    const indicadores = calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0, defesasTentadas: 0, testesAcao: 1, movimentos: 0,
      danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
      sangueGasto: 2, municaoConsumida: 0, poderesUsados: 1,
      contribuicaoMinima: evidencia,
    });
    assert.equal(indicadores.quantidade, 1,
      "o D10 falho ainda tem uma unidade mínima porque consumiu a ação principal");
    assert.equal(indicadores.impactoTatico, 0,
      "gastar recurso não inventa dano, cura ou efeito tático");

    const acaoGratuitaComImpacto = calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0, defesasTentadas: 0, testesAcao: 0, acoesLivres: 1,
      movimentos: 0, danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
      contribuicaoMinima: {
        tiposAcoes: {
          ataques: 0, defesas: 0, movimentos: 0, testesD10: 0,
          acoesLegitimas: 0, acoesGratuitasComImpacto: 1,
        },
        oportunidadesConsumidas: { acaoPrincipal: 0, reacao: 0, movimento: 0 },
        recursosGastos: { sangue: 0, municao: 0, poderes: 0 },
        unidades: 1,
      },
    });
    assert.equal(acaoGratuitaComImpacto.quantidade, 1,
      "ação gratuita só recebe o mínimo quando o evento confirma impacto real");

    assert.throws(() => calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0, defesasTentadas: 0, testesAcao: 1, movimentos: 0,
      danoAplicado: 0, danoAbsorvido: 0, curaAplicada: 0,
      sangueGasto: 1, municaoConsumida: 0, poderesUsados: 1,
      contribuicaoMinima: evidencia,
    }), (e) => e instanceof ErroCalculoXpRecompensa
      && e.codigo === "contribuicao_minima_inconsistente",
    "o resumo precisa coincidir com os recursos efetivamente debitados");
  });

  it("deriva quantidade e impacto tático apenas de evidências persistidas", () => {
    assert.deepEqual(calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 2,
      defesasTentadas: 3,
      testesAcao: 2,
      movimentos: 4,
      danoAplicado: 18,
      danoAbsorvido: 5,
      curaAplicada: 7,
    }), {
      quantidade: 11,
      impactoTatico: 30,
      objetivos: 0,
      momentoCritico: 0,
      controle: 0,
      suporte: 0,
      resultadoColetivo: 0,
    });
  });

  it("não duplica esquiva contada dentro das defesas e rejeita métricas inválidas", () => {
    // A esquiva é subconjunto de defesasTentadas: não existe campo separado
    // somado ao indicador de quantidade.
    assert.deepEqual(calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0,
      defesasTentadas: 1,
      testesAcao: 0,
      movimentos: 0,
      danoAplicado: 0,
      danoAbsorvido: 0,
      curaAplicada: 0,
    }), { quantidade: 1, impactoTatico: 0, objetivos: 0, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 });
    assert.throws(() => calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: 0.5,
      defesasTentadas: 0,
      testesAcao: 0,
      movimentos: 0,
      danoAplicado: 0,
      danoAbsorvido: 0,
      curaAplicada: 0,
    }), (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "evidencia_automatica_invalida");
    assert.throws(() => calcularIndicadoresAutomaticosXp({
      ataquesRegistrados: Number.MAX_SAFE_INTEGER,
      defesasTentadas: 1,
      testesAcao: 0,
      movimentos: 0,
      danoAplicado: 0,
      danoAbsorvido: 0,
      curaAplicada: 0,
    }), (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "evidencia_automatica_fora_intervalo");
  });

  it("exige pesos não negativos e soma positiva, sem restringir critério individual", () => {
    assert.equal(configuracaoXpRecompensaSchema.safeParse(configuracao).success, true);
    assert.equal(configuracaoXpRecompensaSchema.safeParse({
      ...configuracao,
      pesos: { quantidade: 0, impactoTatico: 1, objetivos: 0, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 },
    }).success, true, "um critério individual pode ser zero quando a soma é positiva");
    assert.equal(configuracaoXpRecompensaSchema.safeParse({
      ...configuracao,
      pesos: { quantidade: 0, impactoTatico: 0, objetivos: 0, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 },
    }).success, false, "a soma de todos os pesos não pode ser zero");
    assert.equal(configuracaoXpRecompensaSchema.safeParse({
      ...configuracao,
      pesos: { ...configuracao.pesos, extra: 1 },
    }).success, false);
    assert.equal(configuracaoXpRecompensaSchema.safeParse({
      ...configuracao,
      pesos: { quantidade: Number.MAX_VALUE, impactoTatico: Number.MAX_VALUE, objetivos: Number.MAX_VALUE, momentoCritico: 1, controle: 1, suporte: 1, resultadoColetivo: 1 },
    }).success, false, "a soma dos pesos não pode transbordar para Infinity");
  });

  it("usa peso configurável de Controle para ratear por alvos confirmados", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao: {
        ...configuracao,
        pesos: {
          quantidade: 0, impactoTatico: 0, objetivos: 0, momentoCritico: 0,
          controle: 1, suporte: 0, resultadoColetivo: 0,
        },
      },
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        {
          membershipId: "m1", characterId: "c1", primeiraParticipacaoEm: "2026-12-19T10:00:00.000Z",
          valores: { quantidade: 1, impactoTatico: 0, objetivos: 0, momentoCritico: 0, controle: 3, suporte: 0, resultadoColetivo: 0 },
        },
        {
          membershipId: "m2", characterId: "c2", primeiraParticipacaoEm: "2026-12-19T10:01:00.000Z",
          valores: { quantidade: 1, impactoTatico: 0, objetivos: 0, momentoCritico: 0, controle: 1, suporte: 0, resultadoColetivo: 0 },
        },
      ],
    });
    assert.equal(resultado.parcelas[0].valores.controle, 10);
    assert.ok(Math.abs(resultado.parcelas[1].valores.controle - (10 / 3)) < 1e-9);
    assert.deepEqual(resultado.parcelas.map((p) => p.quantidade), [75, 25]);
  });

  it("aceita configuração legada sem pesos de Controle/Suporte como zero", () => {
    const historica = {
      ...configuracao,
      pesos: { quantidade: 1, impactoTatico: 1, objetivos: 1, momentoCritico: 1, resultadoColetivo: 1 },
    };
    const lida = configuracaoXpRecompensaSchema.parse(historica);
    assert.equal(lida.pesos.controle, 0);
    assert.equal(lida.pesos.suporte, 0);
  });

  it("garante 1 XP a toda ação legítima mesmo quando a pontuação ponderada é zero", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao: {
        ...configuracao,
        pesos: { quantidade: 0, impactoTatico: 1, objetivos: 0, momentoCritico: 0, controle: 0, suporte: 0, resultadoColetivo: 0 },
      },
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z"),
        {
          membershipId: "m2",
          characterId: "c2",
          primeiraParticipacaoEm: "2026-12-19T10:01:00.000Z",
          valores: {
            quantidade: 1,
            impactoTatico: 2,
            objetivos: 0,
            momentoCritico: 0,
            controle: 0,
            suporte: 0,
            resultadoColetivo: 0,
          },
        },
      ],
    });
    const c1 = resultado.parcelas.find((p) => p.characterId === "c1")!;
    const c2 = resultado.parcelas.find((p) => p.characterId === "c2")!;
    assert.equal(c1.quantidade, 1);
    assert.equal(c1.contribuicaoMinimaGarantida, true);
    assert.equal(c2.quantidade, 99);
    assert.equal(c2.contribuicaoMinimaGarantida, false);
    assert.equal(resultado.parcelas.reduce((soma, p) => soma + p.quantidade, 0), resultado.totalXp);
  });

  it("bloqueia somente quando o total de XP não comporta a unidade mínima de todos", () => {
    assert.throws(
      () => calcularRecompensaXp({
        tier: "boss",
        configuracao: {
          ...configuracao,
          bases: { boss: 1, mvp: 2, deus: 3 },
        },
        fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
        contribuicoes: [
          contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z"),
          contribuicao("m2", "c2", 1, "2026-12-19T10:01:00.000Z"),
        ],
      }),
      (e) => e instanceof ErroCalculoXpRecompensa
        && e.codigo === "total_insuficiente_contribuicao_minima",
      "não pode criar XP nem excluir contribuição quando o total é menor que um por pessoa",
    );
  });

  it("exige base positiva e ordem Boss < MVP < DEUS", () => {
    assert.equal(configuracaoXpRecompensaSchema.safeParse(configuracao).success, true);
    assert.equal(configuracaoXpRecompensaSchema.safeParse({
      ...configuracao,
      bases: { boss: 200, mvp: 200, deus: 300 },
    }).success, false);
    assert.equal(configuracaoXpRecompensaSchema.safeParse({
      ...configuracao,
      bases: { boss: 0, mvp: 200, deus: 300 },
    }).success, false);
  });

  it("bloqueia cálculo sem configuração e sem fatores válidos para cada rodada", () => {
    assert.throws(
      () => calcularRecompensaXp({
        tier: "boss",
        configuracao: null,
        fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
        contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
      }),
      (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "configuracao_ausente_ou_invalida",
    );
    assert.throws(
      () => calcularRecompensaXp({
        tier: "boss",
        configuracao,
        fatoresRodada: [{ rodada: 2, dificuldade: 1, risco: 1 }],
        contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
      }),
      (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "fator_rodada_invalido",
    );
  });

  it("usa média da dificuldade e risco de todas as rodadas e o tier configurado", () => {
    const resultado = calcularRecompensaXp({
      tier: "mvp",
      configuracao,
      fatoresRodada: [
        { rodada: 2, dificuldade: 2, risco: 1 },
        { rodada: 1, dificuldade: 1, risco: 2 },
      ],
      contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
    });
    assert.equal(resultado.base, 150);
    assert.equal(resultado.mediaDificuldade, 1.5);
    assert.equal(resultado.mediaRisco, 1.5);
    assert.equal(resultado.totalXp, 338);
    assert.equal(resultado.parcelas[0].quantidade, 338);
  });

  it("usa a base DEUS configurada no cálculo do tier DEUS", () => {
    const resultado = calcularRecompensaXp({
      tier: "deus",
      configuracao,
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
    });
    assert.equal(resultado.base, configuracao.bases.deus);
    assert.equal(resultado.base, 250);
    assert.equal(resultado.totalXp, 250);
    assert.equal(resultado.parcelas[0].quantidade, 250);
  });

  it("seleciona somente a ficha de maior contribuição de cada membership", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao,
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        contribuicao("m1", "ficha-fraca", 3, "2026-12-19T10:00:00.000Z"),
        contribuicao("m1", "ficha-forte", 9, "2026-12-19T10:05:00.000Z"),
        contribuicao("m2", "ficha-outro", 9, "2026-12-19T10:10:00.000Z"),
      ],
    });
    assert.equal(resultado.parcelas.some((p) => p.characterId === "ficha-fraca"), false);
    assert.equal(resultado.parcelas.find((p) => p.characterId === "ficha-forte")?.quantidade, 50);
    assert.equal(resultado.parcelas.find((p) => p.characterId === "ficha-outro")?.quantidade, 50);
    assert.equal(resultado.personagensDescartadosPorMembership[0].motivo, "menor_contribuicao");
  });

  it("em empate de contribuição, seleciona a ficha que participou primeiro", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao,
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        contribuicao("m1", "ficha-tardia", 5, "2026-12-19T10:05:00.000Z"),
        contribuicao("m1", "ficha-primeira", 5, "2026-12-19T10:01:00.000Z"),
      ],
    });
    assert.equal(resultado.parcelas.length, 1);
    assert.equal(resultado.parcelas[0].characterId, "ficha-primeira");
    assert.equal(resultado.personagensDescartadosPorMembership[0].motivo, "desempate_primeira_participacao");
  });

  it("distribui XP inteiro pelo método dos maiores restos com desempate cronológico", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao: {
        ...configuracao,
        bases: { boss: 10, mvp: 20, deus: 30 },
      },
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        contribuicao("m2", "c2", 1, "2026-12-19T10:02:00.000Z"),
        contribuicao("m1", "c1", 1, "2026-12-19T10:01:00.000Z"),
        contribuicao("m3", "c3", 1, "2026-12-19T10:03:00.000Z"),
      ],
    });
    assert.deepEqual(
      resultado.parcelas.map((p) => [p.characterId, p.quantidade]),
      [["c1", 4], ["c2", 3], ["c3", 3]],
    );
    assert.equal(resultado.parcelas.reduce((s, p) => s + p.quantidade, 0), 10);
  });

  it("bloqueia rateio inteiro que deixaria participante selecionado com zero XP", () => {
    assert.throws(
      () => calcularRecompensaXp({
        tier: "boss",
        configuracao: {
          ...configuracao,
          bases: { boss: 1, mvp: 2, deus: 3 },
        },
        fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
        contribuicoes: [
          contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z"),
          contribuicao("m2", "c2", 1, "2026-12-19T10:01:00.000Z"),
        ],
      }),
      (e) => e instanceof ErroCalculoXpRecompensa
        && e.codigo === "total_insuficiente_contribuicao_minima",
      "não pode criar XP nem excluir contribuição quando o total é menor que um por pessoa",
    );
  });

  it("usa o arredondamento explicitamente configurado e recusa total menor que um XP", () => {
    const arredondaCima = calcularRecompensaXp({
      tier: "boss",
      configuracao: { ...configuracao, bases: { boss: 1, mvp: 2, deus: 3 }, arredondamentoTotal: "ceil" },
      fatoresRodada: [{ rodada: 1, dificuldade: 0.5, risco: 1 }],
      contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
    });
    assert.equal(arredondaCima.totalXp, 1);
    assert.throws(
      () => calcularRecompensaXp({
        tier: "boss",
        configuracao: { ...configuracao, bases: { boss: 1, mvp: 2, deus: 3 }, arredondamentoTotal: "floor" },
        fatoresRodada: [{ rodada: 1, dificuldade: 0.5, risco: 1 }],
        contribuicoes: [contribuicao("m1", "c1", 1, "2026-12-19T10:00:00.000Z")],
      }),
      (e) => e instanceof ErroCalculoXpRecompensa && e.codigo === "total_arredondado_invalido",
    );
  });
});


describe("N-XP-2 — uma recompensa por grupo de contas consentidas", () => {
  it("seleciona só a maior contribuição entre memberships de contas vinculadas", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao,
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        {
          ...contribuicao("membership-a", "character-a", 8, "2026-12-19T10:00:00.000Z"),
          grupoAntiFarmId: "grupo-consentido-1",
        },
        {
          ...contribuicao("membership-b", "character-b", 3, "2026-12-19T10:01:00.000Z"),
          grupoAntiFarmId: "grupo-consentido-1",
        },
        {
          ...contribuicao("membership-c", "character-c", 5, "2026-12-19T10:02:00.000Z"),
          grupoAntiFarmId: "grupo-consentido-2",
        },
      ],
    });

    assert.equal(resultado.parcelas.length, 2);
    assert.deepEqual(
      resultado.parcelas.map((parcela) => parcela.characterId).sort(),
      ["character-a", "character-c"],
    );
    assert.equal(resultado.personagensDescartadosPorMembership.length, 1);
    assert.equal(resultado.personagensDescartadosPorMembership[0]?.membershipId, "membership-b");
    assert.equal(resultado.personagensDescartadosPorMembership[0]?.selecionadoCharacterId, "character-a");
    assert.equal(resultado.parcelas.reduce((total, parcela) => total + parcela.quantidade, 0), resultado.totalXp);
  });

  it("mantém fallback por membership para contribuições antigas sem grupo anti-farm", () => {
    const resultado = calcularRecompensaXp({
      tier: "boss",
      configuracao,
      fatoresRodada: [{ rodada: 1, dificuldade: 1, risco: 1 }],
      contribuicoes: [
        contribuicao("membership-a", "character-a", 8, "2026-12-19T10:00:00.000Z"),
        contribuicao("membership-b", "character-b", 3, "2026-12-19T10:01:00.000Z"),
      ],
    });
    assert.equal(resultado.parcelas.length, 2);
  });
});
