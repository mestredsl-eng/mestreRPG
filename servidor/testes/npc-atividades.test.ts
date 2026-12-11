import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { escolherAtividadeNpc } from "../src/lib/npc-simulacao.js";

describe("N-VIVO-2 — seleção determinística de atividades locais", () => {
  it("prioriza trabalho apenas quando o NPC está no estabelecimento do próprio emprego ativo", () => {
    assert.deepEqual(escolherAtividadeNpc({
      horaMundo: 22,
      empregoNoLocalDeTrabalho: true,
      naResidencia: true,
    }), {
      acao: "trabalhar",
      motivo: "emprego_ativo_em_estabelecimento_aberto",
    });
  });

  it("dorme na residência durante a noite do relógio do mundo", () => {
    for (const horaMundo of [0, 1, 5, 20, 21, 23]) {
      assert.equal(escolherAtividadeNpc({
        horaMundo,
        empregoNoLocalDeTrabalho: false,
        naResidencia: true,
      }).acao, "dormir");
    }
  });

  it("permanece em casa durante o período diurno", () => {
    for (const horaMundo of [6, 7, 12, 19]) {
      assert.equal(escolherAtividadeNpc({
        horaMundo,
        empregoNoLocalDeTrabalho: false,
        naResidencia: true,
      }).acao, "em_casa");
    }
  });

  it("não inventa rotina, jornada ou deslocamento sem vínculo local válido", () => {
    assert.deepEqual(escolherAtividadeNpc({
      horaMundo: 12,
      empregoNoLocalDeTrabalho: false,
      naResidencia: false,
    }), {
      acao: "ocioso",
      motivo: "sem_rotina_local_elegivel",
    });
  });
});
