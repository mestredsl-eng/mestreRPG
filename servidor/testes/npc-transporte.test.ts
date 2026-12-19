import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calcularDuracaoNpcPorAresta,
  distanciasFisicasEmKm,
  ordenarOpcoesTransporteNpc,
  proximaPartidaTransportePublico,
  type OpcaoTransporteNpc,
} from "../src/lib/npc-transporte.js";

describe("N-VIVO-5 — estimativa e escolha de transporte", () => {
  it("distribui o ETA pelas arestas sem perder milissegundos", () => {
    const resultado = calcularDuracaoNpcPorAresta([1, 2, 3], 60);
    assert.ok(resultado);
    assert.equal(resultado.etaMs, 360_000);
    assert.equal(resultado.duracaoPorArestaMs.reduce((soma, valor) => soma + valor, 0), resultado.etaMs);
    assert.equal(resultado.duracaoPorArestaMs.length, 3);
    assert.ok(resultado.duracaoPorArestaMs.every((valor) => Number.isSafeInteger(valor) && valor > 0));
  });

  it("preserva soma exata com distâncias fracionárias e desempate estável", () => {
    const resultado = calcularDuracaoNpcPorAresta([0.1, 0.2, 0.7], 37);
    assert.ok(resultado);
    assert.equal(resultado.duracaoPorArestaMs.reduce((soma, valor) => soma + valor, 0), resultado.etaMs);
    assert.ok(resultado.duracaoPorArestaMs.every((valor) => valor > 0));
  });

  it("converte somente distâncias físicas positivas e inteiras de metros para km", () => {
    assert.deepEqual(distanciasFisicasEmKm([1000, 1250, 500]), [1, 1.25, 0.5]);
    assert.equal(distanciasFisicasEmKm([]), null);
    assert.equal(distanciasFisicasEmKm([null]), null);
    assert.equal(distanciasFisicasEmKm([1000, undefined]), null);
    assert.equal(distanciasFisicasEmKm([0]), null);
    assert.equal(distanciasFisicasEmKm([-5]), null);
    assert.equal(distanciasFisicasEmKm([1.5]), null);
    assert.deepEqual(distanciasFisicasEmKm([100_000_000]), [100_000]);
    assert.equal(distanciasFisicasEmKm([100_000_001]), null);
    assert.equal(distanciasFisicasEmKm([Number.MAX_SAFE_INTEGER]), null);
  });

  it("recusa ETA quando faltam velocidade ou distâncias físicas válidas", () => {
    assert.equal(calcularDuracaoNpcPorAresta([], 5), null);
    assert.equal(calcularDuracaoNpcPorAresta([1], 0), null);
    assert.equal(calcularDuracaoNpcPorAresta([1], -5), null);
    assert.equal(calcularDuracaoNpcPorAresta([1, 0], 5), null);
    assert.equal(calcularDuracaoNpcPorAresta([1, Number.NaN], 5), null);
    assert.equal(calcularDuracaoNpcPorAresta([1], Number.POSITIVE_INFINITY), null);
  });

  it("usa somente a próxima partida válida e futura do cadastro de transporte público", () => {
    assert.equal(proximaPartidaTransportePublico([300, 100, 200, 200, "400", -1], 150, 50), 200);
    assert.equal(proximaPartidaTransportePublico([100, 120], 120, 30), 120);
    assert.equal(proximaPartidaTransportePublico([100, 110], 111, 30), null);
    assert.equal(proximaPartidaTransportePublico("100,200", 100, 30), null);
    assert.equal(proximaPartidaTransportePublico([100], 100, 0), null);
    assert.equal(proximaPartidaTransportePublico([Number.MAX_SAFE_INTEGER], 100, 100), null);
  });

  it("prioriza menor ETA, depois menor custo e desempate determinístico", () => {
    const opcoes: OpcaoTransporteNpc[] = [
      { modo: "app_transporte", km: 4, etaMs: 600_000, custoCents: 500, duracaoPorArestaMs: [600_000], vehicleId: "v-app", driverId: "d1", rideId: null, tripId: null, bookingId: null, transitRouteId: null, inicioMundoMs: null },
      { modo: "veiculo_proprio", km: 4, etaMs: 500_000, custoCents: 300, duracaoPorArestaMs: [500_000], vehicleId: "v-own", driverId: null, rideId: null, tripId: null, bookingId: null, transitRouteId: null, inicioMundoMs: null },
      { modo: "transporte_publico", km: null, etaMs: 500_000, custoCents: 100, duracaoPorArestaMs: [300_000], vehicleId: null, driverId: null, rideId: null, tripId: null, bookingId: null, transitRouteId: "route-z", inicioMundoMs: 200_000 },
      { modo: "transporte_publico", km: null, etaMs: 500_000, custoCents: 100, duracaoPorArestaMs: [300_000], vehicleId: null, driverId: null, rideId: null, tripId: null, bookingId: null, transitRouteId: "route-a", inicioMundoMs: 200_000 },
    ];

    const ordenadas = ordenarOpcoesTransporteNpc(opcoes);
    assert.deepEqual(ordenadas.map((opcao) => opcao.transitRouteId ?? opcao.vehicleId), [
      "route-a", "route-z", "v-own", "v-app",
    ]);
    assert.equal(opcoes[0].modo, "app_transporte");
  });

  it("não altera a lista original ao ordenar e aceita conjunto vazio", () => {
    const opcoes: OpcaoTransporteNpc[] = [];
    assert.deepEqual(ordenarOpcoesTransporteNpc(opcoes), []);
    assert.equal(opcoes.length, 0);
  });
});
