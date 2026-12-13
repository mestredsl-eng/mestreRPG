// Teste de concorrência: barreira de geração entre autosave em andamento e restauração.
//
// Cenário:
//  1. Agenda-se um autosave (captura a geração atual G1 no agendamento).
//  2. Executa-se uma restauração (avança a geração para G2).
//  3. O exportador atrasado (debounce já disparado) tenta escrever o snapshot
//     antigo G1 — deve ser REJEITADO porque lerGeracaoRestauracao() != G1.
//  4. Um segundo autosave agendado depois da restauração deve ser gravado
//     normalmente (geração estável G2).
//
// O banco temporário é recriado entre testes para isolar a instância SQLite
// (getDb() faz cache em `instancia`).

import * as assert from "node:assert";
import { test } from "node:test";
import * as schema from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { criarBancoTemporario, fecharBanco, getDb } from "./_banco-temporario.js";
import { agendarAutosave } from "../src/lib/autosave.js";
import { lerGeracaoRestauracao, avancarGeracaoRestauracao } from "../src/lib/io.js";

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

/** Deixa os macrotasks pendentes (setTimeout do debounce) executarem. */
async function tick(ms = 50) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

test("Autosave vs restauração — barreira de geração", async (t) => {
  await fecharBanco();
  process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS = "0";
  await criarBancoTemporario();
  const db = getDb();
  await inserirCampanha(db, "camp-concorrencia", "Campanha Concorrência");

  const geracaoAntes = lerGeracaoRestauracao("camp-concorrencia");

  // 1) Agenda um autosave com a geração atual (captura no agendamento).
  agendarAutosave("camp-concorrencia");

  // 2) Restauração: avança a geração para G2.
  await avancarGeracaoRestauracao("camp-concorrencia");
  const geracaoDepois = lerGeracaoRestauracao("camp-concorrencia");
  assert.ok(geracaoDepois > geracaoAntes, "a restauração deve avançar a geração");

  // 3) Deixa o exportador atrasado (debounce 0 já disparou) executar — ele deve
  //    descartar o snapshot antigo porque a geração mudou (G1 != G2).
  await tick();
  const contagemAntes = await db
    .select()
    .from(schema.snapshots)
    .where(eq(schema.snapshots.campaignId, "camp-concorrencia"));
  assert.strictEqual(
    contagemAntes.length,
    0,
    "snapshot antigo não pode ser gravado após a restauração",
  );

  // 4) Segundo autosave, agora com geração estável G2 — deve gravar.
  agendarAutosave("camp-concorrencia");
  await tick();
  const contagemDepois = await db
    .select()
    .from(schema.snapshots)
    .where(eq(schema.snapshots.campaignId, "camp-concorrencia"));
  assert.ok(contagemDepois.length >= 1, "novo snapshot deve ser gravado com geração estável");

  await fecharBanco();
});