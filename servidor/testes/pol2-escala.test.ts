import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "../src/db/schema.js";

const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;

test("POL-2A resolve escalas, plantão, jurisdição e regras sem presumir serviço", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mestre-pol2a-"));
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
    // relogio-mundo.ts inicializa getDb() no import; carregar só após MESTRE_BANCO
    // apontar para a base descartável evita tocar no banco real durante a suíte.
    const {
      escalaCobreInstante, jurisdicaoPolicialAbrangeNaTx,
      membrosPoliciaisDePlantaoNaTx, validarRegraDespachoPolicial,
    } = await import("../src/lib/pol2-escala.js");
    // Contrato do calendário: mundoMs=0 é domingo 00:00; domingo=0 e segunda=1.
    assert.equal(escalaCobreInstante([0], 0, 60, 0), true,
      "o instante zero pertence ao domingo do calendário da campanha");
    assert.equal(escalaCobreInstante([1], 0, 60, DIA), true,
      "o primeiro dia após o instante zero é segunda-feira");
    assert.equal(escalaCobreInstante([0], 0, 60, DIA), false,
      "o domingo não se repete no segundo dia do calendário");
    assert.equal(escalaCobreInstante([0], 22 * 60, 6 * 60, 23 * HORA), true,
      "domingo 23h está no plantão que atravessa a meia-noite");
    assert.equal(escalaCobreInstante([0], 22 * 60, 6 * 60, DIA + 5 * HORA + 59 * 60_000), true,
      "segunda 05:59 continua no plantão iniciado domingo");
    assert.equal(escalaCobreInstante([0], 22 * 60, 6 * 60, DIA + 6 * HORA), false,
      "fim do intervalo é exclusivo");
    assert.equal(escalaCobreInstante([1], 22 * 60, 6 * 60, 2 * DIA + HORA), true,
      "terça 01h pertence ao turno iniciado segunda");
    assert.equal(escalaCobreInstante([0], 22 * 60, 6 * 60, 10 * HORA), false,
      "cargo e dia sem janela não equivalem a plantão");
    assert.equal(escalaCobreInstante([], 0, 60, 0), false);
    assert.equal(escalaCobreInstante([0, 0], 0, 60, 0), false);
    assert.equal(escalaCobreInstante([7], 0, 60, 0), false);
    assert.equal(escalaCobreInstante([0], 0, 0, 0), false);
    assert.equal(escalaCobreInstante([0], 0, 60, -1), false);

    const regra = {
      occurrenceType: "assalto",
      mission: "resposta_inicial",
      requiredCargos: ["patrulheiro"],
      requiredVehicleKinds: ["viatura"],
      requiredEquipmentKinds: ["radio"],
      allowedTransportModes: ["caminhada", "veiculo_proprio"],
      priorityBase: 70,
    };
    assert.deepEqual(validarRegraDespachoPolicial(regra), {
      tipoOcorrencia: "assalto",
      missao: "resposta_inicial",
      cargosObrigatorios: ["patrulheiro"],
      veiculosObrigatorios: ["viatura"],
      equipamentosObrigatorios: ["radio"],
      transportesPermitidos: ["caminhada", "veiculo_proprio"],
      prioridadeBase: 70,
    });
    assert.equal(validarRegraDespachoPolicial({ ...regra, occurrenceType: "crime_inventado" }), null);
    assert.equal(validarRegraDespachoPolicial({ ...regra, mission: "" }), null);
    assert.equal(validarRegraDespachoPolicial({ ...regra, requiredCargos: [] }), null,
      "sem cargos requeridos não se presume qualquer agente");
    assert.equal(validarRegraDespachoPolicial({ ...regra, allowedTransportModes: [] }), null,
      "sem modalidade configurada não se inventa deslocamento");
    assert.equal(validarRegraDespachoPolicial({ ...regra, allowedTransportModes: ["teleporte"] }), null);
    assert.equal(validarRegraDespachoPolicial({ ...regra, priorityBase: 101 }), null);
    assert.equal(validarRegraDespachoPolicial({ ...regra, priorityBase: 0 }), null);
    assert.equal(validarRegraDespachoPolicial({ ...regra, requiredCargos: ["patrulheiro", "patrulheiro"] }), null);

    const db = getDb();
    migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
    const now = new Date("2026-12-19T12:00:00.000Z");
    const mundoDomingo23 = 23 * HORA;
    db.insert(schema.users).values([
      { id: "u-mestre", username: "mestre", passwordHash: "x", createdAt: now, updatedAt: now },
      { id: "u-policial", username: "policial", passwordHash: "x", createdAt: now, updatedAt: now },
    ]).run();
    db.insert(schema.campaigns).values({
      id: "camp-pol2", name: "Cidade", ownerId: "u-mestre", createdAt: now, updatedAt: now,
    }).run();
    db.insert(schema.memberships).values([
      { id: "membership-mestre", campaignId: "camp-pol2", userId: "u-mestre",
        role: "mestre", status: "ativo", createdAt: now, updatedAt: now },
      { id: "membership-policial", campaignId: "camp-pol2", userId: "u-policial",
        role: "jogador", status: "ativo", createdAt: now, updatedAt: now },
    ]).run();
    db.insert(schema.territories).values([
      { id: "territorio-a", campaignId: "camp-pol2", nome: "Distrito A", slug: "distrito-a", createdAt: now, updatedAt: now },
      { id: "territorio-b", campaignId: "camp-pol2", nome: "Distrito B", slug: "distrito-b", createdAt: now, updatedAt: now },
    ]).run();
    db.insert(schema.publicOrgans).values({
      id: "policia-a", campaignId: "camp-pol2", territoryId: "territorio-a",
      tipo: "policia", nome: "Delegacia A", data: {}, status: "ativo", createdAt: now, updatedAt: now,
    }).run();
    db.insert(schema.characters).values([
      { id: "npc-plantao", campaignId: "camp-pol2", membershipId: "membership-mestre", name: "Oficial em escala", data: {}, overrides: {}, status: "aprovada", isNpc: true, createdAt: now, updatedAt: now },
      { id: "npc-plantao-2", campaignId: "camp-pol2", membershipId: "membership-policial", name: "Segundo oficial em escala", data: {}, overrides: {}, status: "aprovada", isNpc: true, createdAt: now, updatedAt: now },
      { id: "npc-morto", campaignId: "camp-pol2", membershipId: "membership-mestre", name: "Oficial morto", data: { __morte: [{ em: "2026-12-19T12:00:00.000Z" }] }, overrides: {}, status: "aprovada", isNpc: true, createdAt: now, updatedAt: now },
      { id: "npc-rascunho", campaignId: "camp-pol2", membershipId: "membership-mestre", name: "Oficial rascunho", data: {}, overrides: {}, status: "rascunho", isNpc: true, createdAt: now, updatedAt: now },
      { id: "npc-membro", campaignId: "camp-pol2", membershipId: "membership-mestre", name: "Oficial vinculado", data: {}, overrides: {}, status: "aprovada", isNpc: true, createdAt: now, updatedAt: now },
      { id: "pc-jogador", campaignId: "camp-pol2", membershipId: "membership-mestre", name: "Jogador", data: {}, overrides: {}, status: "aprovada", isNpc: false, createdAt: now, updatedAt: now },
    ]).run();
    db.insert(schema.orgMembers).values([
      { id: "orgm-plantao", campaignId: "camp-pol2", organId: "policia-a", characterId: "npc-plantao", membershipId: null, cargo: "patrulheiro", inicio: now, status: "ativo", createdAt: now, updatedAt: now },
      { id: "orgm-plantao-2", campaignId: "camp-pol2", organId: "policia-a", characterId: "npc-plantao-2", membershipId: "membership-policial", cargo: "vice", inicio: now, status: "ativo", createdAt: now, updatedAt: now },
      { id: "orgm-morto", campaignId: "camp-pol2", organId: "policia-a", characterId: "npc-morto", membershipId: null, cargo: "guarda", inicio: now, status: "ativo", createdAt: now, updatedAt: now },
      { id: "orgm-rascunho", campaignId: "camp-pol2", organId: "policia-a", characterId: "npc-rascunho", membershipId: null, cargo: "cadete", inicio: now, status: "ativo", createdAt: now, updatedAt: now },
      { id: "orgm-membro", campaignId: "camp-pol2", organId: "policia-a", characterId: "npc-membro", membershipId: "membership-mestre", cargo: "investigador", inicio: now, status: "ativo", createdAt: now, updatedAt: now },
      { id: "orgm-jogador", campaignId: "camp-pol2", organId: "policia-a", characterId: "pc-jogador", membershipId: null, cargo: "civil", inicio: now, status: "ativo", createdAt: now, updatedAt: now },
    ]).run();
db.insert(schema.publicOrganShifts).values({
      id: "shift-noturno", campaignId: "camp-pol2", organId: "policia-a", nome: "Noturno",
      diasSemana: [0], inicioMinuto: 22 * 60, fimMinuto: 6 * 60, status: "ativo", createdAt: now, updatedAt: now,
      requestId: "req-test", requestPayloadHash: "hash-test",
    }).run();
    db.insert(schema.publicOrganShiftMembers).values([
      { id: "shift-npc", campaignId: "camp-pol2", shiftId: "shift-noturno", orgMemberId: "orgm-plantao", status: "ativo", createdAt: now, updatedAt: now },
      { id: "shift-npc-2", campaignId: "camp-pol2", shiftId: "shift-noturno", orgMemberId: "orgm-plantao-2", status: "ativo", createdAt: now, updatedAt: now },
      { id: "shift-morto", campaignId: "camp-pol2", shiftId: "shift-noturno", orgMemberId: "orgm-morto", status: "ativo", createdAt: now, updatedAt: now },
      { id: "shift-rascunho", campaignId: "camp-pol2", shiftId: "shift-noturno", orgMemberId: "orgm-rascunho", status: "ativo", createdAt: now, updatedAt: now },
      { id: "shift-membro", campaignId: "camp-pol2", shiftId: "shift-noturno", orgMemberId: "orgm-membro", status: "ativo", createdAt: now, updatedAt: now },
      { id: "shift-jogador", campaignId: "camp-pol2", shiftId: "shift-noturno", orgMemberId: "orgm-jogador", status: "ativo", createdAt: now, updatedAt: now },
    ]).run();
    db.insert(schema.publicOrganJurisdictions).values({
      id: "jur-a", campaignId: "camp-pol2", organId: "policia-a", territoryId: "territorio-a",
      status: "ativo", createdAt: now, updatedAt: now,
    }).run();

    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", mundoDomingo23,
    )).map((m) => m.characterId), ["npc-membro", "npc-plantao", "npc-plantao-2"],
    "NPCs vivos, aprovados, com filiação atual e explicitamente escalados ficam de plantão");

    // Uma associação antiga pode continuar ativa depois de o personagem ser
    // transferido para outra membership. O despacho precisa comparar os dois IDs.
    db.update(schema.orgMembers).set({ membershipId: "membership-mestre", updatedAt: now })
      .where(eq(schema.orgMembers.id, "orgm-plantao-2")).run();
    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", mundoDomingo23,
    )).map((m) => m.characterId), ["npc-membro", "npc-plantao"],
    "um vínculo ainda ativo mas diferente da membership atual não mantém o NPC elegível");
    db.update(schema.orgMembers).set({ membershipId: "membership-policial", updatedAt: now })
      .where(eq(schema.orgMembers.id, "orgm-plantao-2")).run();

    db.insert(schema.publicOrganShiftExceptions).values({
      id: "afastamento-plantao", campaignId: "camp-pol2", organId: "policia-a",
      orgMemberId: "orgm-plantao", inicioMundoMs: mundoDomingo23 - HORA,
      fimMundoMs: mundoDomingo23 + HORA, tipo: "afastamento", motivo: "licença",
      status: "ativo", createdAt: now, updatedAt: now,
    }).run();
    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", mundoDomingo23,
    )).map((m) => m.characterId), ["npc-membro", "npc-plantao-2"],
    "afastamento ativo prevalece sobre escala recorrente");

    db.insert(schema.publicOrganShiftExceptions).values({
      id: "indisponibilidade-plantao", campaignId: "camp-pol2", organId: "policia-a",
      orgMemberId: "orgm-plantao", inicioMundoMs: mundoDomingo23 - HORA,
      fimMundoMs: mundoDomingo23 + HORA, tipo: "indisponivel", motivo: "recurso indisponível",
      status: "ativo", createdAt: now, updatedAt: now,
    }).run();
    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", mundoDomingo23,
    )).map((m) => m.characterId), ["npc-membro", "npc-plantao-2"],
    "afastamento e indisponibilidade sobrepostos continuam bloqueando o agente");

    db.update(schema.publicOrganShiftExceptions).set({ status: "cancelado", updatedAt: now })
      .where(eq(schema.publicOrganShiftExceptions.id, "afastamento-plantao")).run();
    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", mundoDomingo23,
    )).map((m) => m.characterId), ["npc-membro", "npc-plantao-2"],
    "cancelar um afastamento não remove outra indisponibilidade sobreposta");

    db.update(schema.publicOrganShiftExceptions).set({ status: "cancelado", updatedAt: now })
      .where(eq(schema.publicOrganShiftExceptions.id, "indisponibilidade-plantao")).run();
    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", mundoDomingo23,
    )).map((m) => m.characterId), ["npc-membro", "npc-plantao", "npc-plantao-2"],
    "o agente retorna à equipe quando todas as exceções são canceladas");

    db.update(schema.memberships).set({ status: "removido", updatedAt: now })
      .where(eq(schema.memberships.id, "membership-mestre")).run();
    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", mundoDomingo23,
    )).map((m) => m.characterId), ["npc-plantao", "npc-plantao-2"],
    "NPC vinculado a membership removida não permanece elegível");

    assert.deepEqual(db.transaction((tx) => membrosPoliciaisDePlantaoNaTx(
      tx, "camp-pol2", "policia-a", DIA + 6 * HORA,
    )), [], "na borda final da escala noturna o agente já não está de plantão");
    assert.equal(db.transaction((tx) => jurisdicaoPolicialAbrangeNaTx(
      tx, "camp-pol2", "policia-a", "territorio-a",
    )), true);
    assert.equal(db.transaction((tx) => jurisdicaoPolicialAbrangeNaTx(
      tx, "camp-pol2", "policia-a", "territorio-b",
    )), false, "sede não implica jurisdição em outro território");
    assert.equal(db.transaction((tx) => jurisdicaoPolicialAbrangeNaTx(
      tx, "camp-pol2", "policia-a", null,
    )), false);
  } finally {
    try { fecharBanco(); } finally {
      for (const [key, value] of Object.entries({
        MESTRE_BANCO: env.banco, MESTRE_ARQUIVOS: env.arquivos,
        MESTRE_BACKUPS: env.backups, MESTRE_STATE_DIR: env.state,
      })) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
