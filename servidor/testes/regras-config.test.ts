import assert from "node:assert/strict";
import test from "node:test";
import { normalizarConfigRegras, projetarConfigRegrasLeitura } from "../src/lib/regras.js";

test("config ausente usa os mesmos defaults do ruleset completo", () => {
  const config = normalizarConfigRegras(undefined);
  assert.equal(config.notas.jogadorCompartilha, true);
  assert.equal(config.notas.espectadorLeCompartilhadas, true);
  assert.equal(config.financeiro.jogadorPix, true);
  assert.equal(config.patrimonio.jogadorAdicionaItens, true);
  assert.equal(config.dados.d10SucessoMinimo, 6);
});

test("configuração explícita preserva bloqueios do mestre", () => {
  const config = normalizarConfigRegras({
    notas: { jogadorCompartilha: false, espectadorLeCompartilhadas: false },
    financeiro: { jogadorPix: false, jogadorCompraVenda: false },
    patrimonio: { jogadorAdicionaItens: false, jogadorRemoveItens: true },
    dados: { d10SucessoMinimo: 8 },
  });
  assert.equal(config.notas.jogadorCompartilha, false);
  assert.equal(config.notas.espectadorLeCompartilhadas, false);
  assert.equal(config.financeiro.jogadorPix, false);
  assert.equal(config.financeiro.jogadorCompraVenda, false);
  assert.equal(config.patrimonio.jogadorAdicionaItens, false);
  assert.equal(config.patrimonio.jogadorRemoveItens, true);
  assert.equal(config.dados.d10SucessoMinimo, 8);
  // Campos irmãos omitidos continuam recebendo os defaults do schema.
  assert.equal(config.financeiro.moedaPrincipal, "BRL");
  assert.equal(config.patrimonio.jogadorEditaEquipamentos, true);
});

test("configuração legada de dispositivos recebe os telefones canônicos do Acervo", () => {
  const config = normalizarConfigRegras({
    internet: {
      dispositivoChaves: ["notebook", "notebook_campo", "celular_descartavel", "celular_reforcado"],
    },
  });
  assert.ok(config.internet.dispositivoChaves.includes("telefone_rugged"));
  assert.ok(config.internet.dispositivoChaves.includes("smartphone_basico_de_uso_diario"));
  assert.ok(config.internet.dispositivoChaves.includes("celular_basico_com_teclado_fisico"));
});

test("configuração customizada de dispositivos não recebe defaults históricos por cima", () => {
  const config = normalizarConfigRegras({
    internet: { dispositivoChaves: ["radio_amador"] },
  });
  assert.deepEqual(config.internet.dispositivoChaves, ["radio_amador"]);
});

test("projeção leve devolve somente os grupos usados pelas telas", () => {
  const config = projetarConfigRegrasLeitura({
    notas: { jogadorCompartilha: false },
    dados: { d10SucessoMinimo: 8 },
    patrimonio: { jogadorRemoveItens: true },
    financeiro: { jogadorPix: false },
    pontos: { habilitado: true, pontosIniciais: 999 },
    internet: { grupoPericiasA: ["custom"] },
  });
  assert.equal(config.notas.jogadorCompartilha, false);
  assert.equal(config.notas.espectadorLeCompartilhadas, true);
  assert.equal(config.dados.d10SucessoMinimo, 8);
  assert.equal(config.patrimonio.jogadorRemoveItens, true);
  assert.equal(config.patrimonio.jogadorAdicionaItens, true);
  assert.equal(config.financeiro.jogadorPix, false);
  assert.equal(config.financeiro.jogadorCompraVenda, true);
  assert.equal("pontos" in config, false);
  assert.equal("internet" in config, false);
  assert.equal(config.arquivos.espectadorVe, true);
  assert.equal(config.arquivos.jogadoresEnviam, true);
  assert.deepEqual(config.arquivos.formatosExtras, []);
});

test("projeção leve preserva configuração de arquivos e formatos adicionais", () => {
  const config = projetarConfigRegrasLeitura({
    arquivos: { jogadoresEnviam: false, espectadorVe: false, formatosExtras: ["xyz", "foo"] },
  });
  assert.equal(config.arquivos.jogadoresEnviam, false);
  assert.equal(config.arquivos.espectadorVe, false);
  assert.deepEqual(config.arquivos.formatosExtras, ["xyz", "foo"]);
});
