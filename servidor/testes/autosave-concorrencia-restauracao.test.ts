// Teste de concorrência: barreira de geração entre autosave em andamento e restauração.
//
// Cenário real de corrida:
//  1. Agenda-se um autosave (captura a geração atual G1 no agendamento).
//  2. Enquanto o autosave está em andamento, inicia-se uma restauração
//     que avança a geração para G2 via barreira real (iniciarBarreiraRestauracao).
//  3. O autosave deve detectar a mudança de geração APÓS exportar e ANTES de gravar,
//     e DESCARTAR o snapshot antigo (G1 não deve ser gravado).
//  4. Um segundo autosave agendado DEPOIS da restauração (geração estável G2)
//     deve gravar o snapshot normalmente.
//
// O teste prova os dois lados:
// - exportação antiga é descartada (barreira pós-exportação funciona)
// - exportação válida é persistida (controle positivo funciona)
//
// Não usa ganchos de pausa da exportação de produção — apenas a barreira real
// e o debounce do autosave.

import crypto from "node:crypto";
import * as assert from "node:assert";
import { test, describe, before, after } from "node:test";
import * as schema from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { criarExecutorAutosaveComFila, exportarEGravarSeGeracaoAtual } from "../src/lib/autosave-fila.js";
import { criarBancoTemporario, fecharBanco, getDb } from "./_banco-temporario.js";

async function inserirCampanha(db: ReturnType<typeof getDb>, id: string, nome: string) {
  const agora = new Date();
  await db.insert(schema.users).values({ id: "owner-teste", username: "owner-teste", passwordHash: "x", createdAt: agora, updatedAt: agora });
  await db.insert(schema.campaigns).values({
    id,
    name: nome,
    ownerId: "owner-teste",
    status: "preparacao",
    settings: "{}",
    createdAt: agora,
    updatedAt: agora,
  });
}

describe("Autosave vs restauração — barreira de geração (corrida real)", () => {
  let lerGeracaoRestauracao: (campaignId: string) => number;
  let iniciarBarreiraRestauracao: (campaignId: string) => Promise<string | "timeout" | "falha" | null>;

  before(async () => {
    await fecharBanco();
    await criarBancoTemporario();

    // Imports dinâmicos APÓS o banco temporário estar pronto,
    // para que getDb() capture MESTRE_BANCO correto.
    const ioMod = await import("../src/lib/io.js");
    lerGeracaoRestauracao = ioMod.lerGeracaoRestauracao;
    iniciarBarreiraRestauracao = ioMod.iniciarBarreiraRestauracao;
  });

  after(async () => {
    await fecharBanco();
  });

  test("debounce vencido durante exportação ativa é drenado com a geração mais recente", async () => {
    const chamadas: Array<{ campaignId: string; geracao: number }> = [];
    let liberarPrimeira!: () => void;
    let avisarPrimeira!: () => void;
    const primeiraIniciada = new Promise<void>((resolve) => { avisarPrimeira = resolve; });
    const bloqueioPrimeira = new Promise<void>((resolve) => { liberarPrimeira = resolve; });

    const executar = criarExecutorAutosaveComFila(async (campaignId, geracao) => {
      chamadas.push({ campaignId, geracao });
      if (geracao === 1) {
        avisarPrimeira();
        await bloqueioPrimeira;
      }
    });

    const primeira = executar("camp-fila", 1);
    await primeiraIniciada;
    await executar("camp-fila", 2);
    await executar("camp-fila", 3);
    assert.deepEqual(chamadas, [{ campaignId: "camp-fila", geracao: 1 }],
      "não iniciar duas exportações simultâneas da mesma campanha");

    liberarPrimeira();
    await primeira;
    assert.deepEqual(chamadas, [
      { campaignId: "camp-fila", geracao: 1 },
      { campaignId: "camp-fila", geracao: 3 },
    ], "executar a geração mais recente pendente após a exportação ativa");
  });

  test("exportação em andamento é descartada se a restauração avançar a geração", async () => {
    const db = getDb();
    const campaignId = "camp-concorrencia";
    await inserirCampanha(db, campaignId, "Campanha Concorrencia");

    const geracaoAntes = lerGeracaoRestauracao(campaignId);
    let liberarExportacao!: () => void;
    let avisarExportacao!: () => void;
    const exportacaoIniciada = new Promise<void>((resolve) => { avisarExportacao = resolve; });
    const bloqueioExportacao = new Promise<void>((resolve) => { liberarExportacao = resolve; });

    // Usa a mesma barreira de produção, mas segura a exportação por uma
    // Promise explícita. Assim, o teste sabe que a restauração começa
    // DEPOIS de a exportação iniciar e ANTES de a persistência ocorrer.
    const exportacaoAntiga = exportarEGravarSeGeracaoAtual(
      geracaoAntes,
      () => lerGeracaoRestauracao(campaignId),
      async () => {
        avisarExportacao();
        await bloqueioExportacao;
        return { versao: "G1" };
      },
      async (dados) => {
        await db.insert(schema.snapshots).values({
          id: crypto.randomUUID(),
          campaignId,
          kind: "automatico",
          description: "snapshot antigo",
          data: dados as never,
          createdBy: "owner-teste",
          createdAt: new Date(),
        });
      },
    );

    await exportacaoIniciada;
    const restoreId = await iniciarBarreiraRestauracao(campaignId);
    if (typeof restoreId !== "string") {
      liberarExportacao();
      throw new Error("barreira deve iniciar com restoreId válido");
    }

    const geracaoDuranteRestore = lerGeracaoRestauracao(campaignId);
    assert.ok(geracaoDuranteRestore > geracaoAntes, "a restauração deve avançar a geração");

    liberarExportacao();
    const gravouSnapshotAntigo = await exportacaoAntiga;
    assert.strictEqual(gravouSnapshotAntigo, false,
      "a barreira compartilhada deve descartar o resultado exportado na geração antiga");

    const ioMod = await import("../src/lib/io.js");
    await ioMod.liberarBarreiraRestauracao(campaignId, restoreId, "sucesso");

    const antesDoControle = await db.select().from(schema.snapshots)
      .where(eq(schema.snapshots.campaignId, campaignId));
    assert.strictEqual(antesDoControle.length, 0,
      "nenhum snapshot da geração antiga pode ser gravado");

    // Controle positivo: com a geração estável atual, a mesma função de
    // produção deve permitir exportar e persistir normalmente.
    const geracaoAtual = lerGeracaoRestauracao(campaignId);
    const gravouSnapshotAtual = await exportarEGravarSeGeracaoAtual(
      geracaoAtual,
      () => lerGeracaoRestauracao(campaignId),
      async () => ({ versao: "G2" }),
      async (dados) => {
        await db.insert(schema.snapshots).values({
          id: crypto.randomUUID(),
          campaignId,
          kind: "automatico",
          description: "snapshot atual",
          data: dados as never,
          createdBy: "owner-teste",
          createdAt: new Date(),
        });
      },
    );
    assert.strictEqual(gravouSnapshotAtual, true,
      "o snapshot da geração estável deve ser persistido");

    const snapshotsGravados = await db.select().from(schema.snapshots)
      .where(eq(schema.snapshots.campaignId, campaignId));
    assert.strictEqual(snapshotsGravados.length, 1);
    assert.strictEqual(snapshotsGravados[0]?.kind, "automatico");
  });
});
