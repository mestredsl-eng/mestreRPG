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
    // Imports que alcançam titularidade.ts/getDb só ocorrem após MESTRE_BANCO
    // apontar para o SQLite temporário; imports estáticos abriam o banco padrão.
    const {
      materializarDespachosPoliciaisNaTx,
      personagensOcupadosEmDespachosNaTx,
      prioridadeGravidadeRelatada,
      reconciliarDespachosEncerradosNaTx,
      recursosDespachoPolicialValidosNaTx,
      veiculoPolicialElegivelNaTx,
    } = await import("../src/lib/pol2-despacho.js");
    const { selecionarTransporteNpcNaTx } = await import("../src/lib/npc-transporte.js");
    const {
      escalaCobreInstante, jurisdicaoPolicialAbrangeNaTx,
      membrosPoliciaisDePlantaoNaTx, validarRegraDespachoPolicial,
    } = await import("../src/lib/pol2-escala.js");
  assert.equal(prioridadeGravidadeRelatada("grave"), 3);
  assert.equal(prioridadeGravidadeRelatada("moderada"), 2);
  assert.equal(prioridadeGravidadeRelatada("leve"), 1);
  assert.equal(prioridadeGravidadeRelatada(null), 0);
  assert.equal(prioridadeGravidadeRelatada("extrema"), 0,
    "gravidade desconhecida não pode receber prioridade inventada");

  // Contrato do calendário: mundoMs=0 é domingo 00:00; domingo=0 e segunda=1.
  assert.equal(escalaCobreInstante([0], 0, 60, 0), true,
    "o instante zero pertence ao domingo do calendário da campanha");
  assert.equal(escalaCobreInstante([1], 0, 60, DIA), true,
    "o primeiro dia após o instante zero é segunda-feira");
  assert.equal(escalaCobreInstante([0], 0, 60, DIA), false,
    "o domingo não se repete no segundo dia do calendário");
  // Calendário lógico: epoch 0 = domingo 00:00; nenhuma dependência de fuso.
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
      diasSemana: [0], inicioMinuto: 22 * 60, fimMinuto: 6 * 60, status: "ativo",
      requestId: "11111111-1111-4111-8111-111111111114",
      requestPayloadHash: "1111111111111111111111111111111111111111111111111111111111111111",
      createdAt: now, updatedAt: now,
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

    // POL-2B: fila pendente sem inventar equipe quando não há jurisdição/regra.
    db.insert(schema.worldPlaces).values([
      { id: "place-pol2-a", campaignId: "camp-pol2", nome: "Local Distrito A", tipo: "poi", territoryId: "territorio-a", acesso: "livre", data: {}, arquivado: false, createdAt: now, updatedAt: now },
      { id: "place-pol2-b", campaignId: "camp-pol2", nome: "Local Distrito B", tipo: "poi", territoryId: "territorio-b", acesso: "livre", data: {}, arquivado: false, createdAt: now, updatedAt: now },
    ]).run();
    db.insert(schema.worldRoutes).values({
      id: "route-pol2", campaignId: "camp-pol2",
      origemPlaceId: "place-pol2-a", destinoPlaceId: "place-pol2-b",
      tipo: "rua", sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
      distanciaMetros: 1000, geometria: [], arquivado: false,
      createdAt: now, updatedAt: now,
    }).run();
    db.insert(schema.incidents).values([
      { id: "incident-pol2-a", campaignId: "camp-pol2", placeId: "place-pol2-a", characterId: null, tipo: "assalto", status: "reportado", gravidade: "grave", descricao: null, procedureId: null, custos: {}, despachadoParaId: null, abertoMundoMs: mundoDomingo23, fimMundoMs: null, requestId: null, payloadHash: null, data: {}, createdAt: now, updatedAt: now },
      { id: "incident-pol2-b", campaignId: "camp-pol2", placeId: "place-pol2-b", characterId: null, tipo: "roubo", status: "reportado", gravidade: "moderada", descricao: null, procedureId: null, custos: {}, despachadoParaId: null, abertoMundoMs: mundoDomingo23 + 1, fimMundoMs: null, requestId: null, payloadHash: null, data: {}, createdAt: now, updatedAt: now },
    ]).run();
    const filaInicial = db.transaction((tx) => materializarDespachosPoliciaisNaTx(
      tx, "camp-pol2", mundoDomingo23,
    ));
    assert.deepEqual(filaInicial, { avaliados: 2, despachados: 0, pendentes: 2 });
    const pendentes = db.select().from(schema.publicPoliceDispatches)
      .where(eq(schema.publicPoliceDispatches.campaignId, "camp-pol2")).all();
    assert.equal(pendentes.length, 2, "uma linha idempotente por ocorrência/ missão");
    assert.equal(pendentes.find((x) => x.sourceId === "incident-pol2-a")?.motivoPendente,
      "regra_despacho_ausente_ou_invalida", "jurisdição existe mas não há regra configurada");
    assert.equal(pendentes.find((x) => x.sourceId === "incident-pol2-b")?.motivoPendente,
      "sem_jurisdicao_policial_ativa", "sede não concede jurisdição ao distrito vizinho");
    const auditoriasIndisponibilidade = db.select().from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "policia.despacho_indisponivel")).all();
    assert.equal(auditoriasIndisponibilidade.length, 2,
      "cada despacho pendente registra a razão de indisponibilidade");
    assert.equal((auditoriasIndisponibilidade[0].detail as Record<string, unknown>).mundoMs, mundoDomingo23,
      "auditoria da indisponibilidade preserva o instante do relógio do mundo");
    db.transaction((tx) => materializarDespachosPoliciaisNaTx(tx, "camp-pol2", mundoDomingo23));
    assert.equal(db.select().from(schema.publicPoliceDispatches)
      .where(eq(schema.publicPoliceDispatches.campaignId, "camp-pol2")).all().length, 2,
    "retry não duplica despachos pendentes");
    assert.equal(db.select().from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "policia.despacho_indisponivel")).all().length, 2,
    "retry com o mesmo motivo não duplica eventos de indisponibilidade");

    // Caminho positivo: com regra explícita, policial em plantão e ocorrência
    // dentro da jurisdição, o despacho é materializado sem inventar recursos.
    db.update(schema.characters).set({ currentPlaceId: "place-pol2-a", updatedAt: now })
      .where(eq(schema.characters.id, "npc-plantao")).run();
    db.insert(schema.publicOrganDispatchRules).values({
      id: "rule-pol2-assalto", campaignId: "camp-pol2", organId: "policia-a",
      occurrenceType: "assalto", mission: "resposta_inicial",
      requiredCargos: ["patrulheiro"], requiredVehicleKinds: [], requiredEquipmentKinds: [],
      allowedTransportModes: ["caminhada"], priorityBase: 70, status: "ativo",
      createdAt: now, updatedAt: now,
    }).run();
    const resultadoDespacho = db.transaction((tx) => materializarDespachosPoliciaisNaTx(
      tx, "camp-pol2", mundoDomingo23,
    ));
    assert.deepEqual(resultadoDespacho, { avaliados: 2, despachados: 1, pendentes: 1 });
    const despachoAssalto = db.select().from(schema.publicPoliceDispatches)
      .where(eq(schema.publicPoliceDispatches.sourceId, "incident-pol2-a")).get();
    assert.equal(despachoAssalto?.status, "em_cena",
      "equipe já no local é despachada sem iniciar viagem fictícia");
    assert.equal(despachoAssalto?.motivoPendente, null);
    assert.equal((despachoAssalto?.data as Record<string, unknown>).aceitoMundoMs, mundoDomingo23,
      "o aceite automático fica registrado no instante de mundo da reserva");
    assert.equal((despachoAssalto?.data as Record<string, unknown>).aceite, "automatico_por_alocacao");
    const auditoriaAceite = db.select().from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "policia.despacho_aceito")).all();
    assert.equal(auditoriaAceite.length, 1,
      "despacho confirmado registra evento de aceite na mesma transação da reserva");
    assert.equal((auditoriaAceite[0].detail as Record<string, unknown>).dispatchId, despachoAssalto?.id);
    db.update(schema.publicOrganJurisdictions).set({ status: "revogado", updatedAt: now })
      .where(eq(schema.publicOrganJurisdictions.id, "jur-a")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", despachoAssalto!.id, "policia-a", mundoDomingo23,
    )), false, "reserva deixa de ser válida quando a jurisdição é revogada");
    db.update(schema.publicOrganJurisdictions).set({ status: "ativo", updatedAt: now })
      .where(eq(schema.publicOrganJurisdictions.id, "jur-a")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", despachoAssalto!.id, "policia-a", mundoDomingo23,
    )), true, "reserva permanece válida com jurisdição e escala ativas");
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", despachoAssalto!.id, "policia-a", DIA + 6 * HORA,
    )), false, "reserva deixa de ser válida quando o turno termina");
    const equipeDespachada = db.select().from(schema.publicPoliceDispatchMembers)
      .where(eq(schema.publicPoliceDispatchMembers.dispatchId, despachoAssalto!.id)).all();
    assert.deepEqual(equipeDespachada.map((m) => m.orgMemberId), ["orgm-plantao"]);
    assert.deepEqual(equipeDespachada.map((m) => m.status), ["em_cena"]);
    const personagensOcupados = db.transaction((tx) =>
      personagensOcupadosEmDespachosNaTx(tx, "camp-pol2"));
    assert.equal(personagensOcupados.has("npc-plantao"), true,
      "NPC em despacho POL-2B ativo deve ficar reservado globalmente, não só pelo orgMemberId do órgão atual");
    db.transaction((tx) => materializarDespachosPoliciaisNaTx(tx, "camp-pol2", mundoDomingo23));
    assert.equal(db.select().from(schema.publicPoliceDispatchMembers)
      .where(eq(schema.publicPoliceDispatchMembers.dispatchId, despachoAssalto!.id)).all().length, 1,
    "retry não duplica integrantes do despacho concluído em cena");

    // Uma ocorrência pode exigir missões distintas; cada uma possui fila e
    // reserva própria, sem reutilizar um agente já reservado noutra missão.
    db.update(schema.characters).set({ currentPlaceId: "place-pol2-a", updatedAt: now })
      .where(eq(schema.characters.id, "npc-plantao-2")).run();
    db.insert(schema.publicOrganDispatchRules).values({
      id: "rule-pol2-patrulha", campaignId: "camp-pol2", organId: "policia-a",
      occurrenceType: "assalto", mission: "patrulha_local",
      requiredCargos: ["vice"], requiredVehicleKinds: [], requiredEquipmentKinds: [],
      allowedTransportModes: ["caminhada"], priorityBase: 60, status: "ativo",
      createdAt: now, updatedAt: now,
    }).run();
    const resultadoPatrulha = db.transaction((tx) => materializarDespachosPoliciaisNaTx(
      tx, "camp-pol2", mundoDomingo23,
    ));
    assert.deepEqual(resultadoPatrulha, { avaliados: 2, despachados: 1, pendentes: 1 });
    const despachoPatrulha = db.select().from(schema.publicPoliceDispatches).all()
      .find((d) => d.sourceId === "incident-pol2-a" && d.mission === "patrulha_local");
    assert.equal(despachoPatrulha?.status, "em_cena",
      "missão personalizada usa a regra correspondente em vez de ser ignorada");
    const equipePatrulha = db.select().from(schema.publicPoliceDispatchMembers)
      .where(eq(schema.publicPoliceDispatchMembers.dispatchId, despachoPatrulha!.id)).all();
    assert.deepEqual(equipePatrulha.map((m) => m.orgMemberId), ["orgm-plantao-2"]);
    db.transaction((tx) => materializarDespachosPoliciaisNaTx(tx, "camp-pol2", mundoDomingo23));
    assert.equal(db.select().from(schema.publicPoliceDispatches).all()
      .filter((d) => d.sourceId === "incident-pol2-a" && d.mission === "patrulha_local").length, 1,
    "retry não duplica a tarefa de missão personalizada");

    // Encerrar a ocorrência deve liberar todas as missões e seus integrantes
    // de forma idempotente, sem ação manual em cada despacho.
    db.update(schema.incidents).set({ status: "resolvido", fimMundoMs: mundoDomingo23 + 2, updatedAt: now })
      .where(eq(schema.incidents.id, "incident-pol2-a")).run();
    db.update(schema.incidents).set({ status: "arquivado", fimMundoMs: mundoDomingo23 + 2, updatedAt: now })
      .where(eq(schema.incidents.id, "incident-pol2-b")).run();
    db.transaction((tx) => materializarDespachosPoliciaisNaTx(tx, "camp-pol2", mundoDomingo23 + 2));
    const encerrados = db.select().from(schema.publicPoliceDispatches).all()
      .filter((d) => d.sourceId === "incident-pol2-a");
    assert.deepEqual(encerrados.map((d) => d.status).sort(), ["concluido", "concluido"]);
    const membrosLiberados = db.select().from(schema.publicPoliceDispatchMembers).all()
      .filter((m) => encerrados.some((d) => d.id === m.dispatchId));
    assert(membrosLiberados.length > 0 && membrosLiberados.every((m) => m.status === "liberado"),
      "conclusão da ocorrência libera as reservas de todas as missões");
    const incidenteArquivado = db.select().from(schema.publicPoliceDispatches)
      .where(eq(schema.publicPoliceDispatches.sourceId, "incident-pol2-b")).get();
    assert.equal(incidenteArquivado?.status, "cancelado",
      "arquivamento da ocorrência cancela o despacho pendente");

    // Uma nova ocorrência demonstra que a equipe em cena também deixa de
    // permanecer reservada depois que a escala recorrente termina.
    db.insert(schema.incidents).values({
      id: "incident-pol2-c", campaignId: "camp-pol2", placeId: "place-pol2-a",
      characterId: null, tipo: "assalto", status: "reportado", gravidade: "grave",
      descricao: null, procedureId: null, custos: {}, despachadoParaId: null,
      abertoMundoMs: mundoDomingo23 + 3, fimMundoMs: null, requestId: null,
      payloadHash: null, data: {}, createdAt: now, updatedAt: now,
    }).run();
    const novoDespacho = db.transaction((tx) => materializarDespachosPoliciaisNaTx(
      tx, "camp-pol2", mundoDomingo23 + 3,
    ));
    assert.equal(novoDespacho.despachados, 2, "as duas missões usam a equipe em turno");
    const despachoEmCena = db.select().from(schema.publicPoliceDispatches).all()
      .filter((d) => d.sourceId === "incident-pol2-c");
    assert.deepEqual(despachoEmCena.map((d) => d.status).sort(), ["em_cena", "em_cena"]);
    db.transaction((tx) => materializarDespachosPoliciaisNaTx(tx, "camp-pol2", DIA + 6 * HORA));
    const despachoForaDoTurno = db.select().from(schema.publicPoliceDispatches).all()
      .filter((d) => d.sourceId === "incident-pol2-c");
    assert.deepEqual(despachoForaDoTurno.map((d) => d.status).sort(), ["cancelado", "cancelado"],
      "despachos em cena também são cancelados quando todos os turnos terminam");
    const membrosForaDoTurno = db.select().from(schema.publicPoliceDispatchMembers).all()
      .filter((m) => despachoForaDoTurno.some((d) => d.id === m.dispatchId));
    assert(membrosForaDoTurno.length > 0 && membrosForaDoTurno.every((m) => m.status === "cancelado"),
      "a expiração do turno libera a equipe em cena");

    const agora = new Date();

    db.insert(schema.companies).values({
      id: "company-pol2", campaignId: "camp-pol2", name: "Frota da Polícia",
      status: "ativo", createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.vehicles).values({
      id: "vehicle-pol2", characterId: "npc-plantao", ownerType: "personagem",
      ownerId: "npc-plantao", campaignId: "camp-pol2", name: "Viatura pessoal de teste",
      kind: "carro", data: {}, createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.publicPoliceDispatches).values([
      { id: "dispatch-a", campaignId: "camp-pol2", organId: "policia-a", sourceType: "incidente", sourceId: "src-a", occurrenceType: "assalto", mission: "resposta_inicial", placeId: "place-pol2-a", priority: 70, status: "despachado", motivoPendente: null, abertoMundoMs: mundoDomingo23, despachadoMundoMs: mundoDomingo23, chegadaMundoMs: null, data: { membrosObrigatorios: ["orgm-plantao", "orgm-plantao-2"], veiculosObrigatorios: ["carro"], equipamentosObrigatorios: ["radio", "kit_medico"] }, createdAt: agora, updatedAt: agora },
      { id: "dispatch-b", campaignId: "camp-pol2", organId: "policia-a", sourceType: "incidente", sourceId: "src-b", occurrenceType: "assalto", mission: "resposta_inicial", placeId: "place-pol2-a", priority: 70, status: "despachado", motivoPendente: null, abertoMundoMs: mundoDomingo23, despachadoMundoMs: mundoDomingo23, chegadaMundoMs: null, data: {}, createdAt: agora, updatedAt: agora },
    ]).run();
    db.insert(schema.publicPoliceDispatchMembers).values([
      {
        id: "dispatch-member-a", campaignId: "camp-pol2", dispatchId: "dispatch-a", organId: "policia-a",
        orgMemberId: "orgm-plantao", characterId: "npc-plantao", origemPlaceId: "place-pol2-a",
        placeIds: ["place-pol2-a"], routeIds: [], status: "reservado", data: {}, createdAt: agora, updatedAt: agora,
      },
      {
        id: "dispatch-member-a2", campaignId: "camp-pol2", dispatchId: "dispatch-a", organId: "policia-a",
        orgMemberId: "orgm-plantao-2", characterId: "npc-plantao-2", origemPlaceId: "place-pol2-a",
        placeIds: ["place-pol2-a"], routeIds: [], status: "reservado", data: {}, createdAt: agora, updatedAt: agora,
      },
    ]).run();
    assert.throws(() => db.insert(schema.publicPoliceDispatchMembers).values({
      id: "dispatch-member-b", campaignId: "camp-pol2", dispatchId: "dispatch-b", organId: "policia-a",
      orgMemberId: "orgm-plantao", characterId: "npc-plantao", origemPlaceId: "place-pol2-a",
      placeIds: ["place-pol2-a"], routeIds: [], status: "reservado", data: {}, createdAt: agora, updatedAt: agora,
    }).run(), /UNIQUE constraint failed/,
    "duas ocorrências não podem reservar o mesmo agente");

    db.insert(schema.equipmentEntries).values({
      id: "equipment-pol2", characterId: "npc-plantao", name: "Rádio operacional",
      kind: "radio", data: {}, createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.inventoryEntries).values({
      id: "inventory-pol2", characterId: "npc-plantao", name: "Kit médico",
      quantity: 2, category: "kit_medico", data: {}, createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.publicOrganResources).values([
      {
        id: "resource-pol2", campaignId: "camp-pol2", organId: "policia-a",
        resourceType: "veiculo", resourceId: "vehicle-pol2", assignedOrgMemberId: "orgm-plantao",
        status: "disponivel", createdAt: agora, updatedAt: agora,
      },
      {
        id: "resource-radio-pol2", campaignId: "camp-pol2", organId: "policia-a",
        resourceType: "equipamento", resourceId: "equipment-pol2", assignedOrgMemberId: "orgm-plantao",
        status: "disponivel", createdAt: agora, updatedAt: agora,
      },
      {
        id: "resource-kit-pol2", campaignId: "camp-pol2", organId: "policia-a",
        resourceType: "inventario", resourceId: "inventory-pol2", assignedOrgMemberId: "orgm-plantao",
        status: "disponivel", createdAt: agora, updatedAt: agora,
      },
    ]).run();
    db.insert(schema.publicPoliceDispatchResources).values([
      {
        id: "dispatch-resource-a", campaignId: "camp-pol2", dispatchId: "dispatch-a",
        organResourceId: "resource-pol2", resourceType: "veiculo", resourceId: "vehicle-pol2",
        status: "reservado", createdAt: agora, updatedAt: agora,
      },
      {
        id: "dispatch-resource-radio", campaignId: "camp-pol2", dispatchId: "dispatch-a",
        organResourceId: "resource-radio-pol2", resourceType: "equipamento", resourceId: "equipment-pol2",
        status: "reservado", createdAt: agora, updatedAt: agora,
      },
      {
        id: "dispatch-resource-kit", campaignId: "camp-pol2", dispatchId: "dispatch-a",
        organResourceId: "resource-kit-pol2", resourceType: "inventario", resourceId: "inventory-pol2",
        status: "reservado", createdAt: agora, updatedAt: agora,
      },
    ]).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), true, "viatura, equipamento e inventário obrigatórios permanecem vinculados ao agente da equipe");

    db.update(schema.publicPoliceDispatchMembers).set({ status: "liberado", updatedAt: agora })
      .where(eq(schema.publicPoliceDispatchMembers.id, "dispatch-member-a2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "perder um integrante da equipe invalida o snapshot mesmo quando outro integrante continua reservado");
    db.update(schema.publicPoliceDispatchMembers).set({ status: "reservado", updatedAt: agora })
      .where(eq(schema.publicPoliceDispatchMembers.id, "dispatch-member-a2")).run();

    db.update(schema.publicPoliceDispatches).set({ status: "concluido", updatedAt: agora })
      .where(eq(schema.publicPoliceDispatches.id, "dispatch-a")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "despacho concluído não mantém reserva operacional válida");
    db.update(schema.publicPoliceDispatches).set({ status: "despachado", updatedAt: agora })
      .where(eq(schema.publicPoliceDispatches.id, "dispatch-a")).run();

    // A linha dispatch-member não pode apontar para outro personagem
    // enquanto o org_member e os recursos continuam ligados ao titular real.
    db.update(schema.vehicles).set({
      characterId: null, ownerType: "empresa", ownerId: "company-pol2", updatedAt: agora,
    }).where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    db.update(schema.equipmentEntries).set({ characterId: "npc-membro", updatedAt: agora })
      .where(eq(schema.equipmentEntries.id, "equipment-pol2")).run();
    db.update(schema.inventoryEntries).set({ characterId: "npc-membro", updatedAt: agora })
      .where(eq(schema.inventoryEntries.id, "inventory-pol2")).run();
    db.update(schema.publicPoliceDispatchMembers).set({ characterId: "npc-membro", updatedAt: agora })
      .where(eq(schema.publicPoliceDispatchMembers.id, "dispatch-member-a")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "characterId adulterado no despacho não pode divergir do personagem do org_member");
    db.update(schema.publicPoliceDispatchMembers).set({ characterId: "npc-plantao", updatedAt: agora })
      .where(eq(schema.publicPoliceDispatchMembers.id, "dispatch-member-a")).run();
    db.update(schema.vehicles).set({
      characterId: "npc-plantao", ownerType: "personagem", ownerId: "npc-plantao", updatedAt: agora,
    }).where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    db.update(schema.equipmentEntries).set({ characterId: "npc-plantao", updatedAt: agora })
      .where(eq(schema.equipmentEntries.id, "equipment-pol2")).run();
    db.update(schema.inventoryEntries).set({ characterId: "npc-plantao", updatedAt: agora })
      .where(eq(schema.inventoryEntries.id, "inventory-pol2")).run();

    db.update(schema.orgMembers).set({ status: "afastado", updatedAt: agora })
      .where(eq(schema.orgMembers.id, "orgm-plantao")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "afastar o agente invalida a reserva da equipe em trânsito");
    db.update(schema.orgMembers).set({ status: "ativo", updatedAt: agora })
      .where(eq(schema.orgMembers.id, "orgm-plantao")).run();

    db.update(schema.orgMembers).set({ membershipId: "membership-policial", updatedAt: agora })
      .where(eq(schema.orgMembers.id, "orgm-plantao")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "membership divergente do personagem não mantém agente policial elegível em trânsito");
    db.update(schema.orgMembers).set({ membershipId: null, updatedAt: agora })
      .where(eq(schema.orgMembers.id, "orgm-plantao")).run();

    db.update(schema.publicOrgans).set({ status: "extinto", updatedAt: agora })
      .where(eq(schema.publicOrgans.id, "policia-a")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "órgão extinto não mantém equipe policial válida em trânsito");
    db.update(schema.publicOrgans).set({ status: "ativo", updatedAt: agora })
      .where(eq(schema.publicOrgans.id, "policia-a")).run();

    db.update(schema.characters).set({ status: "arquivado", updatedAt: agora })
      .where(eq(schema.characters.id, "npc-plantao")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "NPC arquivado deixa de ser integrante válido da equipe");
    db.update(schema.characters).set({ status: "aprovada", updatedAt: agora })
      .where(eq(schema.characters.id, "npc-plantao")).run();

    db.update(schema.characters).set({ isNpc: false, updatedAt: agora })
      .where(eq(schema.characters.id, "npc-plantao")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "ficha convertida em jogador não permanece como policial NPC");
    db.update(schema.characters).set({ isNpc: true, updatedAt: agora })
      .where(eq(schema.characters.id, "npc-plantao")).run();

    db.update(schema.characters).set({
      data: { __morte: [{ em: agora.toISOString(), causa: "morte durante serviço", revertidaEm: null }] },
      updatedAt: agora,
    }).where(eq(schema.characters.id, "npc-plantao")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "NPC morto deixa de ser integrante válido da equipe em trânsito");
    db.update(schema.characters).set({ data: {}, updatedAt: agora })
      .where(eq(schema.characters.id, "npc-plantao")).run();

    db.update(schema.publicOrganResources).set({ assignedOrgMemberId: "orgm-membro", updatedAt: agora })
      .where(eq(schema.publicOrganResources.id, "resource-radio-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "reassociar equipamento obrigatório a integrante fora da equipe invalida o despacho");
    db.update(schema.publicOrganResources).set({ assignedOrgMemberId: "orgm-plantao", updatedAt: agora })
      .where(eq(schema.publicOrganResources.id, "resource-radio-pol2")).run();

    db.update(schema.equipmentEntries).set({ characterId: "npc-membro", updatedAt: agora })
      .where(eq(schema.equipmentEntries.id, "equipment-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "equipamento transferido para outro personagem não satisfaz reserva antiga");
    db.update(schema.equipmentEntries).set({ characterId: "npc-plantao", updatedAt: agora })
      .where(eq(schema.equipmentEntries.id, "equipment-pol2")).run();

    db.update(schema.inventoryEntries).set({ quantity: 0, updatedAt: agora })
      .where(eq(schema.inventoryEntries.id, "inventory-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "inventário sem quantidade positiva invalida recurso obrigatório");
    db.update(schema.inventoryEntries).set({ quantity: 2, updatedAt: agora })
      .where(eq(schema.inventoryEntries.id, "inventory-pol2")).run();
    db.update(schema.inventoryEntries).set({ characterId: "npc-membro", updatedAt: agora })
      .where(eq(schema.inventoryEntries.id, "inventory-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "item transferido para outro personagem não satisfaz reserva antiga");
    db.update(schema.inventoryEntries).set({ characterId: "npc-plantao", updatedAt: agora })
      .where(eq(schema.inventoryEntries.id, "inventory-pol2")).run();

    // Frota empresarial: characterId é NULL e ownerId aponta para companies.
    db.update(schema.vehicles).set({
      characterId: null, ownerType: "empresa", ownerId: "company-pol2",
      data: { velocidade_media_kmh: 60, fuel_level: 50 }, updatedAt: agora,
    }).where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    assert.equal(db.transaction((tx) => veiculoPolicialElegivelNaTx(
      tx, "camp-pol2", "vehicle-pol2", "npc-plantao", "carro",
    )), true, "viatura de empresa ativa da mesma campanha pode ser atribuída a agente policial");
    const frotaSemAutorizacao = db.transaction((tx) => selecionarTransporteNpcNaTx(
      tx, "camp-pol2", "npc-plantao", "place-pol2-a", "place-pol2-b",
      ["place-pol2-a", "place-pol2-b"], ["route-pol2"], mundoDomingo23,
      ["veiculo_compartilhado"],
    ));
    assert.equal(frotaSemAutorizacao, null,
      "frota empresarial não entra no NAV sem autorização explícita do despachador");
    const transporteFrota = db.transaction((tx) => selecionarTransporteNpcNaTx(
      tx, "camp-pol2", "npc-plantao", "place-pol2-a", "place-pol2-b",
      ["place-pol2-a", "place-pol2-b"], ["route-pol2"], mundoDomingo23,
      ["veiculo_compartilhado"], ["vehicle-pol2"],
    ));
    assert.equal(transporteFrota?.vehicleId, "vehicle-pol2",
      "NAV deve receber a mesma viatura empresarial validada e reservada pelo despachador");
    assert.equal(transporteFrota?.modo, "veiculo_compartilhado",
      "a frota empresarial usa a modalidade compartilhada configurada na regra");
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), true, "reserva de viatura empresarial continua válida em trânsito");
    db.update(schema.companies).set({ status: "extinto", updatedAt: agora })
      .where(eq(schema.companies.id, "company-pol2")).run();
    assert.equal(db.transaction((tx) => veiculoPolicialElegivelNaTx(
      tx, "camp-pol2", "vehicle-pol2", "npc-plantao", "carro",
    )), false, "empresa extinta não mantém viatura operacional");
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "extinção da empresa durante o despacho invalida a reserva em trânsito");
    db.update(schema.companies).set({ status: "ativo", updatedAt: agora })
      .where(eq(schema.companies.id, "company-pol2")).run();
    assert.equal(db.transaction((tx) => veiculoPolicialElegivelNaTx(
      tx, "outra-campanha", "vehicle-pol2", "npc-plantao", "carro",
    )), false, "viatura empresarial não pode atravessar campanhas");
    db.update(schema.vehicles).set({
      characterId: "npc-plantao", ownerType: "personagem", ownerId: "npc-plantao", updatedAt: agora,
    }).where(eq(schema.vehicles.id, "vehicle-pol2")).run();

    db.update(schema.publicOrganResources).set({ assignedOrgMemberId: "orgm-membro", updatedAt: agora })
      .where(eq(schema.publicOrganResources.id, "resource-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "reassociar o recurso a outro membro invalida o despacho em trânsito");

    db.update(schema.publicOrganResources).set({ assignedOrgMemberId: "orgm-plantao", updatedAt: agora })
      .where(eq(schema.publicOrganResources.id, "resource-pol2")).run();
    db.update(schema.vehicles).set({ characterId: "npc-membro", ownerId: "npc-membro", updatedAt: agora })
      .where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "transferir a titularidade do veículo invalida a reserva do agente anterior");

    db.update(schema.vehicles).set({ characterId: "npc-plantao", ownerId: "npc-plantao", updatedAt: agora })
      .where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    db.update(schema.vehicles).set({ ownerId: "npc-membro", updatedAt: agora })
      .where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "ownerId divergente do personagem titular invalida a viatura");
    db.update(schema.vehicles).set({ ownerId: "npc-plantao", kind: null, updatedAt: agora })
      .where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "viatura sem tipo não satisfaz requisito obrigatório nem causa erro de execução");
    db.update(schema.vehicles).set({ kind: "carro", updatedAt: agora })
      .where(eq(schema.vehicles.id, "vehicle-pol2")).run();
    db.update(schema.publicOrganResources).set({ status: "indisponivel", updatedAt: agora })
      .where(eq(schema.publicOrganResources.id, "resource-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "indisponibilizar a viatura invalida a reserva ativa");
    db.update(schema.publicOrganResources).set({ status: "disponivel", updatedAt: agora })
      .where(eq(schema.publicOrganResources.id, "resource-pol2")).run();
    assert.throws(() => db.insert(schema.publicPoliceDispatchResources).values({
      id: "dispatch-resource-b", campaignId: "camp-pol2", dispatchId: "dispatch-b",
      organResourceId: "resource-pol2", resourceType: "veiculo", resourceId: "vehicle-pol2",
      status: "reservado", createdAt: agora, updatedAt: agora,
    }).run(), /UNIQUE constraint failed/,
    "duas ocorrências não podem reservar a mesma viatura/ativo");

    db.delete(schema.publicOrganResources).where(eq(schema.publicOrganResources.id, "resource-pol2")).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-a", "policia-a", mundoDomingo23,
    )), false, "remover o vínculo do órgão e apagar a reserva por CASCADE não pode validar recurso obrigatório ausente");

    // ON DELETE SET NULL em public_police_dispatches.organ_id não pode
    // deixar um despacho ativo órfão bloqueando a chave de origem/missão.
    db.update(schema.publicPoliceDispatches).set({
      status: "despachado",
      organId: null,
      updatedAt: agora,
    }).where(eq(schema.publicPoliceDispatches.id, despachoAssalto!.id)).run();
    db.transaction((tx) => reconciliarDespachosEncerradosNaTx(
      tx, "camp-pol2", mundoDomingo23,
    ));
    const despachoOrfao = db.select().from(schema.publicPoliceDispatches)
      .where(eq(schema.publicPoliceDispatches.id, despachoAssalto!.id)).get();
    assert.equal(despachoOrfao?.status, "cancelado",
      "perder o órgão policial cancela um despacho anteriormente ativo");
    assert.equal((despachoOrfao?.data as Record<string, unknown>).motivoEncerramento,
      "orgao_policia_inexistente",
      "despacho órfão recebe motivo explícito no fechamento auditável");

    // Recria uma reserva POL-2B independente para o mesmo NPC em outro órgão.
    // A reconciliação acima deve liberar a equipe do despacho órfão; a exclusividade
    // global só pode ser provada por uma segunda matrícula válida, não por uma
    // reserva que acabou de ser cancelada.
    db.insert(schema.publicOrgans).values({
      id: "policia-b", campaignId: "camp-pol2", territoryId: "territorio-a",
      tipo: "policia", nome: "Delegacia B", data: {}, status: "ativo",
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.orgMembers).values({
      id: "orgm-plantao-outro-orgao", campaignId: "camp-pol2", organId: "policia-b",
      characterId: "npc-plantao", membershipId: null, cargo: "patrulheiro",
      inicio: now, status: "ativo", createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.publicOrganShifts).values({
      id: "shift-pol2-outro-orgao", campaignId: "camp-pol2", organId: "policia-b",
      nome: "Noturno B", diasSemana: [0], inicioMinuto: 22 * 60, fimMinuto: 6 * 60,
      status: "ativo",
      requestId: "22222222-2222-4222-8222-222222222215",
      requestPayloadHash: "2222222222222222222222222222222222222222222222222222222222222222",
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.publicOrganShiftMembers).values({
      id: "shift-pol2-outro-orgao-member", campaignId: "camp-pol2",
      shiftId: "shift-pol2-outro-orgao", orgMemberId: "orgm-plantao-outro-orgao",
      status: "ativo", createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.publicOrganJurisdictions).values({
      id: "jur-pol2-outro-orgao", campaignId: "camp-pol2", organId: "policia-b",
      territoryId: "territorio-a", status: "ativo", createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.incidents).values({
      id: "incident-pol2-cross-organ", campaignId: "camp-pol2",
      placeId: "place-pol2-a", characterId: null, tipo: "assalto", status: "reportado",
      gravidade: "grave", descricao: "Despacho ativo em órgão distinto",
      procedureId: null, custos: {}, despachadoParaId: null,
      abertoMundoMs: mundoDomingo23, fimMundoMs: null, requestId: null,
      payloadHash: null, data: {}, createdAt: agora, updatedAt: agora,
    }).run();
    db.update(schema.publicPoliceDispatches).set({
      organId: "policia-b", sourceId: "incident-pol2-cross-organ",
      status: "em_cena", despachadoMundoMs: mundoDomingo23, chegadaMundoMs: mundoDomingo23,
      data: {
        membrosObrigatorios: ["orgm-plantao-outro-orgao"],
        veiculosObrigatorios: [], equipamentosObrigatorios: [],
      },
      updatedAt: agora,
    }).where(eq(schema.publicPoliceDispatches.id, "dispatch-b")).run();
    db.insert(schema.publicPoliceDispatchMembers).values({
      id: "dispatch-member-b", campaignId: "camp-pol2", dispatchId: "dispatch-b",
      organId: "policia-b", orgMemberId: "orgm-plantao-outro-orgao",
      characterId: "npc-plantao", origemPlaceId: "place-pol2-a",
      placeIds: ["place-pol2-a"], routeIds: [], status: "em_cena",
      data: { transportesPermitidos: ["caminhada"], vehicleIds: [] },
      createdAt: agora, updatedAt: agora,
    }).run();
    assert.equal(db.transaction((tx) => recursosDespachoPolicialValidosNaTx(
      tx, "camp-pol2", "dispatch-b", "policia-b", mundoDomingo23,
    )), true, "reserva independente do mesmo NPC em outro órgão é válida antes da checagem global");

    // C-S1 e C-V2 ainda executam antes do POL-2B no hook do relógio.
    // Os NPCs já designados por esses domínios devem ficar indisponíveis
    // mesmo sem uma viagem NAV aberta.
    db.insert(schema.incidents).values({
      id: "incident-legacy-police-busy",
      campaignId: "camp-pol2",
      placeId: "place-pol2-a",
      characterId: null,
      tipo: "vandalismo",
      status: "em_atuacao",
      gravidade: "leve",
      descricao: "Incidente já assumido pelo despacho legado",
      procedureId: null,
      custos: {},
      despachadoParaId: "npc-membro",
      abertoMundoMs: mundoDomingo23,
      fimMundoMs: null,
      requestId: null,
      payloadHash: null,
      data: {},
      createdAt: agora,
      updatedAt: agora,
    }).run();
    db.insert(schema.emergencyCalls).values({
      id: "call-legacy-police-busy",
      campaignId: "camp-pol2",
      placeId: "place-pol2-a",
      characterId: null,
      tipo: "seguranca",
      status: "despachado",
      despachadoParaId: "npc-plantao-2",
      despachadoParaTipo: "npc",
      custoCents: null,
      cobrarCidadao: false,
      descricao: "Chamada já assumida por C-V2",
      abertoMundoMs: mundoDomingo23,
      fimMundoMs: null,
      requestId: null,
      payloadHash: null,
      data: {},
      createdAt: agora,
      updatedAt: agora,
    }).run();
    const personagensOcupadosAposLegados = db.transaction((tx) =>
      personagensOcupadosEmDespachosNaTx(tx, "camp-pol2"));
    assert.equal(personagensOcupadosAposLegados.has("npc-membro"), true,
      "NPC em_atuacao de C-S1 não pode ser escolhido novamente por POL-2B");
    assert.equal(personagensOcupadosAposLegados.has("npc-plantao-2"), true,
      "NPC despachado por C-V2 não pode ser escolhido novamente por POL-2B");
    assert.equal(personagensOcupadosAposLegados.has("npc-plantao"), true,
      "NPC já reservado em outro despacho POL-2B também fica bloqueado globalmente");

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
