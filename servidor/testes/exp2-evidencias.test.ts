import assert from "node:assert/strict";
import test from "node:test";
import {
  avaliarConfirmacaoSobrenaturalEXP2,
  type EvidenciaConfirmacaoEXP2,
} from "../src/lib/exp2-evidencias.js";

const evidencia = (
  id: string,
  origemId: string,
  natureza: "direta" | "indireta",
  extras: Partial<EvidenciaConfirmacaoEXP2> = {},
): EvidenciaConfirmacaoEXP2 => ({
  id,
  origemId,
  natureza,
  estado: "validada",
  ...extras,
});

test("confirma com duas origens independentes e ao menos uma evidência direta", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("e1", "evento-a", "direta"),
    evidencia("e2", "testemunha-b", "indireta"),
  ]);
  assert.equal(resultado.estado, "confirmado");
  assert.equal(resultado.fundamento, "duas_fontes_independentes");
  assert.equal(resultado.fontesIndependentes, 2);
});

test("não confirma quando existem duas fontes, mas ambas são indiretas", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("e1", "relato-a", "indireta"),
    evidencia("e2", "relato-b", "indireta"),
  ]);
  assert.equal(resultado.estado, "pendente");
});

test("cópias e derivados da mesma origem contam como uma única fonte", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("original", "fonte-primaria", "direta"),
    evidencia("recorte", "fonte-primaria", "indireta"),
    evidencia("republicacao", "fonte-primaria", "indireta"),
  ]);
  assert.equal(resultado.estado, "pendente");
  assert.equal(resultado.fontesIndependentes, 1);
});

test("permite exceção com uma evidência direta inequívoca e justificativa explícita", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("e1", "evento-inequivoco", "direta", {
      inequivoca: true,
      justificativaInequivoca: "Registro validado de manifestação impossível de confundir.",
    }),
  ]);
  assert.equal(resultado.estado, "confirmado");
  assert.equal(resultado.fundamento, "evidencia_direta_inequivoca");
});

test("não permite exceção sem justificativa explícita", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("e1", "evento-alegado", "direta", { inequivoca: true }),
  ]);
  assert.equal(resultado.estado, "pendente");
});

test("evidências contestadas ou com cadeia comprometida não contam", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("e1", "fonte-direta", "direta"),
    evidencia("e2", "fonte-contestada", "indireta", { estado: "contestada" }),
    evidencia("e3", "fonte-comprometida", "indireta", { estado: "cadeia_comprometida" }),
  ]);
  assert.equal(resultado.estado, "pendente");
  assert.equal(resultado.fontesIndependentes, 1);
  assert.equal(resultado.evidenciasValidas, 1);
});

test("origem desconhecida nunca cria uma segunda fonte independente", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("e1", "fonte-direta", "direta"),
    { id: "e2", origemId: null, natureza: "indireta", estado: "validada" },
  ]);
  assert.equal(resultado.estado, "pendente");
  assert.equal(resultado.fontesIndependentes, 1);
});

test("uma origem repetida não ganha independência por ter vários registros diretos", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("e1", "mesmo-evento", "direta"),
    evidencia("e2", "mesmo-evento", "direta"),
  ]);
  assert.equal(resultado.estado, "pendente");
  assert.equal(resultado.fontesIndependentes, 1);
});

test("o mesmo ID de evidência não pode ser contado em duas origens", () => {
  const resultado = avaliarConfirmacaoSobrenaturalEXP2([
    evidencia("id-repetido", "origem-a", "direta"),
    evidencia("id-repetido", "origem-b", "indireta"),
  ]);
  assert.equal(resultado.estado, "pendente");
  assert.equal(resultado.fontesIndependentes, 1);
  assert.equal(resultado.evidenciasValidas, 1);
});
