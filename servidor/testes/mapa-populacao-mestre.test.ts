import assert from "node:assert/strict";
import test from "node:test";
import { projetarEstadoNpcMapa } from "../src/lib/mapa-populacao-mestre.js";

test("projeção expõe atividade e viagem atuais sem devolver a ficha ou segredos", () => {
  const resultado = projetarEstadoNpcMapa({
    nomeSecreto: "não deve aparecer",
    dinheiro: 999999,
    memoria: { segredo: "não deve aparecer" },
    __simulacao: {
      acao: "trabalhar",
      motivo: "expediente",
      mundoMs: 1234,
      desdeMundoMs: 900,
      ultimoAvancoEm: "2026-12-19T05:00:00.000Z",
      cursorNoticiasInternet: { segredo: true },
    },
    __viagem: {
      status: "em_transito",
      finalidade: "trabalho",
      modoTransporte: "caminhada",
      destinoPlaceId: "place-destino",
      passo: 2,
      motivo: "rota_validada",
      routeIds: ["rota-privada"],
    },
  });

  assert.deepEqual(resultado, {
    atividade: {
      acao: "trabalhar",
      motivo: "expediente",
      mundoMs: 1234,
      desdeMundoMs: 900,
      atualizadoEm: "2026-12-19T05:00:00.000Z",
    },
    deslocamento: {
      status: "em_transito",
      finalidade: "trabalho",
      modoTransporte: "caminhada",
      destinoPlaceId: "place-destino",
      passo: 2,
      motivo: "rota_validada",
    },
  });
  assert.equal("nomeSecreto" in resultado, false);
  assert.equal("dinheiro" in resultado, false);
});

test("viagem pendente é identificada e dados incompletos viram null", () => {
  assert.deepEqual(projetarEstadoNpcMapa({
    __viagem: { status: "pendente", motivo: "sem_eta_canonico" },
  }), {
    atividade: {
      acao: null,
      motivo: null,
      mundoMs: null,
      desdeMundoMs: null,
      atualizadoEm: null,
    },
    deslocamento: {
      status: "pendente",
      finalidade: null,
      modoTransporte: null,
      destinoPlaceId: null,
      passo: null,
      motivo: "sem_eta_canonico",
    },
  });
});

test("viagem concluída ou cancelada não aparece como deslocamento atual", () => {
  for (const status of ["concluida", "cancelada", "qualquer-outro"]) {
    assert.equal(projetarEstadoNpcMapa({ __viagem: { status } }).deslocamento, null);
  }
});

test("JSON malformado não quebra a projeção", () => {
  assert.deepEqual(projetarEstadoNpcMapa(null), {
    atividade: {
      acao: null,
      motivo: null,
      mundoMs: null,
      desdeMundoMs: null,
      atualizadoEm: null,
    },
    deslocamento: null,
  });
});
