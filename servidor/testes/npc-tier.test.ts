import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  NPC_TIERS, comTierNpc, retirarTierNpcDaProjecao, tierNpcDe,
} from "../src/lib/npc-tier.js";

describe("N-TIER-1 — classificação de ameaça de NPC", () => {
  it("ausência ou valor inválido usa comum (fail-closed)", () => {
    assert.equal(tierNpcDe({}), "comum");
    assert.equal(tierNpcDe(null), "comum");
    assert.equal(tierNpcDe({ __npcTier: "super" }), "comum");
    assert.deepEqual(NPC_TIERS, ["comum", "boss", "mvp", "deus"]);
  });

  it("tier é independente de nível de detalhe, espécie e controlador", () => {
    const dados = {
      nivel_detalhe: "atuante",
      natureza: "Vampiro",
      controlador: "mestre",
      __npcTier: "mvp",
    };
    assert.equal(tierNpcDe(dados), "mvp");
    assert.equal(dados.nivel_detalhe, "atuante");
    assert.equal(dados.natureza, "Vampiro");
    assert.equal(dados.controlador, "mestre");
  });

  it("alterar tier preserva a ficha sem alterar espécie, HP ou inventário", () => {
    const antes = {
      nivel_detalhe: "comum",
      natureza: "Humano",
      __hp: 12,
      inventario: ["lanterna"],
    };
    const depois = comTierNpc(antes, "boss");
    assert.equal(tierNpcDe(depois), "boss");
    assert.equal(depois.nivel_detalhe, "comum");
    assert.equal(depois.natureza, "Humano");
    assert.equal(depois.__hp, 12);
    assert.deepEqual(depois.inventario, ["lanterna"]);
    assert.equal((antes as Record<string, unknown>).__npcTier, undefined);
  });

  it("a projeção remove o marcador reservado, mantendo o tier semântico separado", () => {
    const dados = { __npcTier: "deus", personalidade: "reservado" };
    const projetados = retirarTierNpcDaProjecao(dados);
    assert.equal(tierNpcDe(dados), "deus");
    assert.equal(projetados.__npcTier, undefined);
    assert.equal(projetados.personalidade, "reservado");
  });
});
