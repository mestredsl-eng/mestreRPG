import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { caminhosAprovadosValidosEmLoteNaTx, proximoLugarNaAresta } from "../src/lib/caminhos.js";
import { worldPlaces, worldRoutes } from "../src/db/schema.js";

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

describe("N-MAPA-6 — validação em lote das rotas da população NPC", () => {
  it("valida snapshots compartilhados com uma leitura de lugares e uma de arestas", () => {
    const lugares = [
      { id: "A", arquivado: false, acesso: "livre" },
      { id: "B", arquivado: false, acesso: "livre" },
      { id: "C", arquivado: false, acesso: "livre" },
      { id: "X", arquivado: true, acesso: "livre" },
    ];
    const rotas = [
      {
        id: "rota-compartilhada", origemPlaceId: "A", destinoPlaceId: "B",
        sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
        arquivado: false, mapaFileId: null, geometria: [],
      },
      {
        id: "rota-invertida", origemPlaceId: "C", destinoPlaceId: "B",
        sentido: "origem_para_destino", acesso: "livre", visibilidade: "publica",
        arquivado: false, mapaFileId: null, geometria: [],
      },
      {
        id: "rota-arquivada", origemPlaceId: "A", destinoPlaceId: "B",
        sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
        arquivado: true, mapaFileId: null, geometria: [],
      },
    ];
    let leiturasLugares = 0;
    let leiturasRotas = 0;
    const tx = {
      select: () => ({
        from: (tabela: unknown) => ({
          where: () => ({
            all: () => {
              if (tabela === worldPlaces) {
                leiturasLugares++;
                return lugares;
              }
              if (tabela === worldRoutes) {
                leiturasRotas++;
                return rotas;
              }
              throw new Error("Tabela inesperada na validação de rotas em lote");
            },
          }),
        }),
      }),
    } as never;

    const resultado = caminhosAprovadosValidosEmLoteNaTx(tx, "campanha-1", [
      {
        chave: "npc-1", origemId: "A", destinoId: "B",
        snapshot: { placeIds: ["A", "B"], routeIds: ["rota-compartilhada"] },
      },
      {
        chave: "npc-2", origemId: "A", destinoId: "B",
        snapshot: { placeIds: ["A", "B"], routeIds: ["rota-compartilhada"] },
      },
      {
        chave: "npc-sentido-invalido", origemId: "A", destinoId: "B",
        snapshot: { placeIds: ["A", "B"], routeIds: ["rota-invertida"] },
      },
      {
        chave: "npc-rota-arquivada", origemId: "A", destinoId: "B",
        snapshot: { placeIds: ["A", "B"], routeIds: ["rota-arquivada"] },
      },
      {
        chave: "npc-lugar-arquivado", origemId: "A", destinoId: "B",
        snapshot: { placeIds: ["A", "X", "B"], routeIds: ["rota-compartilhada", "rota-arquivada"] },
      },
      {
        chave: "npc-snapshot-incompleto", origemId: "A", destinoId: "B",
        snapshot: { placeIds: ["A", "B"], routeIds: [] },
      },
    ], true);

    assert.deepEqual([...resultado.validos].sort(), ["npc-1", "npc-2"]);
    assert.equal(resultado.arestasPorId.get("rota-compartilhada")?.id, "rota-compartilhada");
    assert.equal(leiturasLugares, 1, "lugares são consultados uma vez, não uma vez por NPC");
    assert.equal(leiturasRotas, 1, "arestas são consultadas uma vez, inclusive para rotas compartilhadas");
  });
});

