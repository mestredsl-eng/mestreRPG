import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  escolherAtividadeNpc,
  ordenarNecessidadesCriticasNpc,
} from "../src/lib/npc-simulacao.js";

describe("N-VIVO-2 — sobrevivência e repouso", () => {
  it("ordena os medidores críticos por urgência e desempata fome antes de hidratação", () => {
    assert.deepEqual(ordenarNecessidadesCriticasNpc({ fome: 90, hidratacao: 90, sanitario: 75 }), ["comer", "beber"]);
  });

  it("não consome recurso antes da faixa crítica", () => {
    assert.deepEqual(ordenarNecessidadesCriticasNpc({ fome: 75, hidratacao: 50, sanitario: 0 }), []);
  });

  it("inclui valores fracionários acima de 75 na faixa crítica", () => {
    assert.deepEqual(ordenarNecessidadesCriticasNpc({ fome: 75, hidratacao: 75.5, sanitario: 76 }), ["sanitario", "beber"]);
  });

  it("inclui colapso na prioridade, sem passar de uma ação por tick", () => {
    assert.deepEqual(ordenarNecessidadesCriticasNpc({ fome: 91, hidratacao: 95, sanitario: 91 }), ["beber", "comer", "sanitario"]);
  });

  it("dorme na residência entre 20:00 e 05:59 do relógio do mundo", () => {
    for (const horaMundo of [0, 1, 5, 20, 21, 23]) {
      assert.deepEqual(escolherAtividadeNpc({ horaMundo, naResidencia: true }), {
        acao: "dormir", motivo: "residencia_no_periodo_noturno",
      });
    }
  });

  it("permanece em casa no período diurno", () => {
    for (const horaMundo of [6, 7, 12, 19]) {
      assert.deepEqual(escolherAtividadeNpc({ horaMundo, naResidencia: true }), {
        acao: "em_casa", motivo: "na_residencia_no_periodo_diurno",
      });
    }
  });

  it("não inventa rotina, trabalho ou deslocamento sem vínculo residencial", () => {
    assert.deepEqual(escolherAtividadeNpc({ horaMundo: 12, naResidencia: false }), {
      acao: "ocioso", motivo: "sem_rotina_local_elegivel",
    });
  });
});
