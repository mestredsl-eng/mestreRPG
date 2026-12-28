import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  characters, companies, emergencyCalls, employments, fireDispatchCrew, fireDispatches,
  fireStationCrew, fireStationStocks, fireStationVehicles, fireStations, vehicles,
  worldPlaces,
} from "../db/schema.js";
import type { Tx } from "./folha.js";
import { locacaoVigenteNaTx, locatarioAtualNaTx } from "./vehicles.js";
import { buscarCaminhoNaTx } from "./caminhos.js";
import { DIA_MUNDO_MS } from "./fase-temporal-mundo.js";

type CallRow = typeof emergencyCalls.$inferSelect;
type CrewRow = typeof fireStationCrew.$inferSelect;

function turnoAtivoNoMundo(escalaRaw: unknown, mundoMs: number): boolean {
  if (!escalaRaw || typeof escalaRaw !== "object") return false;
  const escala = escalaRaw as {
    diasSemana?: unknown;
    inicioMinuto?: unknown;
    fimMinuto?: unknown;
  };
  if (!Array.isArray(escala.diasSemana) ||
      typeof escala.inicioMinuto !== "number" ||
      typeof escala.fimMinuto !== "number") return false;

  // Contrato do calendário operacional: dia zero do relógio da campanha
  // é segunda-feira; a sequência semanal repete a cada sete dias.
  const diaDecorrido = Math.floor(Math.max(0, mundoMs) / DIA_MUNDO_MS);
  const diaIso = (diaDecorrido % 7) + 1;
  const minuto = Math.floor((Math.max(0, mundoMs) % DIA_MUNDO_MS) / 60_000);
  return escala.diasSemana.includes(diaIso) &&
    escala.inicioMinuto <= minuto &&
    minuto < escala.fimMinuto;
}

function empresaDeBombeirosNaTx(tx: Tx, campaignId: string, companyId: string) {
  const empresa = tx.select().from(companies).where(and(
    eq(companies.id, companyId),
    eq(companies.campaignId, campaignId),
    eq(companies.status, "ativo"),
  )).get();
  if (!empresa) return null;
  const data = (empresa.data ?? {}) as Record<string, unknown>;
  const categoria = empresa.category?.trim().toLocaleLowerCase("pt-BR");
  return categoria === "bombeiros" || data.app_bombeiros === true ? empresa : null;
}

function membroSemReservaNaTx(
  tx: Tx, campaignId: string, crew: CrewRow,
): boolean {
  const reserva = tx.select({ id: fireDispatchCrew.id }).from(fireDispatchCrew).where(and(
    eq(fireDispatchCrew.campaignId, campaignId),
    eq(fireDispatchCrew.crewMemberId, crew.id),
    eq(fireDispatchCrew.status, "reservado"),
  )).get();
  if (reserva) return false;
  const reservaPessoa = tx.select({ id: fireDispatchCrew.id }).from(fireDispatchCrew).where(and(
    eq(fireDispatchCrew.campaignId, campaignId),
    eq(fireDispatchCrew.characterId, crew.characterId),
    eq(fireDispatchCrew.status, "reservado"),
  )).get();
  return !reservaPessoa;
}

function guarnicaoDisponivelNaTx(
  tx: Tx, campaignId: string, stationId: string, companyId: string, mundoMs: number,
) {
  const rows = tx.select({
    vinculo: fireStationCrew,
    pessoa: characters,
  }).from(fireStationCrew).innerJoin(characters, eq(characters.id, fireStationCrew.characterId))
    .where(and(
      eq(fireStationCrew.campaignId, campaignId),
      eq(fireStationCrew.stationId, stationId),
      eq(fireStationCrew.status, "ativo"),
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
    )).orderBy(asc(fireStationCrew.createdAt), asc(fireStationCrew.id)).all();

  const disponiveis: CrewRow[] = [];
  for (const row of rows) {
    const vinculo = row.vinculo;
    if (!turnoAtivoNoMundo(vinculo.escala, mundoMs)) continue;
    if (vinculo.employmentId) {
      const emprego = tx.select().from(employments).where(and(
        eq(employments.id, vinculo.employmentId),
        eq(employments.campaignId, campaignId),
        eq(employments.characterId, vinculo.characterId),
        eq(employments.companyId, companyId),
        eq(employments.status, "ativo"),
      )).get();
      if (!emprego) continue;
    }
    if (!membroSemReservaNaTx(tx, campaignId, vinculo)) continue;
    disponiveis.push(vinculo);
  }

  const chefe = disponiveis.find((m) =>
    (m.funcao === "chefe_guarnicao" || m.funcao === "bombeiro") &&
    Array.isArray(m.qualificacoes) &&
    m.qualificacoes.includes("combate_estrutural"));
  const motorista = disponiveis.find((m) => m.funcao === "motorista" && m.characterId !== chefe?.characterId);
  if (!chefe || !motorista) return null;

  // A guarnição reserva todos os membros disponíveis no turno, não apenas
  // o chefe e o motorista mínimos para liberar a saída.
  return {
    lider: chefe,
    membros: disponiveis,
  };
}

