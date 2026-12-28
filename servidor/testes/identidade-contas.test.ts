import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolverGruposIdentidadeContas } from "../src/lib/identidade-contas.js";

describe("identidade cross-account — N-XP-2", () => {
  it("agrupa contas somente depois de vínculo ativo e aceito", () => {
    const grupos = resolverGruposIdentidadeContas(
      ["user-a", "user-b", "user-c"],
      [
        { userAId: "user-a", userBId: "user-b", status: "pendente" },
        { userAId: "user-b", userBId: "user-c", status: "revogado" },
      ],
    );
    assert.notEqual(grupos.get("user-a"), grupos.get("user-b"));
    assert.notEqual(grupos.get("user-b"), grupos.get("user-c"));
  });

  it("resolve o fecho transitivo de vínculos ativos sem depender da ordem", () => {
    const vinculos = [
      { userAId: "user-b", userBId: "user-c", status: "ativo" },
      { userAId: "user-a", userBId: "user-b", status: "ativo" },
    ];
    const primeiro = resolverGruposIdentidadeContas(
      ["user-a", "user-b", "user-c", "user-d"],
      vinculos,
    );
    const segundo = resolverGruposIdentidadeContas(
      ["user-d", "user-c", "user-b", "user-a"],
      [...vinculos].reverse(),
    );
    assert.equal(primeiro.get("user-a"), "user-a");
    assert.equal(primeiro.get("user-b"), "user-a");
    assert.equal(primeiro.get("user-c"), "user-a");
    assert.equal(primeiro.get("user-d"), "user-d");
    for (const id of ["user-a", "user-b", "user-c", "user-d"]) {
      assert.equal(primeiro.get(id), segundo.get(id));
    }
  });

  it("ignora arestas inválidas e mantém cada conta isolada sem vínculo", () => {
    const grupos = resolverGruposIdentidadeContas(
      ["user-a", "user-b", "user-c"],
      [
        { userAId: "user-a", userBId: "user-a", status: "ativo" },
        { userAId: "", userBId: "user-b", status: "ativo" },
        { userAId: "user-a", userBId: "user-c", status: "inativo" },
      ],
    );
    assert.deepEqual([...grupos.entries()].sort(), [
      ["user-a", "user-a"],
      ["user-b", "user-b"],
      ["user-c", "user-c"],
    ]);
  });
});
