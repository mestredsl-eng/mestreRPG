// Teste de concorrência: barreira de geração entre autosave em andamento e restauração.
//
// Cenário real de corrida:
//  1. Agenda-se um autosave (captura a geração atual G1 no agendamento).
//  2. O debounce dispara e exportarCampanha() COMEÇA a executar.
//  3. O teste SUSPENDE a exportação em um ponto controlado (pontoFalha "export-iniciada").
//  4. Enquanto a exportação está suspensa, inicia-se uma restauração
//     que avança a geração para G2.
//  5. O teste libera a exportação antiga.
//  6. O autosave deve detectar a mudança de geração APÓS exportar e ANTES de gravar,
//     e DESCARTAR o snapshot antigo (G1 não deve ser gravado).
//  7. Um segundo autosave agendado DEPOIS da restauração (geração estável G2)
//     deve gravar o snapshot normalmente.
//
// O teste prova os dois lados:
// - exportação antiga é descartada (barreira pós-exportação funciona)
// - exportação válida é persistida (controle positivo funciona)

import * as assert from "node:assert";
import { test, describe, before, after } from "node:test";
import * as schema from "../src/db/schema.js";
import { eq } from "drizzle-orm";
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
  let avancarGeracaoRestauracao: (campaignId: string) => number;
  let pausaTesteEmit: (marcador: string) => Promise<void>;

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
    avancarGeracaoRestauracao = ioMod.avancarGeracaoRestauracao;
    pausaTesteEmit = ioMod.pausaTesteEmit;
  });

  after(async () => {
    await fecharBanco();
  });

  test("exportação suspensa durante restauração é descartada; novo autosave grava", async () => {
    const db = getDb();
    await inserirCampanha(db, "camp-concorrencia", "Campanha Concorrência");

    const geracaoAntes = lerGeracaoRestauracao("camp-concorrencia");

    // 1) Agenda um autosave com a geração atual G1.
    agendarAutosave("camp-concorrencia");

    // 2) Aguarda a exportação COMEÇAR (atinge pausaTesteEmit "export-iniciada").
    await pausaTesteEmit(`export-iniciada:camp-concorrencia`);

    // 3) Enquanto a exportação está suspensa, inicia restauração e avança geração para G2.
    await avancarGeracaoRestauracao("camp-concorrencia");
    const geracaoDepois = lerGeracaoRestauracao("camp-concorrencia");
    assert.ok(geracaoDepois > geracaoAntes, "a restauração deve avançar a geração");

    // 4) Libera a exportação antiga (ela continuará, mas deve ser descartada no final).
    await pausaTesteEmit(`export-liberada:camp-concorrencia`);

    // 5) Aguarda o autosave terminar (o debounce já era 0, mas o processamento é async).
    await new Promise((resolve) => setTimeout(resolve, 200));

    // 6) Verifica: NENHUM snapshot antigo foi gravado (G1 descartado).
    const contagemAntes = await db
      .select()
      .from(schema.snapshots)
      .where(eq(schema.snapshots.campaignId, "camp-concorrencia"));
    assert.strictEqual(
      contagemAntes.length,
      0,
      "snapshot antigo NÃO deve ser gravado após a restauração avançar a geração",
    );

    // 7) CONTROLE POSITIVO: segundo autosave, agora com geração estável G2 — DEVE gravar.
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

    // 8) O snapshot gravado deve ser do tipo "automatico" e com a geração atual.
    const snapshotsGravados = await db
      .select()
      .from(schema.snapshots)
      .where(eq(schema.snapshots.campaignId, "camp-concorrencia"));
    assert.ok(snapshotsGravados.some((s) => s.kind === "automatico"), "deve haver snapshot automático");
  });
});