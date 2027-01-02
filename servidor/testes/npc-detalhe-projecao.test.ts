import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

let projetarDataNpcPorNivel: typeof import("../src/lib/npc-detalhe.js")["projetarDataNpcPorNivel"];

before(async () => {
  await criarBancoTemporario();
  // npc-detalhe inicializa getDb no import; carregar somente após apontar
  // MESTRE_BANCO para o SQLite descartável.
  ({ projetarDataNpcPorNivel } = await import("../src/lib/npc-detalhe.js"));
});

after(async () => {
  await fecharBanco();
});

describe("projeção pública de dados internos de autonomia NPC", () => {
  it("remove estado de aluguel, moradia e busca de emprego até na ficha atuante", () => {
    const dados = {
      nivel_detalhe: "atuante",
      nomePublico: "Morador",
      __moradiaPagamento: { status: "inadimplente", atrasoCents: 50000 },
      __moradiaPendenciasAluguel: [{ status: "locacao_encerrada_com_pendencia", atrasoCents: 50000 }],
      __moradiaStatus: { status: "bloqueada", motivo: "sem_moradia" },
      __trabalhoBusca: { cursorVagaId: "vaga-interna", proximaBuscaMundoMs: 123 },
      __simulacao: { motivo: "privado" },
      __npcVisivel: true,
    };

    const projetado = projetarDataNpcPorNivel(dados, "atuante", null);
    assert.equal(projetado.nomePublico, "Morador");
    assert.equal(projetado.__npcVisivel, true);
    assert.equal("__moradiaPagamento" in projetado, false);
    assert.equal("__moradiaPendenciasAluguel" in projetado, false);
    assert.equal("__moradiaStatus" in projetado, false);
    assert.equal("__trabalhoBusca" in projetado, false);
    assert.equal("__simulacao" in projetado, false);
  });

  it("remove os mesmos estados das projeções comum e relevante", () => {
    const dados = {
      nivel_detalhe: "relevante",
      __moradiaPagamento: { status: "inadimplente" },
      __moradiaPendenciasAluguel: [{ status: "locacao_encerrada_com_pendencia" }],
      __moradiaStatus: { status: "bloqueada" },
      __trabalhoBusca: { cursorVagaId: "interno" },
    };

    for (const nivel of ["comum", "relevante"] as const) {
      const projetado = projetarDataNpcPorNivel(dados, nivel, null);
      assert.equal("__moradiaPagamento" in projetado, false);
      assert.equal("__moradiaPendenciasAluguel" in projetado, false);
      assert.equal("__moradiaStatus" in projetado, false);
      assert.equal("__trabalhoBusca" in projetado, false);
    }
  });
});
