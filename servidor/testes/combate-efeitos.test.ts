import assert from "node:assert/strict";
import test from "node:test";

import {
  aplicarModificadorEfeitosD10AoPool,
  calcularModificadorEfeitosD10,
  reconstruirEfeitosCombate,
  resumirEfeitosPorRodadaXp,
  validarParametrosAplicacaoEfeito,
  type DefinicaoEfeitoCombate,
  type EventoEfeitoCombate,
} from "../src/lib/combate-efeitos.js";

const definicao = (overrides: Partial<DefinicaoEfeitoCombate> = {}): DefinicaoEfeitoCombate => ({
  key: "controle_raiz",
  categoria: "controle",
  unidade: "nivel",
  magnitudesPermitidas: [1, 2, 3],
  duracaoMaximaRodadas: 4,
  politicaEmpilhamento: "rejeitar",
  ...overrides,
});

const aplicado = (
  overrides: Partial<Extract<EventoEfeitoCombate, { tipo: "efeito_aplicado" }>> = {},
): Extract<EventoEfeitoCombate, { tipo: "efeito_aplicado" }> => {
  const d = definicao();
  return {
    tipo: "efeito_aplicado",
    testId: "test-1",
    requestId: "efeito-request-0001",
    sequence: 1,
    rodada: 1,
    effectId: "effect-1",
    encounterId: "encounter-1",
    sourceActorId: "actor-source",
    sourceCharacterId: "character-source",
    targetActorId: "actor-target",
    targetCharacterId: "character-target",
    effectKey: d.key,
    ruleSetId: "ruleset-1",
    ruleSetFingerprint: "sha256:ruleset-v1",
    categoria: d.categoria,
    categoriaAcao: "controle",
    unidade: d.unidade,
    magnitude: 2,
    duracaoRodadas: 3,
    expiraAposRodada: 3,
    definicao: d,
    ...overrides,
  };
};

test("efeito ativo conta uma vez por alvo/rodada e encerra na duração registrada", () => {
  const controle = aplicado();
  const suporteDef = definicao({
    key: "suporte_escudo",
    categoria: "suporte",
    unidade: "camadas",
    politicaEmpilhamento: "acumular",
  });
  const suporte = aplicado({
    requestId: "efeito-request-0002",
    sequence: 2,
    effectId: "effect-2",
    rodada: 2,
    effectKey: suporteDef.key,
    categoria: suporteDef.categoria,
    unidade: suporteDef.unidade,
    definicao: suporteDef,
    duracaoRodadas: 2,
    expiraAposRodada: 3,
  });

  const estados = reconstruirEfeitosCombate([controle, suporte], 2);
  assert.equal(estados.length, 2);
  assert.equal(estados[0].duracaoEfetivaRodadas, 2);
  assert.deepEqual(resumirEfeitosPorRodadaXp(estados, 2), {
    alvosControleConfirmados: 2,
    alvosSuporteConfirmados: 1,
  });
});

test("empilhamento acumulável não multiplica XP no mesmo alvo e rodada", () => {
  const primeiro = aplicado({
    definicao: definicao({ politicaEmpilhamento: "acumular" }),
  });
  const segundo = aplicado({
    requestId: "efeito-request-0002",
    sequence: 2,
    effectId: "effect-2",
    effectKey: "controle_raiz_secundario",
    definicao: definicao({ key: "controle_raiz_secundario", politicaEmpilhamento: "acumular" }),
  });
  const estados = reconstruirEfeitosCombate([primeiro, segundo], 1);
  assert.equal(resumirEfeitosPorRodadaXp(estados, 1).alvosControleConfirmados, 1);
});

test("efeito expira na última rodada completa e não pontua depois dela", () => {
  const aplicacao = aplicado({
    rodada: 2,
    duracaoRodadas: 2,
    expiraAposRodada: 3,
  });
  const expiracao: EventoEfeitoCombate = {
    tipo: "efeito_expirado",
    encounterId: "encounter-1",
    requestId: "efeito-request-0002",
    sequence: 2,
    rodada: 4,
    effectId: "effect-1",
  };

  const estados = reconstruirEfeitosCombate([aplicacao, expiracao], 4);
  assert.equal(estados[0].estado, "expirado");
  assert.equal(estados[0].duracaoEfetivaRodadas, 2);
  assert.equal(resumirEfeitosPorRodadaXp(estados, 4).alvosControleConfirmados, 2);
});

