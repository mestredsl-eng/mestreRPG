import assert from "node:assert/strict";
import test from "node:test";
import { reconciliarDescobridoresAusentes, validarMarcadoresPacote } from "../src/lib/map-markers.js";
import { reconciliarIdsOcorrenciasMorteEmConflito } from "../src/lib/mortes.js";

test("marcador importado continua válido após excluir personagem descobridor", () => {
  const marcador = {
    id: "marcador-1",
    campaignId: "campanha-1",
    tipo: "pista" as const,
    titulo: "Pista encontrada",
    descricao: "",
    placeId: null,
    deathOccurrenceId: null,
    posX: null,
    posY: null,
    visibilidade: "descoberta" as const,
    descobertoPor: ["personagem-presente", "personagem-excluido"],
    arquivado: false,
    createdAt: "2026-12-11T12:00:00.000Z",
    updatedAt: "2026-12-11T12:00:00.000Z",
  };
  const personagens = new Set(["personagem-presente"]);

  assert.equal(
    validarMarcadoresPacote([marcador], "campanha-1", {
      lugarIds: new Set(),
      deathOccurrenceIds: new Set(),
      personagemIds: personagens,
    }),
    true,
    "descobridor excluído não invalida pacote próprio",
  );
  assert.deepEqual(
    reconciliarDescobridoresAusentes([marcador], personagens)[0].descobertoPor,
    ["personagem-presente"],
  );
});

test("restore remapeia PK global de ocorrência em conflito e mantém ID de referência", () => {
  const original = [{
    id: "morte-global-1",
    campaignId: "campanha-origem",
    victimCharacterId: "vampiro-1",
    morteEm: "2026-12-11T12:00:00.000Z",
  }];
  const reconciliado = reconciliarIdsOcorrenciasMorteEmConflito(
    original,
    new Set(["morte-global-1"]),
  );
  const novoId = reconciliado.rows[0]?.id;
  assert.ok(novoId);
  assert.notEqual(novoId, "morte-global-1",
    "ID ocupado por outra campanha precisa ser substituído");
  assert.equal(reconciliado.idPorOriginal.get("morte-global-1"), novoId,
    "marcadores recebem a correspondência do ID remapeado");

  const semConflito = reconciliarIdsOcorrenciasMorteEmConflito(original, new Set());
  assert.equal(semConflito.rows[0]?.id, "morte-global-1");
  assert.equal(semConflito.idPorOriginal.get("morte-global-1"), "morte-global-1");
});

test("restore rejeita IDs de ocorrência de morte duplicados no próprio pacote", () => {
  const original = { id: "morte-duplicada", victimCharacterId: "vampiro-1" };
  assert.throws(
    () => reconciliarIdsOcorrenciasMorteEmConflito([original, original], new Set()),
    /ID de ocorrência de morte duplicado/,
  );
});

test("pacote rejeita marcador ligado a ocorrência de morte ausente ou de outra campanha", () => {
  const marcador = {
    id: "marcador-cadaver",
    campaignId: "campanha-1",
    tipo: "cadaver" as const,
    titulo: "Cadáver registrado",
    descricao: "",
    placeId: null,
    deathOccurrenceId: "morte-campanha-2",
    posX: null,
    posY: null,
    visibilidade: "mestre" as const,
    descobertoPor: [],
    arquivado: false,
    createdAt: "2026-12-11T12:00:00.000Z",
    updatedAt: "2026-12-11T12:00:00.000Z",
  };

  assert.equal(validarMarcadoresPacote([marcador], "campanha-1", {
    lugarIds: new Set(),
    deathOccurrenceIds: new Set(["morte-campanha-1"]),
    personagemIds: new Set(),
  }), false, "uma ocorrência ausente do pacote não pode criar vínculo órfão ou cruzado");

  assert.equal(validarMarcadoresPacote([marcador], "campanha-1", {
    lugarIds: new Set(),
    deathOccurrenceIds: new Set(["morte-campanha-2"]),
    personagemIds: new Set(),
  }), true, "o marcador é válido quando a ocorrência acompanha o pacote da mesma campanha");
});

test("restauração remapeia IDs de marcador já ocupados em outra campanha", async () => {
  const { reconciliarIdsMarcadoresEmConflito } = await import("../src/lib/map-markers.js");
  const marcadores = [
    { id: "id-ocupado", titulo: "Pista A" },
    { id: "id-livre", titulo: "Pista B" },
  ];
  const reconciliados = reconciliarIdsMarcadoresEmConflito(marcadores, new Set(["id-ocupado"]));

  assert.notEqual(reconciliados[0].id, "id-ocupado");
  assert.match(reconciliados[0].id, /^[0-9a-f-]{36}$/i);
  assert.equal(reconciliados[1].id, "id-livre");
  assert.equal(reconciliados[0].titulo, "Pista A");
});
