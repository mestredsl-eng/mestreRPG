import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  resolverCancelamentosD10, resolverAcaoD10, resolverDisputaD10,
  LIMITE_TENTATIVAS_D10,
  type SortearPoolD10,
} from "../src/lib/d10.js";

// sortear determinístico: consome uma fila de pools pré-programada
const sortearFila = (filas: number[][]): SortearPoolD10 => {
  let i = 0;
  return (count: number) => filas[i++] ?? Array(count).fill(9);
};

describe("resolverCancelamentosD10 — contrato canônico", () => {
  it("aceita contagens curtas e canônicas com o mesmo resultado", () => {
    const a = resolverCancelamentosD10({ ec: 1, ac: 0, an: 1, en: 0 });
    const b = resolverCancelamentosD10({ erro_critico: 1, acerto_critico: 0, acerto: 1, erro: 0 });
    assert.equal(a.outcome, "erro_critico");
    assert.equal(b.outcome, "erro_critico");
    assert.deepEqual(a.restantes, b.restantes);
  });

  it("aceita array de classes", () => {
    const r = resolverCancelamentosD10(["erro_critico", "acerto"]);
    assert.equal(r.outcome, "erro_critico");
    assert.equal(r.restantes.ec, 1);
    assert.equal(r.restantes.an, 0);
  });

  it("EN+AN restantes cancelam-se mutuamente", () => {
    const r = resolverCancelamentosD10({ ec: 0, ac: 0, an: 2, en: 3 });
    // p3: min(3,2)=2 → en=1, an=0 → F=1,S=0 → erro
    assert.deepEqual(r.restantes, { ec: 0, ac: 0, an: 0, en: 1 });
    assert.equal(r.outcome, "erro");
  });
});

describe("resolverAcaoD10 — pool único com re-rolagem", () => {
  it("pool_vazio quando count efetivo é zero", () => {
    assert.deepEqual(resolverAcaoD10(0, 6, () => []), { tipo: "pool_vazio" });
    assert.deepEqual(resolverAcaoD10(-3, 6, () => []), { tipo: "pool_vazio" });
  });

  it("resolve na primeira tentativa sem empate", () => {
    // 5 dados altos (≥6) → 5 AN → acerto
    const r = resolverAcaoD10(5, 6, sortearFila([[9, 9, 9, 9, 9]]));
    assert.equal(r.tipo, "resolvido");
    if (r.tipo === "resolvido") {
      assert.equal(r.faixa, "acerto");
      assert.equal(r.tentativas.length, 1);
    }
  });

  it("empate interno re-rola o pool inteiro até resolver", () => {
    // tentativa 1: [1, 10] → EC+AC → S=1,F=1 empate
    // tentativa 2: [9, 9] → 2 AN → acerto
    const r = resolverAcaoD10(2, 6, sortearFila([[1, 10], [9, 9]]));
    assert.equal(r.tipo, "resolvido");
    if (r.tipo === "resolvido") {
      assert.equal(r.faixa, "acerto");
      assert.equal(r.tentativas.length, 2);
      assert.equal(r.tentativas[0].faixa, "empate");
      assert.deepEqual(r.dados, [9, 9]);
    }
  });

  it("bound defensivo retorna limite sem vencedor", () => {
    // todo sorteio empatado: [1,10] sempre → EC+AC → empate eterno
    const r = resolverAcaoD10(2, 6, () => [1, 10], 5);
    assert.equal(r.tipo, "limite");
  });

  it("limite padrão é proteção, não decisão", () => {
    assert.equal(LIMITE_TENTATIVAS_D10, 100);
  });
});

