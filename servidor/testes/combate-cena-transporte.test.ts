import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assinarDeclaracaoCenaCombate, verificarDeclaracaoCenaCombate } from "../src/lib/assinatura-cena-combate.js";
import { cenaAtivaAuditadaNaTx } from "../src/routes/combate.js";

/** Tx simulado: lê uma tabela fixa; aceita .select().from().where().limit().get() e .all(). */
function txSimulado(encontro: unknown[], logs: unknown[]) {
  return {
    select: (cols: unknown) => {
      const chaves = Object.keys(cols as Record<string, unknown>);
      const ehEncontro = chaves.includes("data");
      const ehLogs = chaves.includes("actorId") && chaves.includes("detail");
      return {
        from: () => ({
          where: () => ({
            limit: () => ({
              get: () => (ehEncontro ? encontro[0] : undefined),
            }),
            orderBy: () => ({
              all: () => (ehLogs ? logs : []),
            }),
            all: () => (ehLogs ? logs : []),
          }),
          all: () => (ehLogs ? logs : []),
        }),
      };
    },
  };
}

function logarCena(ativa: Record<string, unknown>, atorId = "ator-a") {
  return {
    actorId: atorId,
    createdAt: "2026-01-01T00:00:00Z",
    detail: JSON.stringify({
      acao: "combate.cena_declarada",
      declaracaoId: ativa.declaracaoId,
      encontroId: ativa.encontroId,
      rodada: ativa.rodada,
      atacanteAtorId: ativa.atacanteAtorId,
      alvoAtorId: ativa.alvoAtorId,
      cena: {
        linhaDeVisao: ativa.linhaDeVisao,
        cobertura: ativa.cobertura,
        ajusteDados: ativa.ajusteDados,
        motivo: ativa.motivo,
      },
    }),
  };
}

describe("Transporte de declaração de cena C4 (finding Major PR #559)", () => {
  const CHAVE = Buffer.from("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", "hex");
  const CAMPANA = "camp-1";
  const ENCONTRO = "enc-1";

  const declaracaoBase = {
    declaracaoId: "dec-1",
    campanhaIdOrigem: CAMPANA,
    encontroId: ENCONTRO,
    atorId: "ator-a",
    atacanteAtorId: "ator-a",
    alvoAtorId: "ator-b",
    rodada: 3,
    linhaDeVisao: true,
    cobertura: "nenhuma",
    ajusteDados: 0,
    motivo: "golpe certeiro",
  };

  const assinatura = assinarDeclaracaoCenaCombate(CHAVE, CAMPANA, ENCONTRO, declaracaoBase);

  const cenaAtivaAssinada = {
    ...declaracaoBase,
    assinaturaProveniencia: assinatura,
  };

  it("com a chave de origem, declaração assinada é válida localmente", () => {
    assert.equal(
      verificarDeclaracaoCenaCombate(CHAVE, CAMPANA, ENCONTRO, declaracaoBase, assinatura),
      true,
    );
  });

  it("cena assinada com chave de origem permanece confiável sem a auditoria importada", () => {
    const tx = txSimulado(
      [{ id: ENCONTRO, campaignId: CAMPANA, data: { cenasC4Ativas: [cenaAtivaAssinada] } }],
      [],
    );

    const resultado = cenaAtivaAuditadaNaTx(
      tx as never,
      CAMPANA,
      ENCONTRO,
      "ator-a",
      "ator-b",
      3,
      CHAVE,
    );

    assert.equal(resultado.status, "confiavel");
    if (resultado.status === "confiavel") {
      assert.equal(resultado.atorId, "ator-a");
      assert.equal(resultado.cena.linhaDeVisao, true);
    }
  });

  it("com auditoria correspondente => confiável (instalação de origem com trilha original)", () => {
    const tx = txSimulado(
      [{ id: ENCONTRO, campaignId: CAMPANA, data: { cenasC4Ativas: [cenaAtivaAssinada] } }],
      [logarCena(declaracaoBase)],
    );

    const resultado = cenaAtivaAuditadaNaTx(
      tx as never,
      CAMPANA,
      ENCONTRO,
      "ator-a",
      "ator-b",
      3,
      CHAVE,
    );

    assert.equal(resultado.status, "confiavel");
    assert.equal(resultado.atorId, "ator-a");
  });

  it("com a chave de outra instalação, a mesma declaração é não confiável (fail-closed)", () => {
    const outraChave = Buffer.alloc(32, 0xaa);
    const tx = txSimulado(
      [{ id: ENCONTRO, campaignId: CAMPANA, data: { cenasC4Ativas: [cenaAtivaAssinada] } }],
      [],
    );

    const resultado = cenaAtivaAuditadaNaTx(
      tx as never,
      CAMPANA,
      ENCONTRO,
      "ator-a",
      "ator-b",
      3,
      outraChave,
    );

    assert.equal(resultado.status, "nao_confiavel");
  });

  it("obterChaveAssinatura sem server_settings rejeita (a chave não viaja no pacote)", async () => {
    const { obterChaveAssinatura } = await import("../src/lib/assinatura-xp.js");
    await assert.rejects(() => obterChaveAssinatura({} as never));
  });
});
