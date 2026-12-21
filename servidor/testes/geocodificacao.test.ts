import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  criarGeocodificadorNominatim,
  GeocodificadorError,
} from "../src/lib/geocodificacao.js";

const item = {
  display_name: "Praça da Sé, São Paulo, Brasil",
  lat: "-23.5505",
  lon: "-46.6333",
  osm_type: "way",
  osm_id: 123,
  class: "leisure",
  category: "park",
  address: { city: "São Paulo", country: "Brasil" },
};

describe("geocodificação Nominatim", () => {
  it("normaliza coordenadas, metadados e endereço sem expor o objeto bruto", async () => {
    let chamadas = 0;
    const geocoder = criarGeocodificadorNominatim({
      endpoint: "https://nominatim.example/search",
      userAgent: "Teste MestreRPG",
      minIntervalMs: 0,
      fetchImpl: async (url, init) => {
        chamadas++;
        assert.match(String(url), /format=jsonv2/);
        assert.match(String(url), /addressdetails=1/);
        assert.equal(new Headers(init?.headers).get("user-agent"), "Teste MestreRPG");
        return new Response(JSON.stringify([item]), { status: 200 });
      },
    });
    const resultado = await geocoder.buscar(" Praça da Sé ");
    assert.deepEqual(resultado, [{
      displayName: item.display_name,
      lat: -23.5505,
      lon: -46.6333,
      osmType: "way",
      osmId: "123",
      osmClass: "leisure",
      osmCategory: "park",
      city: "São Paulo",
      country: "Brasil",
    }]);
    const repetido = await geocoder.buscar("praça da sé");
    assert.deepEqual(repetido, resultado);
    assert.equal(chamadas, 1);
    resultado[0]!.displayName = "mutação local";
    assert.equal((await geocoder.buscar("PRAÇA DA SÉ"))[0]!.displayName, item.display_name);
  });

  it("rejeita consultas fora do limite sem chamar o provedor", async () => {
    let chamadas = 0;
    const geocoder = criarGeocodificadorNominatim({
      minIntervalMs: 0,
      fetchImpl: async () => { chamadas++; return new Response("[]"); },
    });
    await assert.rejects(() => geocoder.buscar("  "), (e) =>
      e instanceof GeocodificadorError && e.code === "consulta_invalida");
    await assert.rejects(() => geocoder.buscar("x".repeat(161)), (e) =>
      e instanceof GeocodificadorError && e.code === "consulta_invalida");
    assert.equal(chamadas, 0);
  });

  it("descarta coordenadas e identificadores inválidos e limita a seis resultados", async () => {
    const lista = [
      ...Array.from({ length: 8 }, (_, i) => ({ ...item, osm_id: i + 1 })),
      { ...item, lat: "NaN" },
      { ...item, osm_id: null },
    ];
    const geocoder = criarGeocodificadorNominatim({
      minIntervalMs: 0,
      fetchImpl: async () => new Response(JSON.stringify(lista)),
    });
    const r = await geocoder.buscar("São Paulo");
    assert.equal(r.length, 6);
    assert.deepEqual(r.map((x) => x.osmId), ["1", "2", "3", "4", "5", "6"]);
  });

  it("mapeia limite do provedor e respostas indisponíveis", async () => {
    const limite = criarGeocodificadorNominatim({
      minIntervalMs: 0, fetchImpl: async () => new Response("", { status: 429 }),
    });
    await assert.rejects(() => limite.buscar("Brasília"), (e) =>
      e instanceof GeocodificadorError && e.code === "provedor_limite");
    const indisponivel = criarGeocodificadorNominatim({
      minIntervalMs: 0, fetchImpl: async () => new Response("", { status: 503 }),
    });
    await assert.rejects(() => indisponivel.buscar("Brasília"), (e) =>
      e instanceof GeocodificadorError && e.code === "provedor_indisponivel");
  });
});
