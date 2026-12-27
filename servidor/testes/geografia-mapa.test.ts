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
});