function viaturasDisponiveisNaTx(tx: Tx, campaignId: string, stationId: string, companyId: string) {
  const rows = tx.select({
    vinculo: fireStationVehicles,
    vehicle: vehicles,
  }).from(fireStationVehicles).innerJoin(vehicles, eq(vehicles.id, fireStationVehicles.vehicleId))
    .where(and(
      eq(fireStationVehicles.campaignId, campaignId),
      eq(fireStationVehicles.stationId, stationId),
      eq(fireStationVehicles.funcao, "combate"),
      eq(fireStationVehicles.status, "operacional"),
      eq(vehicles.campaignId, campaignId),
      eq(vehicles.ownerType, "empresa"),
      eq(vehicles.ownerId, companyId),
    )).orderBy(asc(fireStationVehicles.createdAt), asc(fireStationVehicles.id)).all();

  return rows.filter(({ vinculo, vehicle }) => {
    if (locacaoVigenteNaTx(tx, campaignId, vehicle.id) || locatarioAtualNaTx(vehicle)) return false;
    const despachoAtivo = tx.select({ id: fireDispatches.id }).from(fireDispatches).where(and(
      eq(fireDispatches.campaignId, campaignId),
      eq(fireDispatches.stationVehicleId, vinculo.id),
      inArray(fireDispatches.status, ["despachado", "em_campo"]),
    )).get();
    return !despachoAtivo;
  });
}

function aguaDaViaturaNaTx(tx: Tx, campaignId: string, stationId: string, vehicleId: string) {
  return tx.select().from(fireStationStocks).where(and(
    eq(fireStationStocks.campaignId, campaignId),
    eq(fireStationStocks.stationId, stationId),
    eq(fireStationStocks.vehicleId, vehicleId),
    eq(fireStationStocks.codigo, "agua"),
    eq(fireStationStocks.unidade, "litro"),
  )).orderBy(asc(fireStationStocks.id)).all().find((r) => r.quantidade > 0) ?? null;
}

/**
 * RESGATE-4: despacha um incêndio somente com base dentro da cobertura,
 * guarnição NPC de plantão, chefe qualificado, motorista distinto, viatura
 * empresarial operacional, água embarcada e caminho físico existente.
 * Não calcula ETA nem consome água: isso pertence à simulação de RESGATE-6.
 */
