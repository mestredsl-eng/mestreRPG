import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { propriedadeElegivelParaMoradiaNpc } from "../src/lib/npc-moradia.js";

describe("moradia autônoma NPC — elegibilidade fail-closed", () => {
  it("aceita casa própria disponível ou compartilhada com moradores", () => {
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p1", tipo: "casa", status: "disponivel", characterId: "npc-1",
      occupantCharacterId: null, worldPlaceId: "place-1",
    }, "npc-1"), true);
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p2", tipo: "apartamento", status: "ocupado", characterId: "npc-1",
      occupantCharacterId: null, worldPlaceId: "place-2",
    }, "npc-1"), true);
  });

  it("aceita contrato de locação já existente do próprio NPC", () => {
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p3", tipo: "apartamento", status: "alugado", characterId: "npc-landlord",
      occupantCharacterId: "npc-1", worldPlaceId: "place-3",
    }, "npc-1"), true);
  });

  it("rejeita vínculo residencial cujo lugar foi arquivado", () => {
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      id: "p5", tipo: "casa", status: "disponivel", characterId: "npc-1",
      occupantCharacterId: null, worldPlaceId: "place-arquivado",
    }, "npc-1", true), false);
  });

  it("rejeita imóvel de terceiro, comercial, sem localização ou locado a outra pessoa", () => {
    const base = {
      id: "p4", tipo: "casa", status: "disponivel", characterId: "npc-2",
      occupantCharacterId: null, worldPlaceId: "place-4",
    };
    assert.equal(propriedadeElegivelParaMoradiaNpc(base, "npc-1"), false);
    assert.equal(propriedadeElegivelParaMoradiaNpc({ ...base, characterId: "npc-1", tipo: "comercial" }, "npc-1"), false);
    assert.equal(propriedadeElegivelParaMoradiaNpc({ ...base, characterId: "npc-1", worldPlaceId: null }, "npc-1"), false);
    assert.equal(propriedadeElegivelParaMoradiaNpc({
      ...base, status: "alugado", occupantCharacterId: "npc-2",
    }, "npc-1"), false);
  });
});
