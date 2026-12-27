import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const campanhas = JSON.parse(await readFile(
  new URL("../fixtures/geografia/atlas-earth-campanhas.json", import.meta.url),
  "utf8",
));
const catalogo = JSON.parse(await readFile(
  new URL("../fixtures/geografia/atlas-earth-locais.json", import.meta.url),
  "utf8",
));

describe("perfis das campanhas Atlas Earth", () => {
  it("define exatamente as campanhas São Paulo e Nova York", () => {
    assert.deepEqual(
      campanhas.campaigns.map((campanha) => campanha.name),
      ["São Paulo", "Nova York"],
    );
  });

  it("mantém chaves e marcadores de campanha únicos", () => {
    assert.equal(new Set(campanhas.campaigns.map((item) => item.key)).size, 2);
    assert.equal(new Set(campanhas.campaigns.map((item) => item.marker)).size, 2);
    assert.ok(campanhas.campaigns.every((item) => item.marker.startsWith("[[MESTRERPG_ATLAS_EARTH_V1:")));
  });

  it("associa São Paulo aos seis pontos brasileiros", () => {
    const campanha = campanhas.campaigns.find((item) => item.name === "São Paulo");
    const cidade = catalogo.cities.find((item) => item.city === "São Paulo");
    assert.ok(campanha);
    assert.ok(cidade);
    assert.equal(cidade.country, "Brasil");
    assert.equal(cidade.places.length, 6);
    assert.equal(campanha.catalogCity, cidade.city);
    assert.equal(campanha.country, cidade.country);
  });

  it("associa Nova York aos seis pontos dos Estados Unidos", () => {
    const campanha = campanhas.campaigns.find((item) => item.name === "Nova York");
    const cidade = catalogo.cities.find((item) => item.city === "New York");
    assert.ok(campanha);
    assert.ok(cidade);
    assert.equal(cidade.country, "United States");
    assert.equal(cidade.places.length, 6);
    assert.equal(campanha.catalogCity, cidade.city);
    assert.equal(campanha.country, cidade.country);
  });

  it("não repete a chave de nenhum ponto do catálogo", () => {
    const chaves = catalogo.cities.flatMap((cidade) => cidade.places.map((ponto) => ponto.key));
    assert.equal(chaves.length, 12);
    assert.equal(new Set(chaves).size, 12);
  });
});
