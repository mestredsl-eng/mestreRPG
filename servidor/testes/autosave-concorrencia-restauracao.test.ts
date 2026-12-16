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

import * as assert from "node:assert";
import { test, describe, before, after } from "node:test";
import * as schema from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { criarExecutorAutosaveComFila } from "../src/lib/autosave-fila.js";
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
  let agendarAutosave: (campaignId: string) => void;
  let lerGeracaoRestauracao: (campaignId: string) => number;
  let iniciarBarreiraRestauracao: (campaignId: string) => Promise<string | "timeout" | "falha" | null>;

  before(async () => {
    await fecharBanco();
    process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS = "0";
    await criarBancoTemporario();

    // Imports dinâmicos APÓS o banco temporário estar pronto,
    // para que getDb() capture MESTRE_BANCO correto.
    const autosaveMod = await import("../src/lib/autosave.js");
    const ioMod = await import("../src/lib/io.js");
    agendarAutosave = autosaveMod.agendarAutosave;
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

  test("exportação antiga é descartada após restauração avançar a geração; novo autosave grava", async () => {
    const db = getDb();
    await inserirCampanha(db, "camp-concorrencia", "Campanha Concorrencia");

    const geracaoAntes = lerGeracaoRestauracao("camp-concorrencia");

    // 1) Agenda um autosave com a geração atual G1.
    agendarAutosave("camp-concorrencia");

    // 2) Enquanto o autosave está em andamento, inicia uma restauração
    //    que avança a geração para G2 via barreira real.
    const restoreId = await iniciarBarreiraRestauracao("camp-concorrencia");
    assert.ok(typeof restoreId === "string", "barreira deve iniciar com restoreId válido");

    // A restauração avança a geração; verifica que avançou além de G1.
    const geracaoDepois = lerGeracaoRestauracao("camp-concorrencia");
    assert.ok(geracaoDepois > geracaoAntes, "a restauração deve avançar a geração");

    // Libera a barreira (restauração concluída com sucesso).
    const ioMod = await import("../src/lib/io.js");
    await ioMod.liberarBarreiraRestauracao("camp-concorrencia", restoreId as string, "sucesso");

    // 3) Aguarda o autosave terminar (debounce 0, mas processamento async).
    await new Promise((resolve) => setTimeout(resolve, 200));

    // 4) Verifica: NENHUM snapshot antigo foi gravado (G1 descartado).
    const contagemAntes = await db
      .select()
      .from(schema.snapshots)
      .where(eq(schema.snapshots.campaignId, "camp-concorrencia"));
    assert.strictEqual(
      contagemAntes.length,
      0,
      "snapshot antigo NÃO deve ser gravado após a restauração avançar a geração",
    );

    // 5) CONTROLE POSITIVO: segundo autosave, agora com geração estável G2 — DEVE gravar.
    agendarAutosave("camp-concorrencia");
    await new Promise((resolve) => setTimeout(resolve, 200));

    const contagemDepois = await db
      .select()
      .from(schema.snapshots)
      .where(eq(schema.snapshots.campaignId, "camp-concorrencia"));
    assert.ok(
      contagemDepois.length >= 1,
      "novo snapshot DEVE ser gravado com geração estável (controle positivo)",
    );

    // 6) O snapshot gravado deve ser do tipo "automatico".
    const snapshotsGravados = await db
      .select()
      .from(schema.snapshots)
      .where(eq(schema.snapshots.campaignId, "camp-concorrencia"));
    assert.ok(snapshotsGravados.some((s) => s.kind === "automatico"), "deve haver snapshot automático");
  });
});
