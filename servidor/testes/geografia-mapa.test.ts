import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { projetarGeografiaMapa } from "../src/lib/geografia-mapa.js";

describe("projeção GPS Earth do Atlas", () => {
  it("devolve coordenadas e créditos geográficos por allowlist", () => {
    const resultado = projetarGeografiaMapa({
      geografia: {
        lat: 40.7484, lon: -73.9857, city: "New York", country: "United States",
        catalogCity: "New York", displayName: "Empire State Building",
        osmType: "way", osmId: "12345", segredoInterno: "não deve sair",
      },
      imagemCenaFileId: "imagem-1",
      imagemReferencia: {
        sourcePageUrl: "https://commons.wikimedia.org/wiki/File:Empire_State_Building_NY.jpg",
        author: "GK12", license: "CC0 1.0",
        licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
        tokenPrivado: "não deve sair",
      },
      notasMestre: "não deve sair",
    });

    assert.deepEqual(resultado, {
      lat: 40.7484,
      lon: -73.9857,
      provider: null,
      precision: null,
      retrievedAt: null,
      accuracyMeters: null,
      city: "New York",
      country: "United States",
      catalogCity: "New York",
      displayName: "Empire State Building",
      osmType: "way",
      osmId: "12345",
      attribution: "© OpenStreetMap contributors · ODbL",
      imageFileId: "imagem-1",
      imagemReferencia: {
        sourcePageUrl: "https://commons.wikimedia.org/wiki/File:Empire_State_Building_NY.jpg",
        author: "GK12",
        license: "CC0 1.0",
        licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
      },
    });
  });

  it("não permite links de crédito fora dos domínios esperados", () => {
    const resultado = projetarGeografiaMapa({
      geografia: { lat: 0, lon: 0 },
      imagemReferencia: {
        sourcePageUrl: "https://example.com/file",
        author: "Autor",
        license: "CC BY 4.0",
        licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
      },
    });
    assert.equal(resultado?.imagemReferencia?.sourcePageUrl, null);
    assert.equal(resultado?.imagemReferencia?.licenseUrl, null);
  });

  it("rejeita coordenadas ausentes, texto ou fora do intervalo", () => {
    assert.equal(projetarGeografiaMapa({ geografia: { lat: "40.7", lon: -73 } }), null);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: 91, lon: -73 } }), null);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: 40, lon: -181 } }), null);
    assert.equal(projetarGeografiaMapa({ geografia: null }), null);
    assert.equal(projetarGeografiaMapa(null), null);
  });

  it("preserva proveniência e tipo de precisão sem confundir geocodificação com GPS ao vivo", () => {
    const resultado = projetarGeografiaMapa({
      geografia: {
        lat: -23.5505,
        lon: -46.6333,
        provider: "nominatim",
        precision: "feature_geocoded",
        retrievedAt: "2026-12-30T12:00:00.000Z",
      },
    });

    assert.equal(resultado?.provider, "nominatim");
    assert.equal(resultado?.precision, "feature_geocoded");
    assert.equal(resultado?.retrievedAt, "2026-12-30T12:00:00.000Z");
    assert.equal(resultado?.accuracyMeters, null);
  });

  it("mantém coordenadas válidas nos limites WGS84 e rejeita valores não finitos", () => {
    assert.equal(projetarGeografiaMapa({ geografia: { lat: 90, lon: 180 } })?.lat, 90);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: -90, lon: -180 } })?.lon, -180);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: Number.NaN, lon: 0 } }), null);
    assert.equal(projetarGeografiaMapa({ geografia: { lat: 0, lon: Number.POSITIVE_INFINITY } }), null);
  });

});
