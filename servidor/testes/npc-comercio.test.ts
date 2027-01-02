import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ofertaAtendeNecessidadeNpc, requestIdCompraNpc } from "../src/lib/npc-comercio.js";
import { avaliarOrcamentoCompraNpc } from "../src/lib/npc-orcamento.js";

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

describe("orçamento pessoal NPC — reserva e prioridade", () => {
  it("preserva a reserva mínima mesmo quando há saldo para pagar", () => {
    const r = avaliarOrcamentoCompraNpc({
      saldoCents: 1200, precoCents: 500, reservaMinimaCents: 800,
      urgencia: 70, permitirUsoReservaEmergencial: false,
    });
    assert.equal(r.permitida, false);
    assert.equal(r.motivo, "reserva_protegida");
    assert.equal(r.saldoAposCents, 700);
  });

  it("autoriza gasto normal que mantém a reserva", () => {
    const r = avaliarOrcamentoCompraNpc({
      saldoCents: 1500, precoCents: 500, reservaMinimaCents: 800,
      urgencia: 70, permitirUsoReservaEmergencial: false,
    });
    assert.equal(r.permitida, true);
    assert.equal(r.motivo, "dentro_orcamento");
    assert.equal(r.saldoAposCents, 1000);
  });

  it("só consome reserva em colapso e com opt-in explícito", () => {
    const bloqueado = avaliarOrcamentoCompraNpc({
      saldoCents: 900, precoCents: 500, reservaMinimaCents: 800,
      urgencia: 95, permitirUsoReservaEmergencial: false,
    });
    const autorizado = avaliarOrcamentoCompraNpc({
      saldoCents: 900, precoCents: 500, reservaMinimaCents: 800,
      urgencia: 95, permitirUsoReservaEmergencial: true,
    });
    assert.equal(bloqueado.permitida, false);
    assert.equal(autorizado.permitida, true);
    assert.equal(autorizado.motivo, "reserva_emergencial");
    assert.equal(avaliarOrcamentoCompraNpc({
      saldoCents: 900, precoCents: 500, reservaMinimaCents: 800,
      urgencia: 90, permitirUsoReservaEmergencial: true,
    }).permitida, false, "urgência 90 ainda é crítica, não colapso");
  });

  it("respeita teto por compra e rejeita valores inválidos", () => {
    assert.equal(avaliarOrcamentoCompraNpc({
      saldoCents: 5000, precoCents: 501, reservaMinimaCents: 0,
      limiteCompraCents: 500,
    }).motivo, "acima_teto_compra");
    assert.equal(avaliarOrcamentoCompraNpc({
      saldoCents: 5000, precoCents: -1, reservaMinimaCents: 0,
    }).permitida, false);
  });
});
