import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";

// Esquemas extraídos do contrato de lugares (servidor/src/routes/nav.ts)
const lugarCreateSchema = z.object({
  tipo: z.string().min(1).max(60),
  nome: z.string().min(1).max(200),
  organId: z.string().min(1).nullish(),
  shopId: z.string().min(1).nullish(),
  territoryId: z.string().min(1).nullish(),
  parentId: z.string().min(1).nullish(),
  acesso: z.enum(["livre", "condicionado", "restrito"]).default("livre"),
  acessoRegra: z.string().max(500).nullish(),
  posX: z.number().min(0).max(1).nullish(),
  posY: z.number().min(0).max(1).nullish(),
  mapaFileId: z.string().min(1).nullish(),
  placeTypeId: z.number().int().positive().nullish(),
  data: z.record(z.string(), z.unknown()).optional(),
}).strict();

const lugarPatchSchema = lugarCreateSchema.partial().omit({ tipo: true }).extend({
  nome: z.string().min(1).max(200).optional(),
  servicos: z.union([z.record(z.string(), z.unknown()), z.array(z.string())]).optional(),
});

function validarAcesso(b: { acesso?: string; acessoRegra?: string }) {
  if (b.acesso === "condicionado" && (!b.acessoRegra || !b.acessoRegra.trim())) {
    return "acesso_regra_obrigatoria";
  }
  return null;
}

function validarCoords(b: { posX?: number; posY?: number }) {
  if ((b.posX != null || b.posY != null) && (b.posX == null || b.posY == null)) {
    return "coordenadas_incompletas";
  }
  return null;
}

describe("lugarCreateSchema", () => {
  it("aceita lugar válido com tipo livre e sem coordenadas", () => {
    const r = lugarCreateSchema.safeParse({ tipo: "bar", nome: "Taberna da Esquina", acesso: "livre" });
    assert.equal(r.success, true);
    if (r.success) assert.equal(r.data.acesso, "livre");
  });

  it("aceita lugar com coordenadas válidas 0-1", () => {
    const r = lugarCreateSchema.safeParse({ tipo: "praça", nome: "Praça Central", posX: 0.5, posY: 0.75 });
    assert.equal(r.success, true);
  });

  it("rejeita coordenada fora do intervalo 0-1", () => {
    const r = lugarCreateSchema.safeParse({ tipo: "rua", nome: "Rua X", posX: 1.5, posY: 0.5 });
    assert.equal(r.success, false);
  });

  it("rejeita tipo vazio", () => {
    const r = lugarCreateSchema.safeParse({ tipo: "", nome: "Lugar" });
    assert.equal(r.success, false);
  });

  it("rejeita nome vazio", () => {
    const r = lugarCreateSchema.safeParse({ tipo: "bar", nome: "" });
    assert.equal(r.success, false);
  });

  it("rejeita placeTypeId não positivo", () => {
    const r = lugarCreateSchema.safeParse({ tipo: "bar", nome: "Lugar", placeTypeId: 0 });
    assert.equal(r.success, false);
  });

  it("rejeita campos desconhecidos (strict)", () => {
    const r = lugarCreateSchema.safeParse({ tipo: "bar", nome: "Lugar", campoInexistente: true });
    assert.equal(r.success, false);
  });
});

describe("lugarPatchSchema", () => {
  it("permite patch parcial sem tipo", () => {
    const r = lugarPatchSchema.safeParse({ nome: "Novo Nome" });
    assert.equal(r.success, true);
  });

  it("aceita servicos como objeto", () => {
    const r = lugarPatchSchema.safeParse({ servicos: { energia: true, agua: false } });
    assert.equal(r.success, true);
  });

  it("aceita servicos como array", () => {
    const r = lugarPatchSchema.safeParse({ servicos: ["energia", "agua"] });
    assert.equal(r.success, true);
  });
});

describe("validarAcesso", () => {
  it("acesso livre não exige regra", () => {
    assert.equal(validarAcesso({ acesso: "livre" }), null);
  });

  it("acesso restrito não exige regra", () => {
    assert.equal(validarAcesso({ acesso: "restrito" }), null);
  });

  it("acesso condicionado exige regra não vazia", () => {
    assert.equal(validarAcesso({ acesso: "condicionado", acessoRegra: "" }), "acesso_regra_obrigatoria");
    assert.equal(validarAcesso({ acesso: "condicionado", acessoRegra: "   " }), "acesso_regra_obrigatoria");
    assert.equal(validarAcesso({ acesso: "condicionado", acessoRegra: "somente sócios" }), null);
  });
});

describe("validarCoords", () => {
  it("coordenadas completas são válidas", () => {
    assert.equal(validarCoords({ posX: 0.2, posY: 0.8 }), null);
  });

  it("somente X é inválido", () => {
    assert.equal(validarCoords({ posX: 0.2 }), "coordenadas_incompletas");
  });

  it("somente Y é inválido", () => {
    assert.equal(validarCoords({ posY: 0.8 }), "coordenadas_incompletas");
  });

  it("sem coordenadas é válido", () => {
    assert.equal(validarCoords({}), null);
  });
});