export function despacharIncendioNaTx(tx: Tx, call: CallRow, mundoMs: number): boolean {
  if (call.tipo !== "incendio" || call.status !== "aberto") return false;

  const alvo = tx.select().from(worldPlaces).where(and(
    eq(worldPlaces.id, call.placeId),
    eq(worldPlaces.campaignId, call.campaignId),
  )).get();
  if (!alvo || alvo.arquivado || !alvo.territoryId) return false;

  // Na mesma ocorrência física, preserva FIFO: uma chamada antiga que
  // ainda aguarda recursos não pode ser ultrapassada por uma chamada nova.
  const anteriorNoMesmoLugar = tx.select({ id: emergencyCalls.id }).from(emergencyCalls).where(and(
    eq(emergencyCalls.campaignId, call.campaignId),
    eq(emergencyCalls.placeId, call.placeId),
    eq(emergencyCalls.tipo, "incendio"),
    eq(emergencyCalls.status, "aberto"),
  )).orderBy(asc(emergencyCalls.abertoMundoMs), asc(emergencyCalls.id)).limit(1).get();
  if (anteriorNoMesmoLugar && anteriorNoMesmoLugar.id !== call.id) return false;

  const bases = tx.select().from(fireStations).where(and(
    eq(fireStations.campaignId, call.campaignId),
    eq(fireStations.status, "ativo"),
  )).orderBy(asc(fireStations.id)).all();

  const candidatas: Array<{
    baseId: string;
    viaturaId: string;
    rotaPlaces: string[];
    rotaIds: string[];
    lider: CrewRow;
    membros: CrewRow[];
    stockAguaId: string;
    companyId: string;
  }> = [];

  for (const base of bases) {
    if (!base.companyId) continue;
    const empresa = empresaDeBombeirosNaTx(tx, call.campaignId, base.companyId);
    if (!empresa) continue;

    const cobertura = Array.isArray(base.coberturaTerritorios) ? base.coberturaTerritorios : [];
    const atende = cobertura.length
      ? cobertura.includes(alvo.territoryId)
      : base.territoryId === alvo.territoryId;
    if (!atende) continue;

    const guarnicao = guarnicaoDisponivelNaTx(
      tx, call.campaignId, base.id, empresa.id, mundoMs,
    );
    if (!guarnicao) continue;

    const viaturas = viaturasDisponiveisNaTx(
      tx, call.campaignId, base.id, empresa.id,
    );
    for (const viatura of viaturas) {
      const agua = aguaDaViaturaNaTx(
        tx, call.campaignId, base.id, viatura.vehicle.id,
      );
      if (!agua) continue;

      // O serviço de emergência só utiliza conexões físicas cadastradas e
      // acessíveis. Geometria visual não cria conectividade nem distância.
      const caminho = buscarCaminhoNaTx(
        tx, call.campaignId, base.placeId, alvo.id,
      );
      if (!caminho.ok) continue;

      candidatas.push({
        baseId: base.id,
        viaturaId: viatura.vinculo.id,
        rotaPlaces: caminho.placeIds,
        rotaIds: caminho.routeIds,
        lider: guarnicao.lider,
        membros: guarnicao.membros,
        stockAguaId: agua.id,
        companyId: empresa.id,
      });
    }
  }

  candidatas.sort((a, b) =>
    a.rotaIds.length - b.rotaIds.length ||
    a.baseId.localeCompare(b.baseId) ||
    a.viaturaId.localeCompare(b.viaturaId));
  const escolhida = candidatas[0];
  if (!escolhida) return false;

  const agora = new Date();
  const dispatchId = randomUUID();
  const requestId = "incendio:" + call.id;
  const payloadHash = createHash("sha256").update(JSON.stringify({
    callId: call.id, baseId: escolhida.baseId, viaturaId: escolhida.viaturaId,
    liderId: escolhida.lider.id, stockAguaId: escolhida.stockAguaId,
    rotaIds: escolhida.rotaIds,
  })).digest("hex");

  tx.insert(fireDispatches).values({
    id: dispatchId,
    campaignId: call.campaignId,
    emergencyCallId: call.id,
    stationId: escolhida.baseId,
    stationVehicleId: escolhida.viaturaId,
    leaderCharacterId: escolhida.lider.characterId,
    waterStockId: escolhida.stockAguaId,
    status: "despachado",
    routePlaceIds: escolhida.rotaPlaces,
    routeIds: escolhida.rotaIds,
    inicioMundoMs: mundoMs,
    fimMundoMs: null,
    resultado: null,
    requestId,
    payloadHash,
    data: {
      companyId: escolhida.companyId,
      crewMemberIds: escolhida.membros.map((m) => m.id),
      crewCharacterIds: escolhida.membros.map((m) => m.characterId),
      waterQuantityAtDispatch: tx.select({ quantidade: fireStationStocks.quantidade })
        .from(fireStationStocks).where(eq(fireStationStocks.id, escolhida.stockAguaId)).get()?.quantidade ?? 0,
    },
    createdAt: agora,
    updatedAt: agora,
  }).run();

  tx.insert(fireDispatchCrew).values(escolhida.membros.map((m) => ({
    id: randomUUID(),
    campaignId: call.campaignId,
    dispatchId,
    crewMemberId: m.id,
    characterId: m.characterId,
    funcao: m.funcao,
    qualificacoes: m.qualificacoes,
    status: "reservado",
    reservadoMundoMs: mundoMs,
    liberadoMundoMs: null,
    createdAt: agora,
    updatedAt: agora,
  }))).run();

  const dadosChamada = {
    ...((call.data ?? {}) as Record<string, unknown>),
    despachado_mundo_ms: mundoMs,
    fire_dispatch_id: dispatchId,
    fire_station_id: escolhida.baseId,
    fire_station_vehicle_id: escolhida.viaturaId,
    fire_water_stock_id: escolhida.stockAguaId,
    fire_route_place_ids: escolhida.rotaPlaces,
    fire_route_ids: escolhida.rotaIds,
    operadora_company_id: escolhida.companyId,
    ticks: 0,
  };
  const atualizada = tx.update(emergencyCalls).set({
    status: "despachado",
    despachadoParaId: escolhida.lider.characterId,
    despachadoParaTipo: "npc",
    data: dadosChamada,
    updatedAt: agora,
  }).where(and(
    eq(emergencyCalls.id, call.id),
    eq(emergencyCalls.status, "aberto"),
  )).returning().all();

  if (atualizada.length !== 1) throw new Error("chamada_incendio_concorrente");
  return true;
}

