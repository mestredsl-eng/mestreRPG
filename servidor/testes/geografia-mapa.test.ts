import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { projetarGeografiaMapa } from "../src/lib/geografia-mapa.js";

describe("projeção geográfica para NPCs e Atlas Earth", () => {
  it("projeta apenas coordenadas, proveniência e créditos permitidos", () => {
    const result = projetarGeografiaMapa({
      geografia: {
        lat: -23.5505, lon: -46.6333, provider: "nominatim",
        precision: "feature_geocoded", retrievedAt: "2026-12-30T12:00:00.000Z",
        accuracyMeters: null, catalogCity: "São Paulo", country: "Brasil",
        segredo: "não expor",
      },
      notasMestre: "não expor",
      imagemReferencia: {
        sourcePageUrl: "https://commons.wikimedia.org/wiki/File:Example.jpg",
        author: "Autoria", license: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      },
    });
    assert.equal(result?.lat, -23.5505);
    assert.equal(result?.lon, -46.6333);
    assert.equal(result?.precision, "feature_geocoded");
    assert.equal(result?.accuracyMeters, null);
    assert.equal(result?.catalogCity, "São Paulo");
    assert.equal(result?.imagemReferencia?.author, "Autoria");
    assert.equal("segredo" in (result ?? {}), false);
  });

  it("rejeita coordenadas ausentes, inválidas e não finitas", () => {
    assert.equal(projetarGeografiaMapa(null), null);
    assert.equal(projetarGeografiaMapa({ geografia: null }), null);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: "40", lon: -73 } }), null);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: 91, lon: 0 } }), null);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: 0, lon: -181 } }), null);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: Number.NaN, lon: 0 } }), null);
  });

  it("não aceita links de atribuição fora dos domínios oficiais", () => {
    const result = projetarGeografiaMapa({
      geografia: { lat: 0, lon: 0 },
      imagemReferencia: {
        sourcePageUrl: "https://example.com/file",
        author: "Autor",
        license: "CC BY",
        licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
      },
    });
    assert.equal(result?.imagemReferencia?.sourcePageUrl, null);
    assert.equal(result?.imagemReferencia?.licenseUrl, null);
  });

  it("não inventa precisão quando a fonte não a informa", () => {
    const result = projetarGeografiaMapa({ geografia: { lat: 40.7, lon: -74 } });
    assert.equal(result?.accuracyMeters, null);
    assert.equal(result?.provider, null);
    assert.equal(result?.retrievedAt, null);
  });
});