test("renovação só é aceita pela política do ruleset e atualiza a expiração", () => {
  const d = definicao({ politicaEmpilhamento: "renovar" });
  const aplicacao = aplicado({
    definicao: d,
    duracaoRodadas: 1,
    expiraAposRodada: 1,
  });
  const renovacao: EventoEfeitoCombate = {
    tipo: "efeito_renovado",
    encounterId: "encounter-1",
    requestId: "efeito-request-0002",
    sequence: 2,
    rodada: 1,
    effectId: "effect-1",
    duracaoRodadas: 3,
    expiraAposRodada: 3,
  };

  const estados = reconstruirEfeitosCombate([aplicacao, renovacao], 2);
  assert.equal(estados[0].expiraAposRodada, 3);
  assert.equal(estados[0].duracaoEfetivaRodadas, 2);
});

test("remoção encerra a contagem sem apagar o histórico", () => {
  const aplicacao = aplicado();
  const remocao: EventoEfeitoCombate = {
    tipo: "efeito_removido",
    encounterId: "encounter-1",
    requestId: "efeito-request-0002",
    sequence: 2,
    rodada: 2,
    effectId: "effect-1",
    motivo: "O Mestre encerrou o efeito.",
  };
  const estados = reconstruirEfeitosCombate([aplicacao, remocao], 4);
  assert.equal(estados[0].estado, "removido");
  assert.equal(estados[0].duracaoEfetivaRodadas, 2);
});

test("resistência registra tentativa mas não cria duração nem XP", () => {
  const resistente: EventoEfeitoCombate = {
    tipo: "efeito_resistido",
    testId: "test-1",
    requestId: "efeito-request-0001",
    sequence: 1,
    rodada: 1,
    effectId: "effect-resistido",
    encounterId: "encounter-1",
    sourceActorId: "actor-source",
    sourceCharacterId: "character-source",
    targetActorId: "actor-target",
    targetCharacterId: "character-target",
    effectKey: "controle_raiz",
    ruleSetId: "ruleset-1",
    ruleSetFingerprint: "sha256:ruleset-v1",
    categoria: "controle",
    categoriaAcao: "controle",
    motivo: "Resistência confirmada pelo Mestre.",
  };
  const estados = reconstruirEfeitosCombate([resistente], 1);
  assert.equal(estados[0].estado, "resistido");
  assert.equal(estados[0].duracaoEfetivaRodadas, 0);
  assert.equal(resumirEfeitosPorRodadaXp(estados, 1).alvosControleConfirmados, 0);
});

test("bloqueia duplicação quando a política não permite empilhamento", () => {
  const primeiro = aplicado();
  const segundo = aplicado({
    requestId: "efeito-request-0002",
    sequence: 2,
    effectId: "effect-2",
  });
  assert.throws(
    () => reconstruirEfeitosCombate([primeiro, segundo], 1),
    /politica_empilhamento_violada/,
  );
});

test("pool D10 limita bônus a 30 e penalidades a zero, registrando o delta efetivo", () => {
  assert.deepEqual(aplicarModificadorEfeitosD10AoPool(28, 5), {
    dadosFinais: 30,
    modificadorAplicado: 2,
  });
  assert.deepEqual(aplicarModificadorEfeitosD10AoPool(2, -5), {
    dadosFinais: 0,
    modificadorAplicado: -2,
  });
  assert.deepEqual(aplicarModificadorEfeitosD10AoPool(30, 3), {
    dadosFinais: 30,
    modificadorAplicado: 0,
  });
  assert.throws(
    () => aplicarModificadorEfeitosD10AoPool(31, 0),
    /pool_modificador_d10_invalido/,
  );
});