/** Libera pessoa/equipe e viatura ao cancelar ou concluir a ocorrência. */
export function liberarDespachoIncendioNaTx(
  tx: Tx,
  call: CallRow,
  mundoMs: number,
  statusFinal: "concluido" | "cancelado",
  resultado: string | null,
): string | null {
  const dados = (call.data ?? {}) as Record<string, unknown>;
  const dispatchId = typeof dados.fire_dispatch_id === "string" ? dados.fire_dispatch_id : null;
  const despacho = dispatchId
    ? tx.select().from(fireDispatches).where(and(
        eq(fireDispatches.id, dispatchId),
        eq(fireDispatches.campaignId, call.campaignId),
      )).get()
    : tx.select().from(fireDispatches).where(and(
        eq(fireDispatches.campaignId, call.campaignId),
        eq(fireDispatches.emergencyCallId, call.id),
      )).get();

  if (!despacho || !["despachado", "em_campo"].includes(despacho.status)) return null;
  tx.update(fireDispatches).set({
    status: statusFinal,
    resultado,
    fimMundoMs: mundoMs,
    updatedAt: new Date(),
  }).where(and(
    eq(fireDispatches.id, despacho.id),
    inArray(fireDispatches.status, ["despachado", "em_campo"]),
  )).run();

  tx.update(fireDispatchCrew).set({
    status: "liberado",
    liberadoMundoMs: mundoMs,
    updatedAt: new Date(),
  }).where(and(
    eq(fireDispatchCrew.campaignId, call.campaignId),
    eq(fireDispatchCrew.dispatchId, despacho.id),
    eq(fireDispatchCrew.status, "reservado"),
  )).run();

  return despacho.id;
}

/** Move despacho e chamado para em_campo sem aplicar resolução fictícia por ticks. */
export function marcarIncendioEmCampoNaTx(tx: Tx, call: CallRow, mundoMs: number): CallRow | null {
  const dados = (call.data ?? {}) as Record<string, unknown>;
  if (call.tipo !== "incendio" || typeof dados.fire_dispatch_id !== "string" ||
      call.status !== "despachado") return null;

  const atualizados = tx.update(fireDispatches).set({
    status: "em_campo", updatedAt: new Date(),
  }).where(and(
    eq(fireDispatches.id, dados.fire_dispatch_id),
    eq(fireDispatches.campaignId, call.campaignId),
    eq(fireDispatches.status, "despachado"),
  )).returning().all();
  if (!atualizados.length) return null;

  const chamadas = tx.update(emergencyCalls).set({
    status: "em_campo",
    data: { ...dados, chegada_mundo_ms: mundoMs },
    updatedAt: new Date(),
  }).where(and(
    eq(emergencyCalls.id, call.id),
    eq(emergencyCalls.status, "despachado"),
  )).returning().all();
  return chamadas[0] ?? null;
}
