import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resumirContribuicaoCombate, temContribuicaoMinimaXp } from "../src/lib/xp-contribuicao-combate.js";
import { atorIdJogador } from "../src/lib/combate-identidade.js";
import { hpAtualEfetivo } from "../src/lib/vida.js";
import { calcularIndicadoresAutomaticosXp } from "../src/lib/xp-recompensas.js";
import type { EstruturaFicha } from "../src/lib/ficha.js";
import type { ConfigRegras } from "../src/lib/regras.js";

const participantes = [
  { atorId: "membership-j1", nome: "Jogador 1", tipo: "jogador", refId: "membership-j1" },
  { atorId: "npc:boss-1", nome: "Boss", tipo: "npc", refId: "boss-1" },
];

const ataque = (overrides: Record<string, unknown> = {}) => {
  const combinado = {
    requestId: "atk-1",
    hash: "hash-atk-1",
    em: "2026-12-14T12:00:00.000Z",
    rodada: 1,
    atacante: { atorId: "membership-j1", nome: "Jogador 1", characterId: "char-j1" },
    alvo: { atorId: "npc:boss-1", nome: "Boss", characterId: "boss-1" },
    resultado: {
      sucesso: true,
      testes: [
        { etapa: "armas_de_fogo", passou: true, pool: 3 },
        { etapa: "destreza", passou: true, pool: 3 },
      ],
      defesa: { teste: { etapa: "defesa", passou: false }, esquivou: false, motivo: null },
      imunidade: false,
      dano: { quantidade: 1, lados: 20, resultados: [10], bruto: 10, protecao: 0, final: 10 },
    },
    danoHp: { antes: 30, depois: 20, morte: false },
    arma: { tipo: "arma_fogo", entryId: "weapon-1" },
    ...overrides,
  };
  const arma = combinado.arma as Record<string, unknown> | undefined;
  const resultado = combinado.resultado as Record<string, unknown> | undefined;
  const testes = Array.isArray(resultado?.testes) ? resultado.testes as Record<string, unknown>[] : [];
  const disparou = arma?.tipo === "arma_fogo" && testes[0]?.passou === true;
  return {
    ...combinado,
    municaoConsumida: Object.prototype.hasOwnProperty.call(overrides, "municaoConsumida")
      ? overrides.municaoConsumida
      : disparou ? { itemId: "ammo-test-1", tipo: "calibre-teste", quantidade: 1 } : null,
  };
};

