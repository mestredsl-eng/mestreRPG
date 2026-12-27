import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { localizarCampanhaAtlas } from "./atlas-earth-campaigns.mjs";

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
