import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PROFISSÕES, resolverEquipamentoProfissao } from "../src/lib/npc-profissao-equipamento.js";

test("matriz cobre todas as 18 profissões canônicas", () => {
  assert.equal(PROFISSÕES.length, 18);
  for (const profissao of PROFISSÕES) {
    const r = resolverEquipamentoProfissao(profissao);
    assert.ok(r, profissao);
  }
});

test("policial recebe arma compatível e acervo canônico", () => {
  const r = resolverEquipamentoProfissao("policial");
  assert.ok(r?.itens.includes("pistola_servico"));
  assert.equal(r?.armaProfissional, true);
});

test("motorista exige veículo próprio ou frota autorizada", () => {
  const r = resolverEquipamentoProfissao("motorista");
  assert.equal(r?.veiculoObrigatorio, true);
  assert.ok(r?.veiculosProprios.length);
  assert.ok(r?.veiculosFrota.length);
});

test("todas as chaves de itens da matriz existem no Acervo v4", () => {
  const acervo = JSON.parse(readFileSync(resolve("acervo/pacote-completo-cacadores-cacados.v4.json"), "utf8")) as unknown;
  const chaves = new Set<string>();
  const coletar = (valor: unknown) => {
    if (!valor || typeof valor !== "object") return;
    if (Array.isArray(valor)) {
      for (const item of valor) coletar(item);
      return;
    }
    const registro = valor as Record<string, unknown>;
    if (typeof registro.key === "string") chaves.add(registro.key);
    for (const filho of Object.values(registro)) coletar(filho);
  };
  coletar(acervo);
  for (const profissao of PROFISSÕES) {
    const r = resolverEquipamentoProfissao(profissao);
    for (const item of r?.itens ?? []) {
      assert.ok(chaves.has(item), `${profissao}: chave inexistente ${item}`);
    }
  }
});
