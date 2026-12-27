import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFile } from "node:fs/promises";
import { localizarCampanhaAtlas } from "./atlas-earth-campaigns.mjs";

const campaignFixture = JSON.parse(await readFile(new URL("../fixtures/geografia/atlas-earth-campanhas.json", import.meta.url), "utf8"));
const locationFixture = JSON.parse(await readFile(new URL("../fixtures/geografia/atlas-earth-locais.json", import.meta.url), "utf8"));

const spec = {
  key: "sao-paulo",
  name: "Atlas Earth — São Paulo",
  marker: "[[MESTRERPG_ATLAS_EARTH_V1:city=sao-paulo]]",
};

describe("provisionamento idempotente das campanhas GPS Earth", () => {
  it("reutiliza a campanha Atlas correta pelo marcador e ID estável", () => {
    const campanha = {
      id: "campaign-sp-1",
      name: spec.name,
      description: "Campanha de mapa. " + spec.marker,
    };
    assert.equal(localizarCampanhaAtlas([campanha], spec), campanha);
  });

  it("retorna null quando a campanha ainda precisa ser criada", () => {
    assert.equal(localizarCampanhaAtlas([], spec), null);
  });

  it("não adota campanha manual apenas por ter o mesmo nome", () => {
    const manual = {
      id: "campaign-manual",
      name: spec.name,
      description: "Campanha criada manualmente pelo Mestre.",
    };
    assert.throws(
      () => localizarCampanhaAtlas([manual], spec),
      /sem o marcador Atlas esperado/,
    );
    assert.equal(manual.description, "Campanha criada manualmente pelo Mestre.");
  });

  it("rejeita marcadores duplicados para evitar campanhas Atlas ambíguas", () => {
    const campaigns = [1, 2].map((n) => ({
      id: "campaign-" + n,
      name: spec.name,
      description: spec.marker,
    }));
    assert.throws(
      () => localizarCampanhaAtlas(campaigns, spec),
      /Mais de uma campanha contém o marcador/,
    );
  });

  it("define exatamente duas campanhas independentes com marcadores únicos", () => {
    assert.equal(campaignFixture.campaigns.length, 2);
    assert.equal(new Set(campaignFixture.campaigns.map((item) => item.key)).size, 2);
    assert.equal(new Set(campaignFixture.campaigns.map((item) => item.marker)).size, 2);
    assert.equal(new Set(campaignFixture.campaigns.map((item) => item.name)).size, 2);
  });

  it("vincula seis locais do catálogo à campanha correta de cada cidade", () => {
    for (const campaign of campaignFixture.campaigns) {
      const city = locationFixture.cities.find((item) => item.city === campaign.catalogCity);
      assert.ok(city, "Catálogo geográfico ausente para " + campaign.catalogCity);
      assert.equal(city.country, campaign.country);
      assert.equal(city.places.length, 6, "Esperados seis pontos em " + campaign.catalogCity);
    }
  });

  it("rejeita marcador associado a nome divergente", () => {
    const campanha = {
      id: "campaign-sp-1",
      name: "Nome alterado",
      description: spec.marker,
    };
    assert.throws(
      () => localizarCampanhaAtlas([campanha], spec),
      /nome ou ID inconsistente/,
    );
  });
});
