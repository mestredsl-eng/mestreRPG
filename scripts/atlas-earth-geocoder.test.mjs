import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { escolherResultado, resolverLugarExistente } from "./atlas-earth-geocoder.mjs";

describe("seleção de coordenadas GPS do catálogo", () => {
  it("prefere a correspondência nominal exata mesmo quando não é o primeiro resultado", () => {
    const candidatos = [
      {
        city: "New York",
        country: "United States",
        displayName: "New York City Hall, Manhattan, New York",
        lat: 40.7128,
        lon: -74.006,
      },
      {
        city: "New York",
        country: "United States",
        displayName: "Statue of Liberty National Monument, New York",
        lat: 40.6892,
        lon: -74.0445,
      },
    ];

    assert.equal(
      escolherResultado(candidatos, "New York", "United States", "Statue of Liberty").lat,
      40.6892,
    );
  });

  it("aceita o nome oficial do ponto mesmo quando o catálogo usa abreviação", () => {
    const candidato = {
      city: "São Paulo",
      country: "Brasil",
      displayName: "Museu de Arte de São Paulo Assis Chateaubriand, São Paulo",
      lat: -23.5614,
      lon: -46.6559,
    };

    assert.equal(
      escolherResultado([candidato], "São Paulo", "Brasil", "Museu de Arte de São Paulo (MASP)"),
      candidato,
    );
  });

  it("aceita alias oficial do geocodificador cadastrado no catálogo", () => {
    const candidato = {
      city: "São Paulo",
      country: "Brasil",
      displayName: "Catedral Metropolitana de São Paulo, Praça da Sé, São Paulo",
      lat: -23.5514,
      lon: -46.6343,
    };

    assert.equal(
      escolherResultado(
        [candidato],
        "São Paulo",
        "Brasil",
        "Catedral da Sé",
        ["Catedral Metropolitana de São Paulo"],
      ),
      candidato,
    );
  });

  it("rejeita até um único candidato quando o nome do ponto não confere", () => {
    const candidato = {
      city: "New York",
      country: "United States",
      displayName: "New York City Hall, Manhattan",
      lat: 40.7128,
      lon: -74.006,
    };

    assert.throws(
      () => escolherResultado([candidato], "New York", "United States", "Empire State Building"),
      /nenhum confirmou o nome/,
    );
  });

  it("rejeita múltiplos candidatos sem correspondência nominal", () => {
    const candidatos = [
      { city: "New York", country: "United States", displayName: "Central Park Zoo" },
      { city: "New York", country: "United States", displayName: "New York Central Library" },
    ];

    assert.throws(
      () => escolherResultado(candidatos, "New York", "United States", "Brooklyn Bridge"),
      /nenhum confirmou o nome/,
    );
  });

  it("reutiliza apenas registros que já tenham a catalogKey correspondente", () => {
    const catalogo = { key: "nyc-central-park", name: "Central Park" };
    const existente = { id: "place-1", nome: "Central Park (renomeado)", data: { catalogKey: catalogo.key } };
    assert.equal(resolverLugarExistente([existente], catalogo), existente);
    assert.equal(resolverLugarExistente([], catalogo), null);
  });

  it("não sobrescreve um cadastro manual apenas porque o nome coincide", () => {
    const catalogo = { key: "nyc-central-park", name: "Central Park" };
    const manual = { id: "place-manual", nome: "Central Park", data: { notasMestre: "preservar" } };
    assert.throws(
      () => resolverLugarExistente([manual], catalogo),
      /não alterou esse cadastro manual/,
    );
    assert.deepEqual(manual.data, { notasMestre: "preservar" });
  });

  it("rejeita resultados fora da cidade ou do país solicitados", () => {
    const candidatos = [
      {
        city: "Jersey City",
        country: "United States",
        displayName: "Statue of Liberty ferry terminal, Jersey City",
      },
      {
        city: "São Paulo",
        country: "Brasil",
        displayName: "Brooklyn Bridge replica, São Paulo",
      },
    ];

    assert.throws(
      () => escolherResultado(candidatos, "New York", "United States", "Statue of Liberty"),
      /não retornou correspondência/,
    );
  });
});