describe("resolverDisputaD10 — re-rolagem integral de todos", () => {
  it("invalido sem participantes ou ids duplicados", () => {
    assert.equal(resolverDisputaD10([], 6, () => []).tipo, "invalido");
    assert.equal(resolverDisputaD10([{ id: "a", count: 1 }, { id: "a", count: 1 }], 6, () => []).tipo, "invalido");
  });

  it("pool_vazio quando qualquer participante tem count zero", () => {
    assert.equal(
      resolverDisputaD10([{ id: "a", count: 2 }, { id: "b", count: 0 }], 6, () => []).tipo,
      "pool_vazio",
    );
  });

  it("vencedor por faixa quando não há empate", () => {
    // A: [9,9] → acerto; B: [1,2] → EC+EN? classificar: 1=EC, 2<6=EN
    // cancelamento B: p1 min(1,0)=0; p2 min(0,1)=0; p3 min(1,0)=0 → F=2,S=0 → erro_critico
    const r = resolverDisputaD10(
      [{ id: "a", count: 2 }, { id: "b", count: 2 }], 6,
      sortearFila([[9, 9], [1, 2]]),
    );
    assert.equal(r.tipo, "resolvido");
    if (r.tipo === "resolvido") {
      assert.equal(r.vencedorId, "a");
      assert.equal(r.faixas.a, "acerto");
      assert.equal(r.faixas.b, "erro_critico");
      assert.equal(r.tentativas, 1);
    }
  });

  it("empate interno de um lado re-rola TODOS os participantes", () => {
    // tentativa 1: A=[1,10] (empate interno EC+AC), B=[9,9] (acerto)
    //   → A empatou → re-rola tudo
    // tentativa 2: A=[9,8] (2AN acerto), B=[1,1] (2EC erro_critico)
    //   → faixas diferem → A vence (acerto > erro_critico)
    const r = resolverDisputaD10(
      [{ id: "a", count: 2 }, { id: "b", count: 2 }], 6,
      sortearFila([[1, 10], [9, 9], [9, 8], [1, 1]]),
    );
    assert.equal(r.tipo, "resolvido");
    if (r.tipo === "resolvido") {
      assert.equal(r.vencedorId, "a");
      assert.equal(r.tentativas, 2);
      // auditoria integral: cada lado tem as 2 tentativas
      const pa = r.participantes.find((p) => p.id === "a")!;
      const pb = r.participantes.find((p) => p.id === "b")!;
      assert.equal(pa.tentativas.length, 2);
      assert.equal(pb.tentativas.length, 2);
      assert.equal(pa.tentativas[0].faixa, "empate");
      assert.equal(pa.faixa, "acerto");
      assert.equal(pb.faixa, "erro_critico");
    }
  });

  it("empate de faixa re-rola todos até faixas diferirem", () => {
    // t1: A=[9,9] acerto, B=[8,7] acerto → empate de faixa → reroll
    // t2: A=[1,2] erro_critico? 1=EC,2=EN → F=2 → erro_critico; B=[9,9] acerto → A perde
    const r = resolverDisputaD10(
      [{ id: "a", count: 2 }, { id: "b", count: 2 }], 6,
      sortearFila([[9, 9], [8, 7], [1, 2], [9, 9]]),
    );
    assert.equal(r.tipo, "resolvido");
    if (r.tipo === "resolvido") {
      assert.equal(r.tentativas, 2);
      assert.equal(r.vencedorId, "b");
    }
  });

  it("quantidades diferentes por participante são preservadas", () => {
    // A tem 3 dados, B tem 1 — cada um relança seu próprio count.
    // t1: A=[9,9,9] acerto, B=[9] acerto → empate de faixa → reroll.
    // t2: A=[1,1,1] erro_critico, B=[9] acerto → B vence.
    const vistas: number[] = [];
    const base = sortearFila([[9, 9, 9], [9], [1, 1, 1], [9]]);
    const sortear: SortearPoolD10 = (count) => { vistas.push(count); return base(count); };
    const r = resolverDisputaD10(
      [{ id: "a", count: 3 }, { id: "b", count: 1 }], 6, sortear,
    );
    assert.equal(r.tipo, "resolvido");
    if (r.tipo === "resolvido") {
      assert.equal(r.vencedorId, "b");
      assert.equal(r.tentativas, 2);
      assert.deepEqual(vistas, [3, 1, 3, 1]); // counts nunca re-derivados
      const pa = r.participantes.find((p) => p.id === "a")!;
      assert.equal(pa.tentativas[0].dados.length, 3);
      assert.equal(pa.tentativas[1].dados.length, 3);
    }
  });

  it("bound defensivo retorna limite sem vencedor nem efeitos", () => {
    const r = resolverDisputaD10(
      [{ id: "a", count: 2 }, { id: "b", count: 2 }], 6,
      () => [9, 9], 7, // ambos sempre acerto → empate eterno
    );
    assert.equal(r.tipo, "limite");
  });
});
