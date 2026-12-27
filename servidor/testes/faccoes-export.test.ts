import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.js";

test("SOC-1 exportação e restauração preservam facções, membros, conhecimentos e ACL", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mestre-faccoes-io-"));
  const env = {
    banco: process.env.MESTRE_BANCO,
    arquivos: process.env.MESTRE_ARQUIVOS,
    backups: process.env.MESTRE_BACKUPS,
    state: process.env.MESTRE_STATE_DIR,
  };
  process.env.MESTRE_BANCO = join(dir, "teste.db");
  process.env.MESTRE_ARQUIVOS = join(dir, "arquivos");
  process.env.MESTRE_BACKUPS = join(dir, "backups");
  process.env.MESTRE_STATE_DIR = join(dir, "state");

  const { getDb, fecharBanco } = await import("../src/db/index.js");
  try {
    const db = getDb();
    migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });

    const now = new Date("2026-12-19T12:00:00.000Z");
    const cid = "camp_exp_1";

    db.insert(schema.users).values([
      { id: "usr_mestre", username: "mestre_exp", passwordHash: "x", createdAt: now, updatedAt: now },
      { id: "usr_jog", username: "jog_exp", passwordHash: "x", createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.campaigns).values([
      { id: cid, name: "Campanha Export", ownerId: "usr_mestre", createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.memberships).values([
      { id: "mem_m", campaignId: cid, userId: "usr_mestre", role: "mestre", status: "ativo", createdAt: now, updatedAt: now },
      { id: "mem_j", campaignId: cid, userId: "usr_jog", role: "jogador", status: "ativo", createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.characters).values([
      { id: "char_1", campaignId: cid, membershipId: "mem_j", name: "Agente X", data: {}, overrides: {}, status: "aprovada", isNpc: false, createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.factions).values([
      { id: "fac_secret", campaignId: cid, name: "Ordem Oculta", description: "Secreta", discoveryScope: "concedida", status: "ativa", createdByMembershipId: "mem_m", createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.factionMembers).values([
      { id: "fm_1", campaignId: cid, factionId: "fac_secret", characterId: "char_1", affiliation: "infiltrado", functionKey: "espião", authorityKey: "oficial", status: "ativo", createdByMembershipId: "mem_m", createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.factionKnowledge).values([
      { id: "fk_1", campaignId: cid, factionId: "fac_secret", key: "segredo", label: "Segredo Maior", content: "Documento X", accessScope: "concedida", status: "ativo", createdByMembershipId: "mem_m", createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.factionAccessGrants).values([
      { id: "fag_1", campaignId: cid, factionId: "fac_secret", factionMemberId: "fm_1", targetType: "existencia", targetId: "__existencia__", status: "ativa", grantedByMembershipId: "mem_m", grantedAt: now, createdAt: now },
      { id: "fag_2", campaignId: cid, factionId: "fac_secret", factionMemberId: "fm_1", targetType: "conhecimento", targetId: "fk_1", status: "ativa", grantedByMembershipId: "mem_m", grantedAt: now, createdAt: now },
    ]).run();

    db.insert(schema.factionDossiers).values([
      { id: "fd_1", campaignId: cid, factionId: "fac_secret", targetCharacterId: "char_1",
        knowledgeId: "fk_1", status: "suspeito", createdAt: now, updatedAt: now },
    ]).run();

    db.insert(schema.factionEvidence).values([
      { id: "fe_1", campaignId: cid, factionId: "fac_secret", knowledgeId: "fk_1", sourceType: "manual", summary: "Carta interceptada", confidence: "certeza", recordedByMembershipId: "mem_m", recordedAt: now },
      { id: "fe_exp2", campaignId: cid, factionId: "fac_secret", knowledgeId: "fk_1", dossierId: "fd_1",
        sourceType: "manual", originId: "origem-a", classification: "direta", nature: "direta",
        observedAtWorldMs: 1200, method: "observação", context: "Arquivo da estação",
        integrityStatus: "integra", summary: "Registro direto", confidence: "certeza",
        recordedByMembershipId: "mem_m", recordedAt: now },
    ]).run();

    db.insert(schema.factionDossierEvents).values([
      { id: "fde_1", campaignId: cid, factionId: "fac_secret", dossierId: "fd_1",
        evidenceId: "fe_exp2", eventType: "evidencia_registrada", reason: "Registro original",
        actorMembershipId: "mem_m", createdAt: now },
    ]).run();

    // EXP-2: o dossiê, a proveniência das evidências e os eventos viajam juntos no backup.
    // 1. Exporta campanha e valida que as facções estão no pacote exportado
    const { exportarCampanha } = await import("../src/lib/estado.js");
    const estado = await exportarCampanha(cid);

    assert.ok(estado.factions && estado.factions.length === 1, "factions deve conter 1 registro");
    assert.equal(estado.factions[0].id, "fac_secret");
    assert.equal(estado.factions[0].name, "Ordem Oculta");

    assert.ok(estado.factionMembers && estado.factionMembers.length === 1, "factionMembers deve conter 1 registro");
    assert.equal(estado.factionMembers[0].id, "fm_1");
    assert.equal(estado.factionMembers[0].affiliation, "infiltrado");

    assert.ok(estado.factionKnowledge && estado.factionKnowledge.length === 1, "factionKnowledge deve conter 1 registro");
    assert.equal(estado.factionKnowledge[0].id, "fk_1");
    assert.equal(estado.factionKnowledge[0].key, "segredo");

    assert.ok(estado.factionAccessGrants && estado.factionAccessGrants.length === 2, "factionAccessGrants deve conter 2 registros");

    assert.ok(estado.factionEvidence && estado.factionEvidence.length === 2, "factionEvidence deve conter 2 registros");
    assert.ok(estado.factionEvidence.some((e) => e.id === "fe_1"));
    assert.ok(estado.factionDossiers && estado.factionDossiers.length === 1, "factionDossiers deve conter 1 registro");
    assert.equal(estado.factionDossiers[0].id, "fd_1");
    assert.ok(estado.factionDossierEvents && estado.factionDossierEvents.length === 1, "factionDossierEvents deve conter 1 registro");
    assert.equal(estado.factionDossierEvents[0].evidenceId, "fe_exp2");

    // 2. Restaura o estado na mesma campanha (wipe e recriação)
    const { restaurarEstado } = await import("../src/lib/restaurar.js");
    await restaurarEstado(cid, estado, { origem: "interna" });

    // 3. Valida integridade após restauração
    const facsRestauradas = db.select().from(schema.factions).where(eq(schema.factions.campaignId, cid)).all();
    assert.equal(facsRestauradas.length, 1);
    assert.equal(facsRestauradas[0].id, "fac_secret");

    const memsRestaurados = db.select().from(schema.factionMembers).where(eq(schema.factionMembers.campaignId, cid)).all();
    assert.equal(memsRestaurados.length, 1);
    assert.equal(memsRestaurados[0].affiliation, "infiltrado");

    const conhecimentosRestaurados = db.select().from(schema.factionKnowledge).where(eq(schema.factionKnowledge.campaignId, cid)).all();
    assert.equal(conhecimentosRestaurados.length, 1);
    assert.equal(conhecimentosRestaurados[0].key, "segredo");
    assert.equal(conhecimentosRestaurados[0].content, "Documento X");

    const grantsRestaurados = db.select().from(schema.factionAccessGrants).where(eq(schema.factionAccessGrants.campaignId, cid)).all();
    assert.equal(grantsRestaurados.length, 2);

    const evidRestauradas = db.select().from(schema.factionEvidence).where(eq(schema.factionEvidence.campaignId, cid)).all();
    assert.equal(evidRestauradas.length, 2);
    assert.ok(evidRestauradas.some((e) => e.summary === "Carta interceptada"));
    const dossiesRestaurados = db.select().from(schema.factionDossiers).where(eq(schema.factionDossiers.campaignId, cid)).all();
    assert.equal(dossiesRestaurados.length, 1);
    assert.equal(dossiesRestaurados[0].targetCharacterId, "char_1");
    const eventosRestaurados = db.select().from(schema.factionDossierEvents).where(eq(schema.factionDossierEvents.campaignId, cid)).all();
    assert.equal(eventosRestaurados.length, 1);
    assert.equal(eventosRestaurados[0].evidenceId, "fe_exp2");
    const evidenciaExp2Restaurada = evidRestauradas.find((e) => e.id === "fe_exp2");
    assert.equal(evidenciaExp2Restaurada?.originId, "origem-a");
    assert.equal(evidenciaExp2Restaurada?.dossierId, "fd_1");

  } finally {
    try {
      fecharBanco();
    } finally {
      for (const [key, value] of Object.entries(env)) {
        const name = ({ banco: "MESTRE_BANCO", arquivos: "MESTRE_ARQUIVOS", backups: "MESTRE_BACKUPS", state: "MESTRE_STATE_DIR" } as const)[key as keyof typeof env];
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // cleanup best-effort no Windows
      }
    }
  }
});
