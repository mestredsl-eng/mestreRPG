import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ofertaAtendeNecessidadeNpc, requestIdCompraNpc } from "../src/lib/npc-comercio.js";

describe("comércio autônomo NPC — seleção segura", () => {
  it("só aceita oferta com necessidade declarada explicitamente", () => {
    assert.equal(ofertaAtendeNecessidadeNpc({ necessidadeNpc: "comer" }, "comer"), true);
    assert.equal(ofertaAtendeNecessidadeNpc({ necessidadeNpc: "beber" }, "comer"), false);
    assert.equal(ofertaAtendeNecessidadeNpc({ category: "comida", name: "Pão" }, "comer"), false);
    assert.equal(ofertaAtendeNecessidadeNpc(null, "comer"), false);
  });

  it("gera requestId determinístico e isolado por NPC, campanha, ciclo e necessidade", () => {
    const a = requestIdCompraNpc("camp-1", "npc-1", 60000, "comer");
    assert.equal(a, requestIdCompraNpc("camp-1", "npc-1", 60000, "comer"));
    assert.notEqual(a, requestIdCompraNpc("camp-1", "npc-2", 60000, "comer"));
    assert.notEqual(a, requestIdCompraNpc("camp-1", "npc-1", 120000, "comer"));
    assert.notEqual(a, requestIdCompraNpc("camp-1", "npc-1", 60000, "beber"));
    assert.ok(a.length >= 8 && a.length <= 120);
  });
});
