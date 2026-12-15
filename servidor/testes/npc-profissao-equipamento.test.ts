import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PROFISSÕES, resolverEquipamentoProfissao } from "../src/lib/npc-profissao-equipamento.js";
import { SEED_BIBLIOTECA } from "../src/lib/seed-regras.js";

test("matriz cobre exatamente todas as profissões do seed canônico", () => {
  const canonicas = SEED_BIBLIOTECA
    .filter((elemento) => elemento.kind === "profissao")
    .map((elemento) => elemento.key)
    .sort();
  assert.deepEqual([...PROFISSÕES].sort(), canonicas);
});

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
  assert.ok(r?.itens.includes("carteira_nacional_habilitacao"));
});

test("patrimônio institucional não é atribuído como posse pessoal do NPC", () => {
  const investigador = resolverEquipamentoProfissao("investigador");
  assert.ok(investigador?.itensInstitucionais.includes("kit_coleta_evidencias"));
  assert.ok(!investigador?.itens.includes("kit_coleta_evidencias"));

  const administrador = resolverEquipamentoProfissao("administrador");
  assert.ok(administrador?.itensInstitucionais.includes("cadeira_escritorio"));
  assert.ok(administrador?.itensInstitucionais.includes("mesa_escritorio"));
  assert.ok(!administrador?.itens.includes("cadeira_escritorio"));
  assert.ok(!administrador?.itens.includes("mesa_escritorio"));

  const comerciante = resolverEquipamentoProfissao("comerciante");
  assert.ok(comerciante?.itensInstitucionais.includes("terminal_ponto_venda"));
  assert.ok(comerciante?.itensInstitucionais.includes("caixa_registradora_simples"));
  assert.ok(comerciante?.itensInstitucionais.includes("leitor_codigo_barras"));
});

test("todas as chaves da matriz existem no Acervo v4 com o kind correspondente", () => {
  const acervo = JSON.parse(readFileSync(resolve("../acervo/pacote-completo-cacadores-cacados.v4.json"), "utf8")) as unknown;
  const chaves = new Map<string, Set<string>>();
  const coletar = (valor: unknown) => {
    if (!valor || typeof valor !== "object") return;
    if (Array.isArray(valor)) {
      for (const item of valor) coletar(item);
      return;
    }
    const registro = valor as Record<string, unknown>;
    if ((registro.kind === "item" || registro.kind === "veiculo") && typeof registro.key === "string") {
      const conjunto = chaves.get(registro.kind) ?? new Set<string>();
      conjunto.add(registro.key);
      chaves.set(registro.kind, conjunto);
    }
    for (const filho of Object.values(registro)) coletar(filho);
  };
  coletar(acervo);
  for (const profissao of PROFISSÕES) {
    const r = resolverEquipamentoProfissao(profissao);
    for (const item of r?.itens ?? []) {
      assert.ok(chaves.get("item")?.has(item), `${profissao}: chave kind:item inexistente ${item}`);
    }
    for (const item of r?.itensInstitucionais ?? []) {
      assert.ok(chaves.get("item")?.has(item), `${profissao}: chave institucional kind:item inexistente ${item}`);
    }
    for (const veiculo of [...(r?.veiculosProprios ?? []), ...(r?.veiculosFrota ?? [])]) {
      assert.ok(chaves.get("veiculo")?.has(veiculo), `${profissao}: chave kind:veiculo inexistente ${veiculo}`);
    }
  }
});
