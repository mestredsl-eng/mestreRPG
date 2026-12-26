import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  capturarSnapshotsEfeitosXp,
  catalogarEfeitosXp,
  calcularModificadorEfeitosD10,
  aplicarModificadorEfeitosD10AoPool,
  definicaoEfeitoXpSchema,
  eventoEfeitoXpSchema,
  eventosExpiracaoEfeitosXp,
  projetarEfeitosXp,
  resumirContribuicaoEfeitosXp,
  type EventoEfeitoXp,
} from "../src/lib/xp-efeitos.js";

const baseEvento = (overrides: Partial<EventoEfeitoXp> = {}): EventoEfeitoXp => ({
  tipo: "efeito_evento",
  evento: "aplicado",
  requestId: "efeito:request-0001",
  effectId: "11111111-1111-4111-8111-111111111111",
  effectKey: "atordoar.impacto",
  poderKey: "atordoar",
  poderNome: "Atordoar",
  categoria: "controle",
  magnitude: 2,
  unidade: "dados_d10",
  duracaoRodadas: 2,
  politicaAcumulo: "renovar",
  maxStacks: 1,
  ruleSetId: "ruleset-combate-efeitos",
  ruleSetFingerprint: "c".repeat(64),
  sourceActorId: "jogador:m1:char1",
  sourceCharacterId: "char1",
  targetActorId: "npc:char2",
  targetCharacterId: "char2",
  actionRequestId: "teste:encontro-1:teste-1",
  solicitacaoHash: "a".repeat(64),
  rodada: 1,
  expiresAtRoundExclusive: 3,
  em: "2026-12-22T12:00:00.000Z",
  motivo: "O Mestre confirmou a aplicação do efeito após sucesso D10.",
  ...overrides,
});