test("modificadores D10 só contam enquanto o efeito está ativo no alvo", () => {
  const buff = definicao({
    key: "forca_aprimorada",
    categoria: "buff",
    unidade: "dados",
    magnitudesPermitidas: [1, 2],
    politicaEmpilhamento: "acumular",
    modificadorD10: "bonus_dados",
  });
  const eventoBuff = aplicado({
    requestId: "efeito-buff-d10-0001",
    sequence: 1,
    effectId: "effect-buff-d10",
    effectKey: buff.key,
    categoria: "buff",
    unidade: "dados",
    magnitude: 2,
    duracaoRodadas: 2,
    expiraAposRodada: 2,
    definicao: buff,
  });
  const debuff = definicao({
    key: "fraqueza",
    categoria: "debuff",
    unidade: "dados",
    magnitudesPermitidas: [1],
    politicaEmpilhamento: "acumular",
    modificadorD10: "penalidade_dados",
  });
  const eventoDebuff = aplicado({
    requestId: "efeito-debuff-d10-0001",
    sequence: 2,
    effectId: "effect-debuff-d10",
    effectKey: debuff.key,
    categoria: "debuff",
    unidade: "dados",
    magnitude: 1,
    duracaoRodadas: 2,
    expiraAposRodada: 2,
    definicao: debuff,
  });
  const estados = reconstruirEfeitosCombate([eventoBuff, eventoDebuff], 1);
  assert.equal(calcularModificadorEfeitosD10(estados, "character-target", 1), 1);
  assert.equal(calcularModificadorEfeitosD10(estados, "character-other", 1), 0);
  assert.equal(calcularModificadorEfeitosD10(estados, "character-target", 3), 0);
  const removed: EventoEfeitoCombate = {
    tipo: "efeito_removido",
    encounterId: "encounter-1",
    requestId: "efeito-buff-d10-removido",
    sequence: 3,
    rodada: 1,
    effectId: "effect-buff-d10",
    motivo: "O Mestre removeu o benefício.",
  };
  const estadosComRemocao = reconstruirEfeitosCombate([eventoBuff, eventoDebuff, removed], 1);
  assert.equal(calcularModificadorEfeitosD10(estadosComRemocao, "character-target", 1), -1);
});

test("modificadores D10 exigem buff/bonus ou debuff/penalidade com unidade dados e magnitude inteira", () => {
  const bonus = definicao({
    key: "forca_aprimorada",
    categoria: "buff",
    unidade: "dados",
    magnitudesPermitidas: [1, 2],
    modificadorD10: "bonus_dados",
  });
  assert.doesNotThrow(() => validarParametrosAplicacaoEfeito({
    definicao: bonus, effectKey: bonus.key, categoria: bonus.categoria,
    categoriaAcao: "controle", unidade: bonus.unidade, magnitude: 1, duracaoRodadas: 2,
  }));
  const penalidade = definicao({
    key: "fraqueza",
    categoria: "debuff",
    unidade: "dados",
    magnitudesPermitidas: [1],
    modificadorD10: "penalidade_dados",
  });
  assert.doesNotThrow(() => validarParametrosAplicacaoEfeito({
    definicao: penalidade, effectKey: penalidade.key, categoria: penalidade.categoria,
    categoriaAcao: "suporte", unidade: penalidade.unidade, magnitude: 1, duracaoRodadas: 2,
  }));
  assert.throws(() => validarParametrosAplicacaoEfeito({
    definicao: { ...bonus, categoria: "debuff" }, effectKey: bonus.key,
    categoria: "debuff", categoriaAcao: "controle", unidade: "dados", magnitude: 1, duracaoRodadas: 2,
  }), /definicao_efeito_combate_invalida/);
  assert.throws(() => validarParametrosAplicacaoEfeito({
    definicao: { ...bonus, magnitudesPermitidas: [1.5] }, effectKey: bonus.key,
    categoria: "buff", categoriaAcao: "controle", unidade: "dados", magnitude: 1.5, duracaoRodadas: 2,
  }), /definicao_efeito_combate_invalida/);
});

test("magnitude, unidade, categoria e duração precisam respeitar a definição do ruleset", () => {
  const d = definicao();
  assert.throws(() => validarParametrosAplicacaoEfeito({
    definicao: d, effectKey: d.key, categoria: d.categoria,
    categoriaAcao: "controle",
    unidade: d.unidade, magnitude: 9, duracaoRodadas: 2,
  }), /magnitude_efeito_fora_do_ruleset/);
  assert.throws(() => validarParametrosAplicacaoEfeito({
    definicao: d, effectKey: d.key, categoria: d.categoria,
    categoriaAcao: "controle",
    unidade: "pontos", magnitude: 2, duracaoRodadas: 2,
  }), /unidade_efeito_divergente/);
  assert.throws(() => validarParametrosAplicacaoEfeito({
    definicao: d, effectKey: d.key, categoria: d.categoria,
    categoriaAcao: "controle",
    unidade: d.unidade, magnitude: 2, duracaoRodadas: 5,
  }), /duracao_efeito_fora_do_ruleset/);
});
