import assert from "node:assert/strict";
import test from "node:test";
import { aplicarPacoteDigitalNpc, dadosCelularCanonicoNpc, pacoteDigitalNpcIndices } from "../src/lib/npc-ficha.js";
import { estruturaFichaSchema } from "../src/lib/ficha.js";

test("lote de 40 NPCs seleciona exatamente 36 para o pacote digital", () => {
  const indices = pacoteDigitalNpcIndices("request-npc-40", 40);
  assert.equal(indices.size, 36);
});

test("seleção do pacote digital é determinística e cobre toda a faixa", () => {
  const a = pacoteDigitalNpcIndices("request-determinado", 40);
  const b = pacoteDigitalNpcIndices("request-determinado", 40);
  assert.deepEqual([...a].sort((x, y) => x - y), [...b].sort((x, y) => x - y));
  assert.equal(a.size, 36);
  for (const indice of a) assert.ok(indice >= 0 && indice < 40);
});

test("lotes menores usam arredondamento matematico por lotes", () => {
  assert.equal(pacoteDigitalNpcIndices("request-npc-1", 1).size, 1);
  assert.equal(pacoteDigitalNpcIndices("request-npc-2", 2).size, 2);
  assert.equal(pacoteDigitalNpcIndices("request-npc-3", 3).size, 3);
  assert.equal(pacoteDigitalNpcIndices("request-npc-10", 10).size, 9);
});

test("pacote digital concede Computador sem duplicar competencia existente", () => {
  const estrutura = estruturaFichaSchema.parse({
    secoes: [
      {
        id: "conhecimentos",
        titulo: "Conhecimentos",
        campos: [{
          id: "conhecimento",
          label: "Conhecimentos",
          tipo: "selecao_nivel",
          semantico: "conhecimento",
          regraKind: "conhecimento",
        }],
      },
      {
        id: "talentos",
        titulo: "Talentos",
        campos: [{
          id: "talento",
          label: "Talentos",
          tipo: "selecao_nivel",
          semantico: "talento",
          regraKind: "talento",
        }],
      },
    ],
  });
  // Texto de perfil não é conhecimento e não pode suprimir a concessão.
  const dados: Record<string, unknown> = {
    perfil: { observacao: "tecnologia" },
  };
  assert.equal(aplicarPacoteDigitalNpc(estrutura, dados, true), true);
  assert.deepEqual(dados.conhecimento, [{ key: "computador", nivel: 1 }]);

  dados.conhecimento = [{ key: "tecnologia", nivel: 1 }];
  assert.equal(aplicarPacoteDigitalNpc(estrutura, dados, true), true);
  assert.deepEqual(dados.conhecimento, [{ key: "tecnologia", nivel: 1 }]);
});

test("talento Tecnologia existente impede nova concessao de Computador", () => {
  const estrutura = estruturaFichaSchema.parse({
    secoes: [{
      id: "talentos",
      titulo: "Talentos",
      campos: [{
        id: "talento",
        label: "Talentos",
        tipo: "selecao_nivel",
        semantico: "talento",
        regraKind: "talento",
      }],
    }, {
      id: "conhecimentos",
      titulo: "Conhecimentos",
      campos: [{
        id: "conhecimento",
        label: "Conhecimentos",
        tipo: "selecao_nivel",
        semantico: "conhecimento",
        regraKind: "conhecimento",
      }],
    }],
  });
  const dados: Record<string, unknown> = {
    perfil: { observacao: "tecnologia" },
    talento: [{ key: "tecnologia", nivel: 2 }],
  };

  assert.equal(aplicarPacoteDigitalNpc(estrutura, dados, true), true);
  assert.equal("conhecimento" in dados, false);
});

test("Tecnologia em talento aceita o pacote quando a estrutura nao possui Conhecimento", () => {
  const estrutura = estruturaFichaSchema.parse({
    secoes: [{
      id: "talentos",
      titulo: "Talentos",
      campos: [{
        id: "talento",
        label: "Talentos",
        tipo: "selecao_nivel",
        semantico: "talento",
        regraKind: "talento",
      }],
    }],
  });
  const dados: Record<string, unknown> = {
    talento: [{ key: "tecnologia", nivel: 2 }],
  };

  assert.equal(aplicarPacoteDigitalNpc(estrutura, dados, true), true);
});

test("celular do pacote digital usa a referência canônica consumida pelo 911 e pela Internet", () => {
  const dados = dadosCelularCanonicoNpc("lote-teste");
  assert.deepEqual(dados.regra, { kind: "item", key: "smartphone_basico_de_uso_diario" });
  assert.equal(dados.origem, "npc_lote");
  assert.equal(dados.loteId, "lote-teste");
  assert.equal("itemKey" in dados, false);
});