describe("N-EFEITOS-1 — catálogo e ciclo de vida", () => {
  it("valida efeitos tipados na definição do Poder", () => {
    assert.equal(definicaoEfeitoXpSchema.safeParse({
      key: "impacto",
      categoria: "controle",
      magnitude: 2,
      unidade: "dados_d10",
      duracaoRodadas: 2,
      politicaAcumulo: "renovar",
      maxStacks: 1,
    }).success, true);

    assert.equal(definicaoEfeitoXpSchema.safeParse({
      key: "impacto",
      categoria: "controle",
      magnitude: 0,
      unidade: "dados_d10",
      duracaoRodadas: 2,
      politicaAcumulo: "renovar",
    }).success, false);
  });

  it("valida buff e debuff com modificadores D10 explícitos e unidades compatíveis", () => {
    const base = {
      key: "aura", magnitude: 2, unidade: "dados_d10", duracaoRodadas: 2,
      politicaAcumulo: "acumular" as const, maxStacks: 2,
    };
    assert.equal(definicaoEfeitoXpSchema.safeParse({
      ...base, categoria: "buff", modificadorD10: "bonus_dados",
    }).success, true);
    assert.equal(definicaoEfeitoXpSchema.safeParse({
      ...base, categoria: "debuff", modificadorD10: "penalidade_dados",
    }).success, true);
    assert.equal(definicaoEfeitoXpSchema.safeParse({
      ...base, categoria: "buff", modificadorD10: "penalidade_dados",
    }).success, false);
    assert.equal(definicaoEfeitoXpSchema.safeParse({
      ...base, categoria: "debuff", unidade: "pontos_hp", modificadorD10: "penalidade_dados",
    }).success, false);
    assert.equal(definicaoEfeitoXpSchema.safeParse({
      ...base, categoria: "controle", modificadorD10: "bonus_dados",
    }).success, false);
    assert.equal(definicaoEfeitoXpSchema.safeParse({
      ...base, categoria: "suporte", modificadorD10: "penalidade_dados",
    }).success, false);
  });

  it("aplica bônus e penalidades D10 somente ao alvo e limita o pool entre zero e trinta", () => {
    const buff = baseEvento({
      requestId: "efeito:buff-d10-0001",
      effectId: "22222222-2222-4222-8222-222222222222",
      effectKey: "aura.buff", poderKey: "aura", poderNome: "Aura",
      categoria: "buff", magnitude: 3, modificadorD10: "bonus_dados",
      politicaAcumulo: "acumular", maxStacks: 2,
    });
    const debuff = baseEvento({
      requestId: "efeito:debuff-d10-0001",
      effectId: "33333333-3333-4333-8333-333333333333",
      effectKey: "aura.debuff", poderKey: "aura", poderNome: "Aura",
      categoria: "debuff", magnitude: 1, modificadorD10: "penalidade_dados",
      politicaAcumulo: "acumular", maxStacks: 2,
    });
    const ativos = projetarEfeitosXp([buff, debuff], 1).ativos;
    assert.equal(calcularModificadorEfeitosD10(
      ativos, "char2", 1, "2026-12-22T12:00:01.000Z",
    ), 2);
    assert.equal(calcularModificadorEfeitosD10(
      ativos, "char1", 1, "2026-12-22T12:00:01.000Z",
    ), 0);
    assert.equal(calcularModificadorEfeitosD10(
      ativos, "char2", 1, "2026-12-22T11:59:59.000Z",
    ), 0, "uma ação criada antes da aplicação não recebe Buff retroativo");
    assert.equal(calcularModificadorEfeitosD10(
      ativos, "char2", 1, "2026-12-22T12:00:00.000Z",
    ), 0, "uma ação criada no mesmo instante não fica atrás do evento no ledger");
    const expiracoes = eventosExpiracaoEfeitosXp(
      ativos, 3, "2026-12-22T12:03:00.000Z",
    );
    const ativosAposExpiracao = projetarEfeitosXp([buff, debuff, ...expiracoes], 3);
    assert.equal(ativosAposExpiracao.invalidos.length, 0);
    assert.equal(calcularModificadorEfeitosD10(ativosAposExpiracao.ativos, "char2", 3, "2026-12-22T12:03:01.000Z"), 0,
      "Buff/Debuff deixam de alterar rolagens na primeira rodada fora da duração");
    assert.equal(resumirContribuicaoEfeitosXp([buff, debuff], 2).size, 0,
      "Buff e Debuff alteram o pool, mas não pontuam nos critérios XP de Controle/Suporte");
    assert.deepEqual(aplicarModificadorEfeitosD10AoPool(2, 2), {
      dadosFinais: 4, modificadorAplicado: 2,
    });
    assert.deepEqual(aplicarModificadorEfeitosD10AoPool(2, -5), {
      dadosFinais: 0, modificadorAplicado: -2,
    });
    assert.deepEqual(aplicarModificadorEfeitosD10AoPool(29, 5), {
      dadosFinais: 30, modificadorAplicado: 1,
    });
  });

  it("monta catálogo a partir do ruleset e rejeita unidades incompatíveis na mesma categoria", () => {
    const catalogo = catalogarEfeitosXp([{
      kind: "poder",
      key: "atordoar",
      name: "Atordoar",
      definition: {
        efeitos: [{
          key: "impacto", categoria: "controle", magnitude: 2, unidade: "dados_d10",
          duracaoRodadas: 2, politicaAcumulo: "renovar",
        }],
      },
    }]);
    assert.equal(catalogo.length, 1);
    assert.equal(catalogo[0]?.efeitoKey, "atordoar.impacto");
    assert.equal(catalogo[0]?.poderKey, "atordoar");
    assert.equal(catalogo[0]?.maxStacks, 1);

    assert.throws(() => catalogarEfeitosXp([
      {
        kind: "poder", key: "atordoar", name: "Atordoar",
        definition: { efeitos: [{
          key: "impacto", categoria: "controle", magnitude: 2, unidade: "dados_d10",
          duracaoRodadas: 2, politicaAcumulo: "renovar",
        }] },
      },
      {
        kind: "poder", key: "paralisar", name: "Paralisar",
        definition: { efeitos: [{
          key: "lentidao", categoria: "controle", magnitude: 1, unidade: "nivel_condicao",
          duracaoRodadas: 2, politicaAcumulo: "renovar",
        }] },
      },
    ]), /catalogo_efeitos_unidade_incompativel/);
  });

  it("expira deterministicamente no início da rodada definida pelo ruleset", () => {
    const aplicado = baseEvento();
    const estado = projetarEfeitosXp([aplicado], 2);
    assert.equal(estado.invalidos.length, 0);
    assert.equal(estado.ativos.length, 1);

    const expiracao = eventosExpiracaoEfeitosXp(estado.ativos, 3, "2026-12-22T12:03:00.000Z");
    assert.equal(expiracao.length, 1);
    assert.equal(expiracao[0]?.evento, "expirado");
    assert.equal(expiracao[0]?.rodada, 3);
    assert.equal(expiracao[0]?.requestId, "efeito-expira:11111111-1111-4111-8111-111111111111:3");
    assert.equal(eventoEfeitoXpSchema.safeParse(expiracao[0]).success, true);
    assert.equal(projetarEfeitosXp([aplicado, expiracao[0]], 3).ativos.length, 0);
  });

  it("exige evento de expiração na rodada exclusiva e rejeita expiração tardia", () => {
    const aplicado = baseEvento();
    assert.ok(projetarEfeitosXp([aplicado], 2).invalidos.length === 0);
    assert.ok(projetarEfeitosXp([aplicado], 3).invalidos.includes("expiracao_efeito_ausente"));

    const expiracaoCorreta = eventosExpiracaoEfeitosXp(
      projetarEfeitosXp([aplicado], 2).ativos,
      3,
      "2026-12-22T12:03:00.000Z",
    )[0]!;
    assert.equal(eventoEfeitoXpSchema.safeParse(expiracaoCorreta).success, true);
    assert.equal(projetarEfeitosXp([aplicado, expiracaoCorreta], 3).invalidos.length, 0);

    const expiracaoTardia = { ...expiracaoCorreta, rodada: 4 };
    assert.equal(eventoEfeitoXpSchema.safeParse(expiracaoTardia).success, false);
    assert.ok(projetarEfeitosXp([aplicado, expiracaoTardia], 4).invalidos.includes("evento_efeito_invalido"));
  });

  it("exige políticas de empilhamento na reprodução append-only", () => {
    const rejeitar = baseEvento({
      politicaAcumulo: "rejeitar",
      requestId: "efeito:rejeitar-0001",
    });
    const segundoRejeitar = baseEvento({
      effectId: "22222222-2222-4222-8222-222222222222",
      politicaAcumulo: "rejeitar",
      requestId: "efeito:rejeitar-0002",
      solicitacaoHash: "b".repeat(64),
    });
    assert.ok(projetarEfeitosXp([rejeitar, segundoRejeitar], 1).invalidos.includes("efeito_ja_ativo_politica_rejeitar"));

    const acumularLimite = baseEvento({
      politicaAcumulo: "acumular",
      maxStacks: 1,
      requestId: "efeito:acumular-0001",
    });
    const segundoAcumularLimite = baseEvento({
      effectId: "33333333-3333-4333-8333-333333333333",
      politicaAcumulo: "acumular",
      maxStacks: 1,
      requestId: "efeito:acumular-0002",
      solicitacaoHash: "c".repeat(64),
    });
    assert.ok(projetarEfeitosXp([acumularLimite, segundoAcumularLimite], 1).invalidos.includes("efeito_limite_stacks"));

    const renovar = baseEvento({
      politicaAcumulo: "renovar",
      requestId: "efeito:renovar-aplicado-0001",
    });
    const segundaAplicacaoRenovar = baseEvento({
      effectId: "44444444-4444-4444-8444-444444444444",
      politicaAcumulo: "renovar",
      requestId: "efeito:renovar-aplicado-0002",
      solicitacaoHash: "d".repeat(64),
    });
    assert.ok(projetarEfeitosXp([renovar, segundaAplicacaoRenovar], 1).invalidos.includes("renovacao_deve_preservar_effect_id"));

    const substituir = baseEvento({
      politicaAcumulo: "substituir",
      requestId: "efeito:substituir-0001",
    });
    const aplicacaoSemRemocao = baseEvento({
      effectId: "55555555-5555-4555-8555-555555555555",
      politicaAcumulo: "substituir",
      requestId: "efeito:substituir-0002",
      solicitacaoHash: "e".repeat(64),
    });
    assert.ok(projetarEfeitosXp([substituir, aplicacaoSemRemocao], 1).invalidos.includes("substituicao_sem_encerramento_anterior"));

    const removido = baseEvento({
      evento: "removido",
      requestId: "efeito:substituir-remover-0002",
      solicitacaoHash: "f".repeat(64),
      motivo: "Efeito encerrado antes da substituição.",
    });
    const novaAplicacao = {
      ...aplicacaoSemRemocao,
      requestId: "efeito:substituir-aplicar-0003",
      solicitacaoHash: "a".repeat(64),
      effectId: "66666666-6666-4666-8666-666666666666",
    };
    const substituicaoValida = projetarEfeitosXp([substituir, removido, novaAplicacao], 1);
    assert.equal(substituicaoValida.invalidos.length, 0);
    assert.equal(substituicaoValida.ativos.length, 1);
  });

  it("isola limites de stacks por personagem mesmo com o mesmo ator", () => {
    const primeiro = baseEvento({
      politicaAcumulo: "acumular",
      maxStacks: 1,
      requestId: "efeito:char2-0001",
    });
    const segundo = baseEvento({
      effectId: "77777777-7777-4777-8777-777777777777",
      targetCharacterId: "char3",
      politicaAcumulo: "acumular",
      maxStacks: 1,
      requestId: "efeito:char3-0001",
      solicitacaoHash: "b".repeat(64),
    });
    const estado = projetarEfeitosXp([primeiro, segundo], 1);
    assert.equal(estado.invalidos.length, 0);
    assert.equal(estado.ativos.length, 2);
  });

  it("conta a última rodada ativa sem exigir expiração da rodada seguinte", () => {
    const aplicado = baseEvento({
      politicaAcumulo: "acumular",
      magnitude: 3,
      requestId: "efeito:ultima-rodada-0001",
    });
    const resumo = resumirContribuicaoEfeitosXp([aplicado], 2);
    assert.deepEqual(resumo.get("char1"), { controle: 6, suporte: 0 },
      "duração exclusiva 3 mantém contribuição nas rodadas 1 e 2, mesmo que o encontro termine na 2");
  });

  it("renova o mesmo efeito sem reiniciar sua rodada inicial nem duplicar sua duração no XP", () => {
    const aplicado = baseEvento();
    const renovado = baseEvento({
      evento: "renovado",
      requestId: "efeito:request-0002",
      solicitacaoHash: "b".repeat(64),
      rodada: 2,
      duracaoRodadas: 2,
      expiresAtRoundExclusive: 4,
      em: "2026-12-22T12:02:00.000Z",
      motivo: "O Mestre renovou a duração do efeito após nova ação bem-sucedida.",
    });
    const estado = projetarEfeitosXp([aplicado, renovado], 3);
    assert.equal(estado.invalidos.length, 0);
    assert.equal(estado.ativos.length, 1);
    assert.equal(estado.ativos[0]?.inicioRodada, 1);
    assert.equal(estado.ativos[0]?.inicioEm, aplicado.em,
      "renovar não altera o instante inicial de ativação");
    assert.equal(estado.ativos[0]?.expiresAtRoundExclusive, 4);
    assert.equal(calcularModificadorEfeitosD10(
      estado.ativos, "char2", 3, "2026-12-22T12:01:00.000Z",
    ), 2, "um teste declarado após a aplicação inicial conserva o Buff mesmo se rolar após a renovação");

    const resumo = resumirContribuicaoEfeitosXp([aplicado, renovado], 3);
    assert.deepEqual(resumo.get("char1"), { controle: 6, suporte: 0 });
  });

  it("expira após renovação sem serializar metadados internos do estado projetado", () => {
    const aplicado = baseEvento();
    const renovado = baseEvento({
      evento: "renovado",
      requestId: "efeito:request-renovacao-expiracao",
      solicitacaoHash: "b".repeat(64),
      rodada: 2,
      expiresAtRoundExclusive: 4,
      em: "2026-12-22T12:02:00.000Z",
      motivo: "Renovação antes da expiração original.",
    });
    const estadoRenovado = projetarEfeitosXp([aplicado, renovado], 3);
    assert.equal(estadoRenovado.invalidos.length, 0);
    assert.equal(estadoRenovado.ativos[0]?.inicioEm, aplicado.em);
    const expirado = eventosExpiracaoEfeitosXp(
      estadoRenovado.ativos, 4, "2026-12-22T12:04:00.000Z",
    )[0]!;
    assert.equal(eventoEfeitoXpSchema.safeParse(expirado).success, true,
      "inicioEm é metadado do estado projetado, não pertence ao evento persistido");
    const final = projetarEfeitosXp([aplicado, renovado, expirado], 4);
    assert.equal(final.invalidos.length, 0);
    assert.equal(final.ativos.length, 0);
    assert.deepEqual(
      resumirContribuicaoEfeitosXp([aplicado, renovado, expirado], 3).get("char1"),
      { controle: 6, suporte: 0 },
    );
  });

  it("rejeita renovação que não estende a expiração existente", () => {
    const aplicado = baseEvento();
    const renovadoSemExtensao = baseEvento({
      evento: "renovado",
      requestId: "efeito:request-sem-extensao",
      solicitacaoHash: "e".repeat(64),
      rodada: 1,
      expiresAtRoundExclusive: aplicado.expiresAtRoundExclusive,
      em: "2026-12-22T12:00:30.000Z",
      motivo: "Tentativa de renovar sem estender a duração.",
    });
    const estado = projetarEfeitosXp([aplicado, renovadoSemExtensao], 1);
    assert.ok(estado.invalidos.includes("renovacao_efeito_invalida"));
    assert.throws(() => resumirContribuicaoEfeitosXp([aplicado, renovadoSemExtensao], 2),
      /renovacao_efeito_invalida/);
  });

  it("conta somente rodadas ativas até remoção; resistência não gera contribuição", () => {
    const aplicado = baseEvento();
    const removido = baseEvento({
      evento: "removido",
      requestId: "efeito:request-0002",
      solicitacaoHash: "b".repeat(64),
      rodada: 2,
      em: "2026-12-22T12:02:00.000Z",
      motivo: "O Mestre removeu o efeito antes do fim natural.",
    });
    const resumoRemovido = resumirContribuicaoEfeitosXp([aplicado, removido], 4);
    assert.deepEqual(resumoRemovido.get("char1"), { controle: 4, suporte: 0 });

    const resistido = baseEvento({
      evento: "resistido",
      requestId: "efeito:request-resistido",
      effectId: "22222222-2222-4222-8222-222222222222",
      solicitacaoHash: "c".repeat(64),
      rodada: 1,
      expiresAtRoundExclusive: 3,
      motivo: "O alvo resistiu ao efeito.",
    });
    assert.equal(projetarEfeitosXp([resistido], 1).ativos.length, 0);
    assert.equal(resumirContribuicaoEfeitosXp([resistido], 4).size, 0);
  });

  it("reconstrói rodadas antigas e valida snapshots pelo hash da sequência append-only", () => {
    const aplicado = baseEvento();
    const renovado = baseEvento({
      evento: "renovado",
      requestId: "efeito:request-snapshot-02",
      solicitacaoHash: "b".repeat(64),
      rodada: 2,
      expiresAtRoundExclusive: 4,
      duracaoRodadas: 2,
      em: "2026-12-22T12:02:00.000Z",
      motivo: "Renovação confirmada no segundo turno.",
    });
    const snapshotInicial = capturarSnapshotsEfeitosXp(
      [{ sequence: 3, payload: aplicado }],
      1,
      [],
      "2026-12-22T12:01:00.000Z",
    );
    assert.equal(snapshotInicial.length, 1);
    assert.equal(snapshotInicial[0]?.ultimaSequencia, 3);
    assert.equal(snapshotInicial[0]?.ativos.length, 1);

    const snapshots = capturarSnapshotsEfeitosXp([
      { sequence: 3, payload: aplicado },
      { sequence: 7, payload: renovado },
    ], 3, snapshotInicial, "2026-12-22T12:04:00.000Z");
    assert.deepEqual(snapshots.map((item) => item.rodada), [1, 2, 3]);
    assert.equal(snapshots[0]?.ultimaSequencia, 3,
      "o snapshot histórico conserva apenas o prefixo conhecido até aquela rodada");
    assert.equal(snapshots[1]?.ultimaSequencia, 7);
    assert.equal(snapshots[1]?.ativos.length, 1);
    assert.equal(snapshots[2]?.ativos.length, 1);
    assert.equal(snapshots[2]?.ativos[0] && (snapshots[2]!.ativos[0] as Record<string, unknown>).effectId,
      aplicado.effectId);

    const corrompido = snapshots.map((item) => ({ ...item }));
    corrompido[0] = { ...corrompido[0]!, eventHash: "f".repeat(64) };
    assert.throws(() => capturarSnapshotsEfeitosXp([
      { sequence: 3, payload: aplicado },
      { sequence: 7, payload: renovado },
    ], 3, corrompido, "2026-12-22T12:05:00.000Z"), /snapshot_efeito_divergente/);
  });

  it("preenche snapshots ausentes de encontros legados sem inventar efeitos anteriores", () => {
    const aplicado = baseEvento({
      rodada: 3,
      expiresAtRoundExclusive: 5,
      requestId: "efeito:request-legado-03",
    });
    const snapshots = capturarSnapshotsEfeitosXp(
      [{ sequence: 12, payload: aplicado }],
      3,
      [],
      "2026-12-22T12:03:00.000Z",
    );
    assert.deepEqual(snapshots.map((item) => item.rodada), [1, 2, 3]);
    assert.deepEqual(snapshots[0]?.ativos, []);
    assert.deepEqual(snapshots[1]?.ativos, []);
    assert.equal(snapshots[2]?.ativos.length, 1);
    assert.equal(snapshots[0]?.ultimaSequencia, -1);
    assert.equal(snapshots[2]?.ultimaSequencia, 12);
  });

  it("soma rodadas sequenciais de efeitos substituídos sem duplicar magnitude simultânea", () => {
    const anterior = baseEvento({
      evento: "aplicado",
      requestId: "efeito:replace-antigo-0001",
      effectId: "33333333-3333-4333-8333-333333333333",
      politicaAcumulo: "substituir",
      magnitude: 5,
      duracaoRodadas: 2,
      expiresAtRoundExclusive: 3,
    });
    const removido = baseEvento({
      evento: "removido",
      requestId: "efeito:replace-removido-0002",
      effectId: anterior.effectId,
      politicaAcumulo: "substituir",
      magnitude: 5,
      duracaoRodadas: 2,
      expiresAtRoundExclusive: 3,
      rodada: 2,
      motivo: "O Mestre substituiu o efeito no início desta rodada.",
    });
    const novo = baseEvento({
      evento: "aplicado",
      requestId: "efeito:replace-novo-0003",
      effectId: "44444444-4444-4444-8444-444444444444",
      politicaAcumulo: "substituir",
      magnitude: 5,
      duracaoRodadas: 2,
      expiresAtRoundExclusive: 4,
      rodada: 2,
      em: "2026-12-22T12:02:00.000Z",
      motivo: "O novo efeito substituiu a aplicação anterior.",
    });
    const resumo = resumirContribuicaoEfeitosXp([anterior, removido, novo], 3);
    assert.deepEqual(resumo.get("char1"), { controle: 15, suporte: 0 },
      "a rodada comum aos dois efeitos conta uma vez, mas as rodadas sequenciais são somadas");
  });

  it("soma stacks simultâneos na política acumular e rejeita definição alterada no mesmo encontro", () => {
    const primeiro = baseEvento({
      evento: "aplicado",
      requestId: "efeito:stack-0001",
      effectId: "55555555-5555-4555-8555-555555555555",
      politicaAcumulo: "acumular",
      magnitude: 2,
      maxStacks: 2,
    });
    const segundo = baseEvento({
      evento: "aplicado",
      requestId: "efeito:stack-0002",
      effectId: "66666666-6666-4666-8666-666666666666",
      actionRequestId: "teste:encontro-1:teste-2",
      politicaAcumulo: "acumular",
      magnitude: 2,
      maxStacks: 2,
      motivo: "Segundo stack permitido pelo ruleset.",
    });
    const resumo = resumirContribuicaoEfeitosXp([primeiro, segundo], 2);
    assert.deepEqual(resumo.get("char1"), { controle: 4, suporte: 0 },
      "dois stacks simultâneos não duplicam as mesmas rodadas do alvo");

    const fingerprintAlterado = baseEvento({
      evento: "aplicado",
      requestId: "efeito:stack-fingerprint-divergente",
      effectId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      actionRequestId: "teste:encontro-1:teste-fingerprint",
      ruleSetFingerprint: "d".repeat(64),
      politicaAcumulo: "acumular",
      maxStacks: 2,
      motivo: "Tentativa de mudar a versão do ruleset durante o encontro.",
    });
    assert.ok(projetarEfeitosXp([primeiro, fingerprintAlterado], 2).invalidos
      .includes("ruleset_efeito_alterado_no_meio_do_encontro"));

    const definicaoAlterada = baseEvento({
      evento: "aplicado",
      requestId: "efeito:stack-definicao-divergente",
      effectId: "77777777-7777-4777-8777-777777777777",
      actionRequestId: "teste:encontro-1:teste-3",
      magnitude: 9,
      politicaAcumulo: "acumular",
      maxStacks: 2,
      motivo: "Tentativa de alterar a magnitude no meio do encontro.",
    });
    assert.ok(projetarEfeitosXp([primeiro, definicaoAlterada], 2).invalidos
      .includes("ruleset_efeito_alterado_no_meio_do_encontro"));
  });

  it("deduplica efeitos sobrepostos e atribui cada alvo-rodada à primeira origem do ledger", () => {
    const primeiro = baseEvento({
      requestId: "efeito:overlap-primeiro-0001",
      effectId: "88888888-8888-4888-8888-888888888888",
      effectKey: "atordoar.impacto",
      poderKey: "atordoar",
      poderNome: "Atordoar",
      magnitude: 2,
      politicaAcumulo: "acumular",
      duracaoRodadas: 2,
      maxStacks: 1,
      expiresAtRoundExclusive: 3,
    });
    const segundo = baseEvento({
      requestId: "efeito:overlap-segundo-0002",
      effectId: "99999999-9999-4999-8999-999999999999",
      effectKey: "aura.contencao",
      poderKey: "aura",
      poderNome: "Aura",
      sourceActorId: "jogador:m2:char3",
      sourceCharacterId: "char3",
      targetActorId: primeiro.targetActorId,
      targetCharacterId: primeiro.targetCharacterId,
      categoria: "controle",
      magnitude: 5,
      politicaAcumulo: "acumular",
      duracaoRodadas: 2,
      maxStacks: 1,
      rodada: 2,
      expiresAtRoundExclusive: 4,
      solicitacaoHash: "b".repeat(64),
      em: "2026-12-22T12:02:00.000Z",
    });
    const expiracaoPrimeiro = eventosExpiracaoEfeitosXp(
      projetarEfeitosXp([primeiro, segundo], 2).ativos.filter(
        (efeito) => efeito.effectId === primeiro.effectId,
      ),
      3,
      "2026-12-22T12:03:00.000Z",
    )[0]!;
    const resumo = resumirContribuicaoEfeitosXp(
      [primeiro, segundo, expiracaoPrimeiro],
      3,
    );
    assert.deepEqual(resumo.get("char1"), { controle: 4, suporte: 0 },
      "a primeira origem recebe as rodadas 1 e 2 que já estavam cobertas");
    assert.deepEqual(resumo.get("char3"), { controle: 5, suporte: 0 },
      "a segunda origem recebe apenas a rodada 3, não a sobreposição na rodada 2");
  });

  it("rejeita replay com requestId duplicado e expiração antecipada", () => {
    const aplicado = baseEvento();
    const replay = baseEvento({
      ...aplicado,
      motivo: "Tentativa de replay divergente.",
    });
    assert.ok(projetarEfeitosXp([aplicado, replay], 2).invalidos.includes("evento_efeito_request_duplicado"));

    const expiracaoAntecipada = baseEvento({
      evento: "expirado",
      requestId: "efeito:request-0003",
      solicitacaoHash: "d".repeat(64),
      rodada: 2,
      motivo: "Expiração antecipada.",
    });
    assert.equal(eventoEfeitoXpSchema.safeParse(expiracaoAntecipada).success, false);
  });
});