describe("N-XP-1 — evidência observável de contribuição em combate", () => {
  it("conta defesa/esquiva legítima mesmo quando evita todo o dano", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          motivo: "defesa_bem_sucedida",
          testes: [{ etapa: "armas_de_fogo", passou: true }],
          defesa: { teste: { etapa: "esquiva", passou: true }, esquivou: true, motivo: null },
          imunidade: false,
          dano: null,
        },
        danoHp: null,
      }),
    ]);
    const defensor = resumo.participantes.find((p) => p.characterId === "boss-1");
    assert.equal(resumo.completa, true);
    assert.equal(defensor?.defesasTentadas, 1);
    assert.equal(defensor?.esquivasBemSucedidas, 1);
    assert.equal(defensor?.danoRecebido, 0);
    assert.deepEqual(calcularIndicadoresAutomaticosXp(defensor!), {
      quantidade: 1,
      impactoTatico: 0,
      objetivos: 0,
      momentoCritico: 0,
      controle: 0,
      suporte: 0,
      resultadoColetivo: 0,
    });
  });

  it("usa HP inicial virtual como antes do dano quando __hp ainda não existe", () => {
    const estrutura = {
      versao: 1,
      secoes: [{ id: "s1", titulo: "Atributos", ordem: 0, campos: [
        { id: "vigor", label: "Vigor", tipo: "inteiro", semantico: "vigor" },
      ] }],
    } as unknown as EstruturaFicha;
    const config: ConfigRegras["hp"] = {
      habilitado: true, base: 10, porNivel: 2, campoId: "vigor", edicaoPor: "mestre",
    };
    const dadosSemHp = { vigor: 4 };
    const hpAntes = hpAtualEfetivo(config, estrutura, dadosSemHp);
    assert.equal(hpAntes, 18, "sem __hp, usar base + atributo × porNivel");

    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          testes: [{ etapa: "armas_de_fogo", passou: true }],
          defesa: { teste: null, esquivou: false },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [18], bruto: 18, protecao: 0, final: 18 },
        },
        danoHp: { antes: hpAntes, depois: 0, morte: false },
      }),
    ]);
    assert.equal(resumo.completa, true);
    assert.equal(resumo.resolucoesInvalidas, 0);
    assert.equal(resumo.resolucoesContadas, 1);
    assert.equal(resumo.participantes.find(p => p.characterId === "char-j1")?.danoAplicado, 18);

    assert.equal(hpAtualEfetivo(config, estrutura, { vigor: 4, __hp: { atual: 7 } }), 7,
      "quando há HP persistido, respeitar o atual armazenado");
    assert.equal(hpAtualEfetivo({ ...config, habilitado: false }, estrutura, dadosSemHp), null,
      "HP desabilitado permanece null");
  });

  it("agrupa pelo characterId, conta dano aplicado e deduplica requestId", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque(),
      ataque(), // mesmo requestId = retry, não pode contar de novo
      ataque({
        requestId: "atk-2",
        em: "2026-12-14T12:05:00.000Z",
        rodada: 2,
        resultado: {
          sucesso: true,
          testes: [{ etapa: "armas_de_fogo", passou: true }],
          defesa: { teste: null, esquivou: false },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [4], bruto: 4, protecao: 0, final: 4 },
        },
        danoHp: { antes: 20, depois: 16, morte: false },
      }),
    ]);
    const jogador = resumo.participantes.find(p => p.characterId === "char-j1");
    const boss = resumo.participantes.find(p => p.characterId === "boss-1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.resolucoesLidas, 3);
    assert.equal(resumo.resolucoesContadas, 2);
    assert.equal(resumo.duplicatasIgnoradas, 1);
    assert.equal(jogador?.ataquesRegistrados, 2);
    assert.equal(jogador?.ataquesBemSucedidos, 2);
    assert.equal(jogador?.etapasD10, 3);
    assert.equal(jogador?.etapasD10Passaram, 3);
    assert.equal(jogador?.danoAplicado, 14);
    assert.equal(jogador?.municaoConsumida, 2);
    assert.deepEqual(jogador?.municoesPorTipo, { "calibre-teste": 2 });
    assert.deepEqual(jogador?.rodadas, [1, 2]);
    assert.equal(boss?.danoRecebido, 14);
    assert.equal(boss?.defesasTentadas, 1);
    assert.equal(boss?.etapasD10Defesa, 1);
    assert.equal(boss?.etapasD10DefesaPassaram, 0);
  });

  it("não transforma dano ou absorção entre jogadores em contribuição de XP", () => {
    const participantesPvp = [
      ...participantes,
      { atorId: "membership-j2", nome: "Jogador 2", tipo: "jogador", refId: "membership-j2" },
    ];
    const resumo = resumirContribuicaoCombate(participantesPvp, [
      ataque({
        requestId: "atk-pvp-1",
        atacante: { atorId: "membership-j1", nome: "Jogador 1", characterId: "char-j1" },
        alvo: { atorId: "membership-j2", nome: "Jogador 2", characterId: "char-j2" },
        danoHp: { antes: 30, depois: 20, morte: false },
      }),
    ]);
    assert.equal(resumo.completa, true);
    assert.equal(resumo.resolucoesContadas, 1, "o evento continua no histórico factual");
    const atacante = resumo.participantes.find((p) => p.characterId === "char-j1");
    const defensor = resumo.participantes.find((p) => p.characterId === "char-j2");
    assert.equal(atacante?.ataquesRegistrados, 1, "a tentativa legítima ainda conta em quantidade");
    assert.deepEqual(calcularIndicadoresAutomaticosXp(atacante!), {
      quantidade: 1, impactoTatico: 0, objetivos: 0, momentoCritico: 0,
      controle: 0, suporte: 0, resultadoColetivo: 0,
    },
      "ataque legítimo sem impacto em PvP mantém contribuição de quantidade, sem impacto fictício");
    assert.equal(atacante?.danoAplicado, 0, "dano entre jogadores não credita contribuição ofensiva");
    assert.equal(defensor?.defesasTentadas, 1, "a reação defensiva legítima ainda conta em quantidade");
    assert.deepEqual(calcularIndicadoresAutomaticosXp(defensor!), {
      quantidade: 1, impactoTatico: 0, objetivos: 0, momentoCritico: 0,
      controle: 0, suporte: 0, resultadoColetivo: 0,
    },
      "defesa legítima mantém contribuição mínima de quantidade sem pontuar o dano recebido");
    assert.equal(defensor?.danoRecebido, 0, "dano PvP não credita contribuição defensiva");
    assert.equal(defensor?.danoAbsorvido, 0, "absorção de dano PvP não pode ser usada para farm");
    assert.deepEqual(resumo.metricasPorRodada.map((r) => ({
      rodada: r.rodada, ataques: r.ataques, danoAplicado: r.danoAplicado, personagensAtuantes: r.personagensAtuantes,
    })), [{ rodada: 1, ataques: 1, danoAplicado: 10, personagensAtuantes: 2 }],
      "o resumo factual preserva evento e participantes sem premiar o dano PvP");
  });

  it("não atribui bônus por último golpe/morte nem usa dano bruto não aplicado", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          testes: [{ etapa: "luta", passou: true }],
          defesa: { teste: null, esquivou: false },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [25], bruto: 25, protecao: 0, final: 25 },
        },
        danoHp: { antes: 0, depois: 0, morte: true },
      }),
    ]);
    const jogador = resumo.participantes.find(p => p.characterId === "char-j1");
    assert.equal(jogador?.danoAplicado, 0);
    assert.equal("mortes" in (jogador ?? {}), false);
    assert.equal("ultimoGolpe" in (jogador ?? {}), false);
  });

  it("mantém evidência completa com mais de 500 resoluções válidas", () => {
    const resolucoes = Array.from({ length: 501 }, (_, i) =>
      ataque({
        requestId: "atk-" + i,
        hash: "hash-atk-" + i,
      }));
    const resumo = resumirContribuicaoCombate(participantes, resolucoes);
    assert.equal(resumo.completa, true);
    assert.equal(resumo.motivoIncompleto, null);
    assert.equal(resumo.resolucoesLidas, 501);
    assert.equal(resumo.resolucoesContadas, 501);
    assert.equal(resumo.participantes.find((p) => p.characterId === "char-j1")?.ataquesRegistrados, 501);
  });

  it("marca requestId sem hash de payload como evidência incompleta", () => {
    const { hash: _hash, ...semHash } = ataque();
    const resumo = resumirContribuicaoCombate(participantes, [semHash]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_sem_hash");
    assert.equal(resumo.resolucoesSemHash, 1);
  });

  it("marca requestId repetido com hash divergente como evidência incompleta", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({ hash: "hash-original" }),
      ataque({ hash: "hash-divergente", resultado: { sucesso: false, testes: [], defesa: { teste: null, esquivou: false } } }),
    ]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "request_id_payload_divergente");
    assert.equal(resumo.resolucoesComRequestDivergente, 1);
    assert.equal(resumo.duplicatasIgnoradas, 1);
  });

  it("contabiliza hash ausente também em resolução legada sem requestId", () => {
    const { requestId: _requestId, hash: _hash, ...legadoSemIdentidade } = ataque();
    const resumo = resumirContribuicaoCombate(participantes, [legadoSemIdentidade]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_sem_hash");
    assert.equal(resumo.resolucoesSemHash, 1);
    assert.equal(resumo.resolucoesSemRequestId, 1);
  });

  it("marca resoluções legadas sem requestId como incompletas, sem deduplicação heurística", () => {
    const { requestId: _requestId, ...legado } = ataque();
    const resumo = resumirContribuicaoCombate(participantes, [legado, { ...legado }]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_sem_request_id");
    assert.equal(resumo.resolucoesSemRequestId, 2);
    assert.equal(resumo.resolucoesContadas, 2);
  });

  
  it("falha fechada para linhas inválidas e identidades fora dos participantes do encontro", () => {
    const resumoLinhaInvalida = resumirContribuicaoCombate(participantes, [ataque(), null]);
    assert.equal(resumoLinhaInvalida.completa, false);
    assert.equal(resumoLinhaInvalida.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumoLinhaInvalida.resolucoesLidas, 2);
    assert.equal(resumoLinhaInvalida.resolucoesInvalidas, 1);
    assert.equal(resumoLinhaInvalida.resolucoesContadas, 1);

    const semParticipante = ataque({
      alvo: { atorId: "npc:fora-do-encontro", nome: "Intruso", characterId: "npc-fora" },
    });
    const resumoSemVinculo = resumirContribuicaoCombate(participantes, [semParticipante]);
    assert.equal(resumoSemVinculo.completa, false);
    assert.equal(resumoSemVinculo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumoSemVinculo.resolucoesInvalidas, 1);
    assert.equal(resumoSemVinculo.resolucoesContadas, 0);
    assert.deepEqual(resumoSemVinculo.participantes, []);
  });

  it("falha fechada quando a coleção de resoluções está malformada, mesmo com ação válida", () => {
    const movimento = {
      requestId: "movimento:encontro-1:membership-j1:1",
      hash: "hash-movimento-com-resolucoes-corrompidas",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "movimento",
      rodada: 1,
      em: "2026-12-14T12:09:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, { resolucoes: "corrompidas" }, [movimento]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesLidas, 1);
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.equal(resumo.resolucoesContadas, 0);
    assert.equal(resumo.acoesContadas, 1);
  });

  it("não atribui contribuição a NPC cujo characterId diverge do snapshot do ator", () => {
    const resolucao = ataque({
      alvo: { atorId: "npc:boss-1", nome: "Boss", characterId: "npc-forjado" },
    });
    const resumo = resumirContribuicaoCombate(participantes, [resolucao]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.equal(resumo.resolucoesContadas, 0);
    assert.deepEqual(resumo.participantes, []);
  });

  it("preserva personagens distintos da mesma membership para seleção individual posterior", () => {
    const segundaFicha = ataque({
      requestId: "atk-membership-outro-personagem",
      hash: "hash-membership-outro-personagem",
      em: "2026-12-14T12:01:00.000Z",
      rodada: 2,
      atacante: {
        atorId: "membership-j1",
        nome: "Jogador 1",
        characterId: "char-j1-alternativo",
      },
      danoHp: { antes: 20, depois: 15, morte: false },
      resultado: {
        sucesso: true,
        testes: [{ etapa: "luta", passou: true }],
        defesa: { teste: null, esquivou: false },
        imunidade: false,
        dano: { quantidade: 1, lados: 20, resultados: [5], bruto: 5, protecao: 0, final: 5 },
      },
    });
    const resumo = resumirContribuicaoCombate(participantes, [ataque(), segundaFicha]);
    const personagemPrincipal = resumo.participantes.find(p => p.characterId === "char-j1");
    const personagemAlternativo = resumo.participantes.find(p => p.characterId === "char-j1-alternativo");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.resolucoesInvalidas, 0);
    assert.equal(resumo.resolucoesContadas, 2);
    assert.deepEqual(personagemPrincipal?.atorIds, ["membership-j1"]);
    assert.deepEqual(personagemAlternativo?.atorIds, ["membership-j1"]);
    assert.equal(personagemPrincipal?.danoAplicado, 10);
    assert.equal(personagemAlternativo?.danoAplicado, 5);
    assert.notEqual(personagemPrincipal?.characterId, personagemAlternativo?.characterId,
      "as métricas continuam separadas: a futura distribuição escolhe um personagem, não soma ambos");
  });

  it("marca evidência incompleta quando acerto com dano declarado não tem delta de HP", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({ danoHp: null }),
    ]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.equal(resumo.resolucoesContadas, 0,
      "resolução sem delta confirmado de HP não pode entrar no conjunto de evidências válidas");
    assert.deepEqual(resumo.participantes, []);
  });

  it("aceita esquiva bem-sucedida sem dano nem delta de HP", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          abortouEm: null,
          motivo: "defesa_bem_sucedida",
          testes: [{ etapa: "armas_de_fogo", passou: true }],
          defesa: {
            teste: { etapa: "defesa", passou: true },
            esquivou: true,
            motivo: null,
          },
          imunidade: false,
          dano: null,
        },
        danoHp: null,
      }),
    ]);
    const jogador = resumo.participantes.find(p => p.characterId === "char-j1");
    const boss = resumo.participantes.find(p => p.characterId === "boss-1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.resolucoesContadas, 1);
    assert.equal(resumo.resolucoesInvalidas, 0);
    assert.equal(jogador?.ataquesRegistrados, 1);
    assert.equal(jogador?.ataquesBemSucedidos, 0, "esquiva bem-sucedida não é acerto do atacante");
    assert.equal(jogador?.danoAplicado, 0);
    assert.equal(boss?.defesasTentadas, 1);
    assert.equal(boss?.esquivasBemSucedidas, 1);
    assert.equal(boss?.danoRecebido, 0);
  });

  it("não trata sucesso sem dano como esquiva quando os sinais canônicos não batem", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          motivo: null,
          testes: [{ etapa: "armas_de_fogo", passou: true }],
          defesa: {
            teste: { etapa: "defesa", passou: false },
            esquivou: false,
            motivo: null,
          },
          dano: null,
        },
        danoHp: null,
      }),
    ]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.equal(resumo.resolucoesContadas, 0);
  });

  it("falha fechada para rodada, instante e etapas D10 malformados", () => {
    const original = ataque();
    const resultadoComEtapaInvalida = {
      ...original,
      resultado: {
        ...original.resultado,
        testes: [{ etapa: "armas_de_fogo", passou: "sim" }],
      },
    };
    for (const resolucao of [
      ataque({ rodada: 0 }),
      ataque({ em: "ontem" }),
      resultadoComEtapaInvalida,
    ]) {
      const resumo = resumirContribuicaoCombate(participantes, [resolucao]);
      assert.equal(resumo.completa, false);
      assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
      assert.equal(resumo.resolucoesInvalidas, 1);
      assert.equal(resumo.resolucoesContadas, 0);
      assert.deepEqual(resumo.participantes, []);
    }
  });

  it("rejeita delta de HP que não corresponde ao dano final gravado", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({ danoHp: { antes: 30, depois: 25, morte: false } }),
    ]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.equal(resumo.resolucoesContadas, 0);
    assert.deepEqual(resumo.participantes, []);
  });

  it("rejeita bruto/proteção/dano final matematicamente incoerentes", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          testes: [{ etapa: "luta", passou: true }],
          defesa: { teste: null, esquivou: false },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [10], bruto: 10, protecao: 3, final: 6 },
        },
        danoHp: { antes: 30, depois: 24, morte: false },
      }),
    ]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.equal(resumo.resolucoesContadas, 0);
    assert.deepEqual(resumo.participantes, [],
      "dados incoerentes não devem gerar dano aplicado nem absorção");
  });

  it("marca evidência incompleta quando a soma do dano excede o inteiro seguro", () => {
    const danoPorResolucao = 8_000_000_000_000_000;
    const baseDanoSeguro = {
      resultado: {
        sucesso: true,
        testes: [{ etapa: "armas_de_fogo", passou: true }],
        defesa: { teste: null, esquivou: false },
        imunidade: false,
        dano: { quantidade: 1, lados: 20, resultados: [danoPorResolucao], bruto: danoPorResolucao, protecao: 0, final: danoPorResolucao },
      },
      danoHp: { antes: danoPorResolucao, depois: 0, morte: true },
    };
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({ ...baseDanoSeguro, requestId: "atk-grande-1", hash: "hash-grande-1" }),
      ataque({
        ...baseDanoSeguro,
        requestId: "atk-grande-2",
        hash: "hash-grande-2",
        rodada: 2,
        em: "2026-12-14T12:01:00.000Z",
      }),
    ]);
    const jogador = resumo.participantes.find(p => p.characterId === "char-j1");
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acumulado_fora_intervalo");
    assert.equal(resumo.acumuladosForaIntervalo, 1);
    assert.equal(resumo.resolucoesContadas, 1,
      "a resolução que ultrapassaria o intervalo não entra nas métricas");
    assert.equal(jogador?.danoAplicado, danoPorResolucao);
    assert.equal(Number.isSafeInteger(jogador?.danoAplicado), true);
  });

  it("credíta ao defensor somente a parcela do dano bruto absorvida por proteção", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          testes: [{ etapa: "luta", passou: true }],
          defesa: { teste: null, esquivou: false, motivo: null },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [10], bruto: 10, protecao: 4, final: 6 },
        },
        danoHp: { antes: 30, depois: 24, morte: false },
      }),
    ]);
    const atacante = resumo.participantes.find(p => p.characterId === "char-j1");
    const defensor = resumo.participantes.find(p => p.characterId === "boss-1");
    assert.equal(resumo.completa, true);
    assert.equal(atacante?.danoAplicado, 6);
    assert.equal(defensor?.danoRecebido, 6);
    assert.equal(defensor?.danoAbsorvido, 4,
      "a proteção absorvida é contribuição defensiva do alvo");
    assert.equal(defensor?.contribuicaoMinima.unidades, 0,
      "absorção passiva não prova oportunidade consumida");
    assert.equal(temContribuicaoMinimaXp(defensor!), false,
      "absorção isolada não recebe o piso mínimo de XP");
    const indicadoresPassivos = calcularIndicadoresAutomaticosXp(defensor!);
    assert.equal(indicadoresPassivos.quantidade, 0);
    assert.equal(indicadoresPassivos.impactoTatico, 4,
      "a absorção continua contribuindo para impacto quando o personagem se tornar elegível por outra ação");
  });

  it("mantém absorção como impacto quando o defensor também consumiu reação", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          testes: [{ etapa: "luta", passou: true }],
          defesa: { teste: { etapa: "defesa", passou: false }, esquivou: false, motivo: null },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [10], bruto: 10, protecao: 4, final: 6 },
        },
        danoHp: { antes: 30, depois: 24, morte: false },
      }),
    ]);
    const defensor = resumo.participantes.find((p) => p.characterId === "boss-1");
    assert.equal(defensor?.defesasTentadas, 1);
    assert.equal(defensor?.contribuicaoMinima.oportunidadesConsumidas.reacao, 1);
    assert.equal(defensor?.contribuicaoMinima.unidades, 1);
    assert.equal(temContribuicaoMinimaXp(defensor!), true);
    const indicadores = calcularIndicadoresAutomaticosXp(defensor!);
    assert.equal(indicadores.quantidade, 1);
    assert.equal(indicadores.impactoTatico, 4);
  });

  it("limita absorção ao dano bruto quando a proteção excede o golpe", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          testes: [{ etapa: "luta", passou: true }],
          defesa: { teste: null, esquivou: false, motivo: null },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [10], bruto: 10, protecao: 15, final: 0 },
        },
        danoHp: null,
      }),
    ]);
    const defensor = resumo.participantes.find(p => p.characterId === "boss-1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.participantes.find(p => p.characterId === "char-j1")?.danoAplicado, 0);
    assert.equal(defensor?.danoRecebido, 0);
    assert.equal(defensor?.danoAbsorvido, 10,
      "não pode pontuar cinco pontos de proteção que excederam o golpe");
  });

  it("não confunde imunidade de espécie com dano absorvido por armadura", () => {
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        resultado: {
          sucesso: true,
          motivo: "imunidade_especie",
          testes: [{ etapa: "luta", passou: true }],
          defesa: { teste: null, esquivou: false, motivo: null },
          imunidade: true,
          dano: { quantidade: 1, lados: 20, resultados: [10], bruto: 10, protecao: 0, final: 0 },
        },
        danoHp: null,
      }),
    ]);
    const defensor = resumo.participantes.find(p => p.characterId === "boss-1");
    assert.equal(resumo.completa, true);
    assert.equal(defensor?.danoAbsorvido, 0,
      "imunidade passiva não vira contribuição de proteção");
    assert.equal(defensor?.danoRecebido, 0);
  });

  it("registra rodada e horário do alvo atingido mesmo sem rolagem de defesa", () => {
    const em = "2026-12-14T12:07:00.000Z";
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({
        requestId: "atk-sem-defesa",
        hash: "hash-atk-sem-defesa",
        em,
        rodada: 3,
        resultado: {
          sucesso: true,
          testes: [{ etapa: "armas_de_fogo", passou: true }],
          defesa: { teste: null, esquivou: false, motivo: null },
          imunidade: false,
          dano: { quantidade: 1, lados: 20, resultados: [5], bruto: 5, protecao: 0, final: 5 },
        },
        danoHp: { antes: 30, depois: 25, morte: false },
      }),
    ]);
    const boss = resumo.participantes.find(p => p.characterId === "boss-1");
    assert.equal(resumo.completa, true);
    assert.equal(boss?.danoRecebido, 5);
    assert.equal(boss?.defesasTentadas, 0,
      "ausência de teste de defesa não deve inventar uma defesa");
    assert.deepEqual(boss?.rodadas, [3],
      "alvo atingido participa da rodada mesmo sem rolagem defensiva");
    assert.equal(boss?.primeiraAcaoEm, em);
    assert.equal(boss?.ultimaAcaoEm, em);
  });

  it("não inventa contribuição sem resoluções válidas", () => {
    const resumo = resumirContribuicaoCombate(participantes, []);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "nenhuma_resolucao");
    assert.deepEqual(resumo.participantes, []);
  });

  it("conta movimento efetivamente gasto, ligado à ficha e membership do snapshot", () => {
    const acao = {
      requestId: "movimento:encontro-1:membership-j1:2",
      hash: "hash-movimento-1",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "movimento",
      rodada: 2,
      em: "2026-12-14T12:08:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [
      ataque({ rodada: 1, em: "2026-12-14T12:07:00.000Z" }),
    ], [acao]);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.acoesLidas, 1);
    assert.equal(resumo.acoesContadas, 1);
    assert.equal(jogador?.movimentos, 1);
    assert.equal(jogador?.contribuicaoMinima.oportunidadesConsumidas.acaoPrincipal, 1);
    assert.equal(jogador?.contribuicaoMinima.oportunidadesConsumidas.movimento, 1);
    assert.equal(jogador?.contribuicaoMinima.unidades, 2);
    assert.deepEqual(jogador?.rodadas, [1, 2]);
    assert.equal(jogador?.primeiraAcaoEm, "2026-12-14T12:07:00.000Z");
    assert.equal(jogador?.ultimaAcaoEm, "2026-12-14T12:08:00.000Z");
  });

  it("conta ação D10 vinculada após rolagem e preserva uso de Poder/Sangue", () => {
    const acao = {
      requestId: "teste:encontro-1:teste-1",
      hash: "hash-teste-acao-1",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "teste-1",
      categoria: "suporte",
      estado: "decidida",
      faixa: "acerto_critico",
      outcomeMestre: "acerto_critico",
      poderKey: "celeridade",
      sangueGasto: 1,
      rodada: 2,
      em: "2026-12-14T12:09:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.acoesContadas, 1);
    assert.equal(jogador?.testesAcao, 1);
    assert.equal(jogador?.testesAcaoBemSucedidos, 1);
    assert.equal(jogador?.poderesUsados, 1);
    assert.deepEqual(jogador?.poderesPorKey, { celeridade: 1 });
    assert.equal(jogador?.sangueGasto, 1);
    assert.equal(jogador?.contribuicaoMinima.tiposAcoes.testesD10, 1);
    assert.equal(jogador?.contribuicaoMinima.oportunidadesConsumidas.acaoPrincipal, 2,
      "ataque e D10 consumiram duas ações principais em eventos distintos");
    assert.deepEqual(jogador?.contribuicaoMinima.recursosGastos, { sangue: 1, municao: 1, poderes: 1 });
    assert.equal(jogador?.contribuicaoMinima.unidades, 2);
    assert.deepEqual(jogador?.acoesPorCategoria, { suporte: 1 });
    assert.deepEqual(resumo.metricasPorRodada.map((r) => ({
      rodada: r.rodada, ataques: r.ataques, testesAcao: r.testesAcao,
      testesAcaoBemSucedidos: r.testesAcaoBemSucedidos, acoesPorCategoria: r.acoesPorCategoria,
      poderesUsados: r.poderesUsados, poderesPorKey: r.poderesPorKey, sangueGasto: r.sangueGasto,
    })), [
      { rodada: 1, ataques: 1, testesAcao: 0, testesAcaoBemSucedidos: 0, acoesPorCategoria: {}, poderesUsados: 0, poderesPorKey: {}, sangueGasto: 0 },
      { rodada: 2, ataques: 0, testesAcao: 1, testesAcaoBemSucedidos: 1, acoesPorCategoria: { suporte: 1 }, poderesUsados: 1, poderesPorKey: { celeridade: 1 }, sangueGasto: 1 },
    ]);
  });

  it("conta Poder identificado mesmo quando a ação não debita Sangue", () => {
    const acao = {
      requestId: "teste:encontro-1:poder-sem-sangue",
      hash: "hash-poder-sem-sangue",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "poder-sem-sangue",
      categoria: "controle",
      estado: "decidida",
      faixa: "erro",
      outcomeMestre: "erro",
      poderKey: "auspex",
      sangueGasto: 0,
      rodada: 2,
      em: "2026-12-14T12:09:15.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    const rodada = resumo.metricasPorRodada.find((r) => r.rodada === 2);
    assert.equal(resumo.completa, true);
    assert.equal(jogador?.poderesUsados, 1);
    assert.deepEqual(jogador?.contribuicaoMinima.recursosGastos, { sangue: 0, municao: 1, poderes: 1 });
    assert.equal(jogador?.contribuicaoMinima.unidades, 2,
      "o D10 continua contribuindo pelo slot consumido mesmo sem débito de Sangue");
    assert.deepEqual(jogador?.poderesPorKey, { auspex: 1 });
    assert.equal(jogador?.sangueGasto, 0);
    assert.equal(rodada?.poderesUsados, 1);
    assert.deepEqual(rodada?.poderesPorKey, { auspex: 1 });
    assert.equal(rodada?.sangueGasto, 0);
  });

  it("não presume uso de Poder só porque houve consumo de Sangue sem identidade", () => {
    const acao = {
      requestId: "teste:encontro-1:sangue-sem-poder",
      hash: "hash-sangue-sem-poder",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "sangue-sem-poder",
      categoria: "suporte",
      estado: "decidida",
      faixa: "acerto",
      outcomeMestre: "acerto",
      sangueGasto: 1,
      rodada: 2,
      em: "2026-12-14T12:09:20.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
  });

  it("usa a decisão final do Mestre ao contabilizar sucesso de ação D10", () => {
    const acao = {
      requestId: "teste:encontro-1:teste-decidido",
      hash: "hash-teste-decidido",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "teste-decidido",
      categoria: "controle",
      estado: "decidida",
      faixa: "acerto_critico",
      outcomeMestre: "erro",
      sangueGasto: 0,
      rodada: 2,
      em: "2026-12-14T12:09:30.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(jogador?.testesAcao, 1, "a tentativa legítima continua registrada");
    assert.equal(jogador?.testesAcaoBemSucedidos, 0, "a decisão final do Mestre prevalece sobre a faixa sugerida");
    assert.equal(resumo.metricasPorRodada.find((r) => r.rodada === 2)?.testesAcaoBemSucedidos, 0);
  });

  it("conta tentativa D10 legítima que falha sem criar impacto tático", () => {
    const acao = {
      requestId: "teste:encontro-1:interacao-sem-efeito",
      hash: "hash-interacao-sem-efeito",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "interacao-sem-efeito",
      categoria: "interacao",
      estado: "decidida",
      faixa: "acerto",
      outcomeMestre: "erro",
      sangueGasto: 0,
      rodada: 1,
      em: "2026-12-14T12:09:45.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [], [acao], contextoEncontroXp);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.acoesContadas, 1, "a tentativa consumiu uma oportunidade legítima");
    assert.equal(jogador?.testesAcao, 1);
    assert.equal(jogador?.testesAcaoBemSucedidos, 0, "a decisão final de falha prevalece sobre a faixa sugerida");
    assert.deepEqual(calcularIndicadoresAutomaticosXp(jogador!), {
      quantidade: 1,
      impactoTatico: 0,
      objetivos: 0,
      momentoCritico: 0,
      controle: 0,
      suporte: 0,
      resultadoColetivo: 0,
    }, "a tentativa sem efeito recebe contribuição por quantidade, sem inventar impacto");
  });

  it("rejeita cura registrada sem alvo e sem decisão final de sucesso", () => {
    const acao = {
      requestId: "teste:encontro-1:teste-cura-sem-alvo",
      hash: "hash-teste-cura-sem-alvo",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "teste-cura-sem-alvo",
      categoria: "cura",
      estado: "decidida",
      faixa: "acerto",
      outcomeMestre: "erro",
      sangueGasto: 0,
      curaAplicada: 4,
      rodada: 2,
      em: "2026-12-14T12:09:30.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
  });

  it("atribui HP realmente recuperado ao personagem que realizou a ação de cura", () => {
    const acao = {
      requestId: "teste:encontro-1:teste-cura",
      hash: "hash-teste-cura",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "teste-cura",
      categoria: "cura",
      estado: "decidida",
      faixa: "acerto",
      outcomeMestre: "acerto",
      sangueGasto: 0,
      curaAplicada: 6,
      alvoCharacterId: "boss-1",
      rodada: 2,
      em: "2026-12-14T12:09:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    const curador = resumo.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(curador?.curaAplicada, 6);
    assert.deepEqual(curador?.acoesPorCategoria, { cura: 1 });
    assert.equal(resumo.metricasPorRodada.find((r) => r.rodada === 2)?.curaAplicada, 6);
    assert.deepEqual(resumo.metricasPorRodada.find((r) => r.rodada === 2)?.acoesPorCategoria, { cura: 1 });
  });

  it("bloqueia proposta enquanto a ação D10 rolada aguarda decisão final do Mestre", () => {
    const acao = {
      requestId: "teste:encontro-1:teste-aguardando-decisao",
      hash: "hash-teste-aguardando-decisao",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "teste-aguardando-decisao",
      categoria: "controle",
      estado: "rolada",
      faixa: "acerto",
      sangueGasto: 0,
      rodada: 2,
      em: "2026-12-14T12:09:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 1);
  });

  it("não aceita teste ainda pendente como evidência completa do encontro", () => {
    const acao = {
      requestId: "teste:encontro-1:teste-pendente",
      hash: "hash-teste-pendente",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "teste",
      testId: "teste-pendente",
      categoria: "objetivo",
      estado: "pendente",
      faixa: null,
      sangueGasto: 0,
      rodada: 2,
      em: "2026-12-14T12:09:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 1);
  });

  it("marca evidência incompleta para movimento com identidade que não pertence ao snapshot", () => {
    const acao = {
      requestId: "movimento:encontro-1:membership-errada:2",
      hash: "hash-movimento-1",
      atorId: "membership-errada",
      characterId: "char-j1",
      tipo: "movimento",
      rodada: 2,
      em: "2026-12-14T12:08:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 1);
  });


  it("aceita movimentação como única evidência válida quando não há ataque", () => {
    const acao = {
      requestId: "movimento:encontro-1:membership-j1:1",
      hash: "hash-movimento-isolado",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "movimento",
      rodada: 1,
      em: "2026-12-14T12:09:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [], [acao]);
    const jogador = resumo.participantes.find(p => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.motivoIncompleto, null);
    assert.equal(resumo.resolucoesContadas, 0);
    assert.equal(resumo.acoesContadas, 1);
    assert.equal(jogador?.movimentos, 1);
  });

  it("marca a evidência incompleta quando há ação inválida junto de ataque válido", () => {
    const acao = {
      requestId: "movimento:encontro-1:membership-errada:2",
      hash: "hash-movimento-divergente",
      atorId: "membership-errada",
      characterId: "char-j1",
      tipo: "movimento",
      rodada: 2,
      em: "2026-12-14T12:10:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.resolucoesContadas, 1);
    assert.equal(resumo.acoesInvalidas, 1);
  });



  it("deduplica retry idêntico de movimento sem perder a evidência", () => {
    const acao = {
      requestId: "movimento:encontro-1:membership-j1:1",
      hash: "hash-movimento-replay",
      atorId: "membership-j1",
      characterId: "char-j1",
      tipo: "movimento",
      rodada: 1,
      em: "2026-12-14T12:09:00.000Z",
    };
    const resumo = resumirContribuicaoCombate(participantes, [ataque()], [acao, { ...acao }]);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.acoesLidas, 2);
    assert.equal(resumo.acoesContadas, 1);
    assert.equal(resumo.acoesDuplicadas, 1);
    assert.equal(jogador?.movimentos, 1);
  });


  it("mantém fichas múltiplas explícitas da mesma membership separadas por ator", () => {
    const participantesExplicitos = participantes.map((p) => {
      if (p.tipo !== "jogador") return p;
      return {
        ...p,
        atorId: atorIdJogador(p.refId, "char-j1"),
        characterId: "char-j1",
      };
    });
    participantesExplicitos.push({
      atorId: atorIdJogador("membership-j1", "char-j1-alternativo"),
      nome: "Jogador 1 — alternativo",
      tipo: "jogador" as const,
      refId: "membership-j1",
      characterId: "char-j1-alternativo",
    });
    const primeira = ataque({
      atacante: {
        atorId: atorIdJogador("membership-j1", "char-j1"),
        nome: "Jogador 1 — principal",
        characterId: "char-j1",
      },
    });
    const segunda = ataque({
      requestId: "atk-membership-explicito-alternativo",
      hash: "hash-membership-explicito-alternativo",
      em: "2026-12-14T12:02:00.000Z",
      atacante: {
        atorId: atorIdJogador("membership-j1", "char-j1-alternativo"),
        nome: "Jogador 1 — alternativo",
        characterId: "char-j1-alternativo",
      },
      danoHp: { antes: 20, depois: 15, morte: false },
      resultado: {
        sucesso: true,
        testes: [{ etapa: "luta", passou: true }],
        defesa: { teste: null, esquivou: false },
        imunidade: false,
        dano: { quantidade: 1, lados: 20, resultados: [5], bruto: 5, protecao: 0, final: 5 },
      },
    });
    const resumo = resumirContribuicaoCombate(participantesExplicitos, [primeira, segunda]);
    const principal = resumo.participantes.find((p) => p.characterId === "char-j1");
    const alternativo = resumo.participantes.find((p) => p.characterId === "char-j1-alternativo");
    assert.equal(resumo.completa, true);
    assert.equal(resumo.resolucoesInvalidas, 0);
    assert.deepEqual(principal?.atorIds, [atorIdJogador("membership-j1", "char-j1")]);
    assert.deepEqual(alternativo?.atorIds, [atorIdJogador("membership-j1", "char-j1-alternativo")]);
    assert.equal(principal?.danoAplicado, 10);
    assert.equal(alternativo?.danoAplicado, 5);
  });

  it("rejeita ator explícito associado a ficha diferente da ficha congelada", () => {
    const participantesExplicitos = participantes.map((p) =>
      p.tipo === "jogador"
        ? { ...p, atorId: atorIdJogador(p.refId, "char-j1"), characterId: "char-j1" }
        : p,
    );
    const adulterada = ataque({
      atacante: {
        atorId: atorIdJogador("membership-j1", "char-j1"),
        nome: "Jogador 1",
        characterId: "char-forjado",
      },
    });
    const resumo = resumirContribuicaoCombate(participantesExplicitos, [adulterada]);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.deepEqual(resumo.participantes, []);
  });


  const contextoEncontroXp = {
    inicio: new Date("2026-12-14T11:59:00.000Z"),
    fim: new Date("2026-12-14T12:10:00.000Z"),
    rodadas: 2,
  };

  const movimentoValido = (overrides: Record<string, unknown> = {}) => ({
    requestId: "movimento:encontro-1:membership-j1:1",
    hash: "hash-movimento-contexto",
    atorId: "membership-j1",
    characterId: "char-j1",
    tipo: "movimento",
    rodada: 1,
    em: "2026-12-14T12:01:00.000Z",
    ...overrides,
  });

  const acaoLivreValida = (overrides: Record<string, unknown> = {}) => ({
    requestId: "acao-livre:encontro-1:livre-1",
    hash: "hash-acao-livre",
    atorId: "membership-j1",
    characterId: "char-j1",
    tipo: "acao_livre",
    categoria: "combate",
    descricao: "Fechou a passagem para proteger os aliados.",
    justificativaMestre: "Fechou a passagem para proteger os aliados.",
    impactoTaticoConfirmado: true,
    estado: "decidida", rodada: 1, em: "2026-12-14T12:03:00.000Z",
    ...overrides,
  });

  const acaoLegitimaValida = (overrides: Record<string, unknown> = {}) => ({
    requestId: "acao-legitima:encontro-1:principal-1",
    hash: "hash-acao-legitima",
    atorId: "membership-j1",
    characterId: "char-j1",
    tipo: "acao_legitima",
    categoria: "social",
    descricao: "Tentou convencer o guarda, mas não conseguiu.",
    justificativaMestre: "Tentou convencer o guarda, mas não conseguiu.",
    impactoTaticoConfirmado: false,
    estado: "decidida", rodada: 1, em: "2026-12-14T12:03:30.000Z",
    ...overrides,
  });

  it("aceita resoluções e ações dentro do período e das rodadas do encontro", () => {
    const resumoAtaque = resumirContribuicaoCombate(
      participantes,
      [ataque()],
      [],
      contextoEncontroXp,
    );
    const resumoMovimento = resumirContribuicaoCombate(
      participantes,
      [],
      [movimentoValido()],
      contextoEncontroXp,
    );
    assert.equal(resumoAtaque.completa, true);
    assert.equal(resumoAtaque.resolucoesContadas, 1);
    assert.equal(resumoMovimento.completa, true);
    assert.equal(resumoMovimento.acoesContadas, 1);
  });

  it("conta ação livre com impacto confirmado e preserva os indicadores mecânicos separados", () => {
    const resumo = resumirContribuicaoCombate(participantes, [], [acaoLivreValida()], contextoEncontroXp);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    const rodada = resumo.metricasPorRodada.find((p) => p.rodada === 1);
    assert.equal(resumo.completa, true);
    assert.equal(resumo.acoesContadas, 1);
    assert.equal(jogador?.acoesLivres, 1);
    assert.equal(jogador?.contribuicaoMinima.tiposAcoes.acoesGratuitasComImpacto, 1);
    assert.equal(jogador?.contribuicaoMinima.oportunidadesConsumidas.acaoPrincipal, 0);
    assert.equal(jogador?.contribuicaoMinima.unidades, 1);
    assert.equal(jogador?.acoesPorCategoria.combate, 1);
    assert.equal(jogador?.danoAplicado, 0);
    assert.equal(jogador?.danoAbsorvido, 0);
    assert.equal(jogador?.curaAplicada, 0);
    assert.equal(rodada?.acoesLivres, 1);
    assert.equal(rodada?.acoesPorCategoria.combate, 1);
  });

  it("conta ação principal legítima sem efeito somente quando adjudicada e separa ação gratuita", () => {
    const resumo = resumirContribuicaoCombate(participantes, [], [
      acaoLegitimaValida(),
      acaoLivreValida({
        requestId: "acao-livre:encontro-1:legada-sem-impacto",
        impactoTaticoConfirmado: undefined,
      }),
    ], contextoEncontroXp);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    const rodada = resumo.metricasPorRodada.find((p) => p.rodada === 1);
    assert.equal(resumo.completa, true);
    assert.equal(resumo.acoesContadas, 1);
    assert.equal(jogador?.acoesLegitimas, 1);
    assert.equal(jogador?.contribuicaoMinima.tiposAcoes.acoesLegitimas, 1);
    assert.equal(jogador?.contribuicaoMinima.oportunidadesConsumidas.acaoPrincipal, 1);
    assert.equal(jogador?.contribuicaoMinima.unidades, 1);
    assert.equal(jogador?.acoesLivres, 0,
      "ação gratuita histórica sem impacto confirmado não pontua");
    assert.equal(jogador?.acoesPorCategoria.social, 1);
    assert.equal(jogador?.danoAplicado, 0);
    assert.equal(jogador?.danoAbsorvido, 0);
    assert.equal(jogador?.curaAplicada, 0);
    assert.equal(jogador?.momentosCriticosConfirmados, 0);
    assert.equal(rodada?.acoesLegitimas, 1);
    assert.deepEqual(calcularIndicadoresAutomaticosXp(jogador!), {
      quantidade: 1, impactoTatico: 0, objetivos: 0, momentoCritico: 0,
      controle: 0, suporte: 0, resultadoColetivo: 0,
    });
  });

  it("rejeita ação livre sem descrição, confirmação explícita, categoria ou prefixo", () => {
    const resumo = resumirContribuicaoCombate(participantes, [], [
      acaoLivreValida({ descricao: "" }),
      acaoLivreValida({ justificativaMestre: undefined }),
      acaoLivreValida({ categoria: "inexistente" }),
      acaoLivreValida({ requestId: "teste:acao-livre-4" }),
      acaoLivreValida({ impactoTaticoConfirmado: "sim" }),
      acaoLivreValida({ impactoTaticoConfirmado: false }),
    ], contextoEncontroXp);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 6);
    assert.equal(resumo.acoesContadas, 0);

    const historica = resumirContribuicaoCombate(participantes, [], [
      acaoLivreValida({ requestId: "acao-livre:encontro-1:historica", impactoTaticoConfirmado: undefined }),
    ], contextoEncontroXp);
    assert.equal(historica.completa, false,
      "sem ação explicitamente adjudicada, o histórico antigo não comprova contribuição");
    assert.equal(historica.motivoIncompleto, "nenhuma_resolucao");
    assert.equal(historica.acoesContadas, 0);
    assert.equal(historica.participantes.length, 0);
  });

  const acaoTesteComAlvos = (overrides: Record<string, unknown> = {}) => ({
    requestId: "teste:encontro-1:controle-1",
    hash: "hash-acao-controle",
    atorId: "membership-j1",
    characterId: "char-j1",
    tipo: "teste",
    testId: "controle-1",
    categoria: "controle",
    estado: "decidida",
    faixa: "acerto",
    outcomeMestre: "acerto",
    justificativaMestre: "O Mestre confirmou o alvo afetado.",
    alvosEfeitoConfirmado: ["boss-1"],
    rodada: 1,
    em: "2026-12-14T12:02:00.000Z",
    ...overrides,
  });

  it("aceita momento crítico falso como ação normal e só pontua marcação verdadeira justificada", () => {
    const comum = acaoTesteComAlvos({
      requestId: "teste:encontro-1:critico-falso",
      hash: "hash-critico-falso",
      momentoCriticoConfirmado: false,
    });
    const critico = acaoTesteComAlvos({
      requestId: "teste:encontro-1:critico-verdadeiro",
      hash: "hash-critico-verdadeiro",
      momentoCriticoConfirmado: true,
      justificativaMestre: "A interrupção impediu a fuga do Boss.",
    });
    const semJustificativa = acaoTesteComAlvos({
      requestId: "teste:encontro-1:critico-sem-justificativa",
      hash: "hash-critico-sem-justificativa",
      momentoCriticoConfirmado: true,
      justificativaMestre: "",
    });
    const resumo = resumirContribuicaoCombate(participantes, [], [comum, critico], contextoEncontroXp);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    const rodada = resumo.metricasPorRodada.find((p) => p.rodada === 1);
    assert.equal(resumo.completa, true);
    assert.equal(resumo.acoesContadas, 2);
    assert.equal(jogador?.testesAcao, 2);
    assert.equal(jogador?.momentosCriticosConfirmados, 1);
    assert.equal(rodada?.momentosCriticosConfirmados, 1);

    const invalido = resumirContribuicaoCombate(participantes, [], [semJustificativa], contextoEncontroXp);
    assert.equal(invalido.completa, false);
    assert.equal(invalido.motivoIncompleto, "acoes_invalidas");
    assert.equal(invalido.acoesInvalidas, 1);
  });

  it("preserva alvos confirmados de Controle e Suporte como evidência separada do HP", () => {
    const atorJogador = atorIdJogador("membership-j1", "char-j1");
    const participantesComFichas = [
      { ...participantes[0], atorId: atorJogador, characterId: "char-j1" },
      { ...participantes[1], characterId: "boss-1" },
    ];
    const resumo = resumirContribuicaoCombate(
      participantesComFichas,
      [],
      [
        acaoTesteComAlvos({
          atorId: atorJogador,
          requestId: "teste:encontro-1:controle-1",
          hash: "hash-1",
          alvosEfeitoConfirmado: ["boss-1", "char-j1"],
        }),
        acaoTesteComAlvos({
          atorId: atorJogador,
          requestId: "teste:encontro-1:suporte-1", hash: "hash-2", testId: "suporte-1",
          categoria: "suporte", alvosEfeitoConfirmado: ["boss-1"],
        }),
      ],
      contextoEncontroXp,
    );
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    const rodada = resumo.metricasPorRodada.find((p) => p.rodada === 1);
    assert.equal(resumo.completa, true);
    assert.equal(jogador?.testesAcaoBemSucedidos, 2);
    assert.equal(jogador?.alvosControleConfirmados, 2);
    assert.equal(jogador?.alvosSuporteConfirmados, 1);
    assert.equal(rodada?.alvosControleConfirmados, 2);
    assert.equal(rodada?.alvosSuporteConfirmados, 1);
    assert.equal(jogador?.danoAplicado, 0);
    assert.equal(jogador?.danoAbsorvido, 0);
  });

  it("usa o mapa de identidade congelado para validar alvos em encontros legados", () => {
    const resumo = resumirContribuicaoCombate(
      participantes,
      [],
      [acaoTesteComAlvos({ alvosEfeitoConfirmado: ["boss-1", "char-j1"] })],
      {
        ...contextoEncontroXp,
        identidadesCongeladas: { "membership-j1": "char-j1" },
      },
    );
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(resumo.completa, true);
    assert.equal(jogador?.alvosControleConfirmados, 2);
  });

  it("não aceita alvo de efeito fora do snapshot, em falha, categoria incompatível ou lista duplicada", () => {
    const atorJogador = atorIdJogador("membership-j1", "char-j1");
    const participantesComFichas = [
      { ...participantes[0], atorId: atorJogador, characterId: "char-j1" },
      { ...participantes[1], characterId: "boss-1" },
    ];
    const invalidas = [
      acaoTesteComAlvos({ atorId: atorJogador, outcomeMestre: "erro", faixa: "erro" }),
      acaoTesteComAlvos({ atorId: atorJogador, categoria: "objetivo" }),
      acaoTesteComAlvos({ atorId: atorJogador, alvosEfeitoConfirmado: ["boss-1", "boss-1"] }),
      acaoTesteComAlvos({ atorId: atorJogador, alvosEfeitoConfirmado: ["npc-fora-do-encontro"] }),
    ];
    const resumo = resumirContribuicaoCombate(
      participantesComFichas,
      [],
      invalidas,
      contextoEncontroXp,
    );
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 4);
    assert.equal(resumo.acoesContadas, 0);
  });


  it("preserva avanço e conclusão de objetivo confirmados pelo Mestre por personagem e rodada", () => {
    const resumo = resumirContribuicaoCombate(
      participantes,
      [],
      [
        acaoTesteComAlvos({
          requestId: "teste:encontro-1:objetivo-avanco",
          hash: "hash-objetivo-avanco",
          categoria: "objetivo",
          alvosEfeitoConfirmado: undefined,
          resultadoObjetivo: "avanco",
          justificativaMestre: "O grupo abriu o acesso à sala de controle.",
        }),
        acaoTesteComAlvos({
          requestId: "teste:encontro-1:objetivo-conclusao",
          hash: "hash-objetivo-conclusao",
          categoria: "objetivo",
          testId: "objetivo-conclusao",
          alvosEfeitoConfirmado: undefined,
          resultadoObjetivo: "conclusao",
          justificativaMestre: "O objetivo de desligar o reator foi concluído.",
        }),
      ],
      contextoEncontroXp,
    );
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    const rodada = resumo.metricasPorRodada.find((p) => p.rodada === 1);
    assert.equal(resumo.completa, true);
    assert.equal(jogador?.objetivosAvancados, 1);
    assert.equal(jogador?.objetivosConcluidos, 1);
    assert.equal(rodada?.objetivosAvancados, 1);
    assert.equal(rodada?.objetivosConcluidos, 1);
  });

  it("rejeita avanço/conclusão sem categoria Objetivo, justificativa ou sucesso D10", () => {
    const invalidas = [
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-categoria-invalida",
        hash: "hash-objetivo-categoria",
        categoria: "combate",
        alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "avanco",
      }),
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-sem-sucesso",
        hash: "hash-objetivo-sem-sucesso",
        categoria: "objetivo",
        alvosEfeitoConfirmado: undefined,
        outcomeMestre: "erro",
        faixa: "erro",
        resultadoObjetivo: "conclusao",
      }),
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-sem-nota",
        hash: "hash-objetivo-sem-nota",
        categoria: "objetivo",
        alvosEfeitoConfirmado: undefined,
        justificativaMestre: undefined,
        resultadoObjetivo: "avanco",
      }),
    ];
    const resumo = resumirContribuicaoCombate(participantes, [], invalidas, contextoEncontroXp);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 3);
    assert.equal(resumo.acoesContadas, 0);
  });


  it("preserva avanço e conclusão de objetivo confirmados pelo Mestre por personagem e rodada", () => {
    const resumo = resumirContribuicaoCombate(participantes, [], [
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-avanco", hash: "hash-objetivo-avanco",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "avanco",
        justificativaMestre: "O grupo abriu o acesso à sala de controle.",
      }),
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-conclusao", hash: "hash-objetivo-conclusao",
        testId: "objetivo-conclusao", categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "conclusao",
        justificativaMestre: "O objetivo de desligar o reator foi concluído.",
      }),
    ], contextoEncontroXp);
    const jogador = resumo.participantes.find((p) => p.characterId === "char-j1");
    const rodada = resumo.metricasPorRodada.find((p) => p.rodada === 1);
    assert.equal(resumo.completa, true);
    assert.equal(jogador?.objetivosAvancados, 1);
    assert.equal(jogador?.objetivosConcluidos, 1);
    assert.equal(rodada?.objetivosAvancados, 1);
    assert.equal(rodada?.objetivosConcluidos, 1);
  });

  it("rejeita avanço/conclusão sem categoria Objetivo, justificativa ou sucesso D10", () => {
    const invalidas = [
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-categoria-invalida", hash: "hash-objetivo-categoria",
        categoria: "combate", alvosEfeitoConfirmado: undefined, resultadoObjetivo: "avanco",
      }),
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-sem-sucesso", hash: "hash-objetivo-sem-sucesso",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        outcomeMestre: "erro", faixa: "erro", resultadoObjetivo: "conclusao",
      }),
      acaoTesteComAlvos({
        requestId: "teste:encontro-1:objetivo-sem-nota", hash: "hash-objetivo-sem-nota",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        justificativaMestre: undefined, resultadoObjetivo: "avanco",
      }),
    ];
    const resumo = resumirContribuicaoCombate(participantes, [], invalidas, contextoEncontroXp);
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 3);
    assert.equal(resumo.acoesContadas, 0);
  });

  it("identifica marcos de objetivo e impede avanço duplicado ou ação após conclusão", () => {
    const avancos = resumirContribuicaoCombate(participantes, [], [
      acaoTesteComAlvos({
        requestId: "teste:objetivo:acesso",
        hash: "hash-objetivo-acesso",
        categoria: "objetivo",
        alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "avanco",
        objetivoId: "reator-central",
        marcoId: "abrir-acesso",
        justificativaMestre: "A equipe abriu o acesso físico ao reator.",
      }),
      acaoTesteComAlvos({
        requestId: "teste:objetivo:desarme",
        hash: "hash-objetivo-desarme",
        categoria: "objetivo",
        alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "conclusao",
        objetivoId: "reator-central",
        marcoId: "desarmar-nucleo",
        justificativaMestre: "O núcleo foi desarmado e o objetivo concluído.",
      }),
    ], contextoEncontroXp);
    const jogador = avancos.participantes.find((p) => p.characterId === "char-j1");
    assert.equal(avancos.completa, true);
    assert.equal(jogador?.objetivosAvancados, 1);
    assert.equal(jogador?.objetivosConcluidos, 1);

    const marcoDuplicado = resumirContribuicaoCombate(participantes, [], [
      acaoTesteComAlvos({
        requestId: "teste:objetivo:marco-1",
        hash: "hash-objetivo-marco-1",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "avanco", objetivoId: "resgatar-refens",
        marcoId: "retirar-refens", justificativaMestre: "As pessoas foram retiradas da área.",
      }),
      acaoTesteComAlvos({
        requestId: "teste:objetivo:marco-2",
        hash: "hash-objetivo-marco-2",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "avanco", objetivoId: "resgatar-refens",
        marcoId: "retirar-refens", justificativaMestre: "Tentativa repetida de registrar o mesmo marco.",
      }),
    ], contextoEncontroXp);
    assert.equal(marcoDuplicado.completa, false);
    assert.equal(marcoDuplicado.motivoIncompleto, "acoes_invalidas");
    assert.equal(marcoDuplicado.acoesInvalidas, 1);
    assert.equal(marcoDuplicado.participantes.find((p) => p.characterId === "char-j1")?.objetivosAvancados, 1);

    const aposConclusao = resumirContribuicaoCombate(participantes, [], [
      acaoTesteComAlvos({
        requestId: "teste:objetivo:conclusao",
        hash: "hash-objetivo-conclusao-unica",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "conclusao", objetivoId: "fechar-portal",
        marcoId: "selar-portal", justificativaMestre: "O portal foi selado.",
      }),
      acaoTesteComAlvos({
        requestId: "teste:objetivo:depois-conclusao",
        hash: "hash-objetivo-depois-conclusao",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "avanco", objetivoId: "fechar-portal",
        marcoId: "verificar-selo", justificativaMestre: "Não deve haver avanço após conclusão.",
      }),
    ], contextoEncontroXp);
    assert.equal(aposConclusao.completa, false);
    assert.equal(aposConclusao.acoesInvalidas, 1);

    const idParcial = resumirContribuicaoCombate(participantes, [], [
      acaoTesteComAlvos({
        requestId: "teste:objetivo:id-parcial",
        hash: "hash-objetivo-id-parcial",
        categoria: "objetivo", alvosEfeitoConfirmado: undefined,
        resultadoObjetivo: "avanco", objetivoId: "objetivo-sem-marco",
        justificativaMestre: "Falta o identificador estável do marco.",
      }),
    ], contextoEncontroXp);
    assert.equal(idParcial.completa, false);
    assert.equal(idParcial.acoesInvalidas, 1);
  });

  it("rejeita ataque anterior ou posterior à janela real do encontro", () => {
    for (const em of [
      "2026-12-14T11:58:59.999Z",
      "2026-12-14T12:10:00.001Z",
    ]) {
      const resumo = resumirContribuicaoCombate(
        participantes,
        [ataque({ em })],
        [],
        contextoEncontroXp,
      );
      assert.equal(resumo.completa, false, em);
      assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas", em);
      assert.equal(resumo.resolucoesInvalidas, 1, em);
      assert.equal(resumo.resolucoesContadas, 0, em);
    }
  });

  it("rejeita ataque gravado em rodada posterior à última rodada do encontro", () => {
    const resumo = resumirContribuicaoCombate(
      participantes,
      [ataque({ rodada: 3 })],
      [],
      contextoEncontroXp,
    );
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "resolucoes_invalidas");
    assert.equal(resumo.resolucoesInvalidas, 1);
    assert.equal(resumo.resolucoesContadas, 0);
  });

  it("rejeita movimento preparado antes do encontro mesmo com identidade válida", () => {
    const resumo = resumirContribuicaoCombate(
      participantes,
      [],
      [movimentoValido({ em: "2026-12-14T11:58:00.000Z" })],
      contextoEncontroXp,
    );
    assert.equal(resumo.completa, false);
    assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
    assert.equal(resumo.acoesInvalidas, 1);
    assert.equal(resumo.acoesContadas, 0);
  });

  it("rejeita ação gravada depois do encerramento ou fora das rodadas", () => {
    for (const overrides of [
      { em: "2026-12-14T12:11:00.000Z" },
      { rodada: 3 },
    ]) {
      const resumo = resumirContribuicaoCombate(
        participantes,
        [],
        [movimentoValido(overrides)],
        contextoEncontroXp,
      );
      assert.equal(resumo.completa, false);
      assert.equal(resumo.motivoIncompleto, "acoes_invalidas");
      assert.equal(resumo.acoesInvalidas, 1);
      assert.equal(resumo.acoesContadas, 0);
    }
  });


});
