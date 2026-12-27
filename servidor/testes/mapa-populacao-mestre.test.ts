import assert from "node:assert/strict";
import test from "node:test";
import { projetarEstadoNpcMapa, projetarGeometriaTrechoNpc, participaCamadaVivaNpc } from "../src/lib/mapa-populacao-mestre.js";

test("projeção expõe atividade e etapa atual sem devolver ficha ou segredos", () => {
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
      passo: 0,
      motivo: "rota_validada",
      placeIds: ["place-atual", "place-proxima", "place-destino"],
      routeIds: ["rota-1", "rota-2"],
    },
  }, "place-atual");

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
      proximoPlaceId: "place-proxima",
      passo: 0,
      totalEtapas: 2,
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
      proximoPlaceId: null,
      passo: null,
      totalEtapas: null,
      motivo: "sem_eta_canonico",
    },
  });
});

test("próxima aresta só é projetada quando viagem coincide com o lugar atual", () => {
  const viagem = {
    __viagem: {
      status: "em_transito",
      destinoPlaceId: "destino",
      placeIds: ["origem", "proxima", "destino"],
      routeIds: ["r1", "r2"],
      passo: 0,
    },
  };
  assert.equal(projetarEstadoNpcMapa(viagem, "origem").deslocamento?.proximoPlaceId, "proxima");
  assert.equal(projetarEstadoNpcMapa(viagem, "outro-lugar").deslocamento?.proximoPlaceId, null);
  assert.equal(projetarEstadoNpcMapa({
    __viagem: { ...viagem.__viagem, routeIds: ["r1"] },
  }, "origem").deslocamento?.proximoPlaceId, null);
  assert.equal(projetarEstadoNpcMapa({
    __viagem: { ...viagem.__viagem, passo: 2 },
  }, "origem").deslocamento?.proximoPlaceId, null);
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

test("geometria do trecho usa a rota canônica e respeita o sentido da viagem", () => {
  const aresta = {
    id: "rota-1",
    origemPlaceId: "origem",
    destinoPlaceId: "destino",
    sentido: "bidirecional",
    mapaFileId: "mapa-1",
    geometria: [{ x: 0.1, y: 0.2 }, { x: 0.35, y: 0.45 }, { x: 0.8, y: 0.9 }],
  };
  const direta = projetarGeometriaTrechoNpc(aresta, "origem", "destino");
  assert.deepEqual(direta, {
    routeId: "rota-1", mapaFileId: "mapa-1",
    pontos: [{ x: 0.1, y: 0.2 }, { x: 0.35, y: 0.45 }, { x: 0.8, y: 0.9 }],
  });
  const reversa = projetarGeometriaTrechoNpc(aresta, "destino", "origem");
  assert.deepEqual(reversa?.pontos, [{ x: 0.8, y: 0.9 }, { x: 0.35, y: 0.45 }, { x: 0.1, y: 0.2 }]);
  assert.equal(projetarGeometriaTrechoNpc({ ...aresta, sentido: "origem_para_destino" }, "destino", "origem"), null);
  assert.equal(projetarGeometriaTrechoNpc({ ...aresta, mapaFileId: null }, "origem", "destino"), null);
  assert.equal(projetarGeometriaTrechoNpc({ ...aresta, geometria: [{ x: 0.5, y: 0.5 }] }, "origem", "destino"), null);
  assert.equal(projetarGeometriaTrechoNpc(aresta, "origem", "outro-destino"), null);
});



test("camada viva não desenha NPC morto, arquivado ou fora do estado jogável", () => {
  assert.equal(participaCamadaVivaNpc("aprovada", {}, false), true);
  assert.equal(participaCamadaVivaNpc("reaberta", {}, false), true);
  assert.equal(participaCamadaVivaNpc("rascunho", {}, false), false);
  assert.equal(participaCamadaVivaNpc("bloqueada", {}, false), false);
  assert.equal(participaCamadaVivaNpc("arquivado", {}, false), false);
  assert.equal(participaCamadaVivaNpc("aprovada", { __morte: [{ em: "2026-12-19T12:00:00.000Z", revertidaEm: null }] }, false), false);
  assert.equal(participaCamadaVivaNpc("aprovada", { __morte: [{ em: "2026-12-19T12:00:00.000Z", revertidaEm: "2026-12-19T13:00:00.000Z" }] }, false), true);
  assert.equal(participaCamadaVivaNpc("aprovada", {}, true), false);
});


test("referência de mapa só é projetada quando o arquivo pertence à campanha", async () => {
  const { projetarMapaFileIdDaCampanha } = await import("../src/lib/mapa-populacao-mestre.js");
  const arquivosDaCampanha = new Set(["arquivo-campanha-atual"]);
  assert.equal(projetarMapaFileIdDaCampanha("arquivo-campanha-atual", arquivosDaCampanha), "arquivo-campanha-atual");
  assert.equal(projetarMapaFileIdDaCampanha("arquivo-outra-campanha", arquivosDaCampanha), null);
  assert.equal(projetarMapaFileIdDaCampanha(null, arquivosDaCampanha), null);
});
