import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { proximoLugarNaAresta } from "../src/lib/caminhos.js";

const aresta = (overrides: Partial<Parameters<typeof proximoLugarNaAresta>[0]> = {}) => ({
  id: "rota-1",
  origemPlaceId: "A",
  destinoPlaceId: "B",
  sentido: "bidirecional" as const,
  acesso: "livre",
  visibilidade: "publica",
  arquivado: false,
  ...overrides,
});

describe("N-MAPA-3 — semântica de arestas físicas", () => {
  it("bidirecional conecta ambos os sentidos", () => {
    const edge = aresta();
    assert.equal(proximoLugarNaAresta(edge, "A"), "B");
    assert.equal(proximoLugarNaAresta(edge, "B"), "A");
  });

  it("origem_para_destino não cria caminho inverso", () => {
    const edge = aresta({ sentido: "origem_para_destino" });
    assert.equal(proximoLugarNaAresta(edge, "A"), "B");
    assert.equal(proximoLugarNaAresta(edge, "B"), null);
  });

  it("destino_para_origem só permite atravessar do destino para a origem", () => {
    const edge = aresta({ sentido: "destino_para_origem" });
    assert.equal(proximoLugarNaAresta(edge, "A"), null);
    assert.equal(proximoLugarNaAresta(edge, "B"), "A");
  });

  it("aresta arquivada não conecta lugares", () => {
    assert.equal(proximoLugarNaAresta(aresta({ arquivado: true }), "A"), null);
  });

  it("jogador não atravessa caminho condicionado/restrito ou mestre-only", () => {
    assert.equal(proximoLugarNaAresta(aresta({ acesso: "condicionado" }), "A"), null);
    assert.equal(proximoLugarNaAresta(aresta({ acesso: "restrito" }), "A"), null);
    assert.equal(proximoLugarNaAresta(aresta({ visibilidade: "mestre" }), "A"), null);
  });

  it("visão administrativa permite inspecionar arestas não públicas, sem reativar arquivadas", () => {
    assert.equal(proximoLugarNaAresta(aresta({ acesso: "restrito", visibilidade: "mestre" }), "A", true), "B");
    assert.equal(proximoLugarNaAresta(aresta({ arquivado: true }), "A", true), null);
  });

  it("não infere conectividade pela coordenada ou hierarquia: só recebe endpoints da aresta", () => {
    const edge = aresta();
    assert.equal(proximoLugarNaAresta(edge, "C"), null);
    assert.equal(proximoLugarNaAresta(edge, "A"), "B");
  });
});
