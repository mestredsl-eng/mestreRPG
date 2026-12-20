import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, gte } from "drizzle-orm";
import {
  fireDispatchCrew, fireDispatches, fireHazards, fireIncidents, fireOperations,
  fireStationResourceMovements, fireStationStocks, fireStationVehicles,
} from "../db/schema.js";
import type { Tx } from "./folha.js";

type Acoes = "combater" | "resfriar" | "ventilar" | "buscar" | "isolar" | "conter" | "rescaldo";
type Resultados = "sucesso" | "parcial" | "falha" | "impossivel";

export type OperacaoIncendioInput = {
  campaignId: string;
  actorId: string;
  incidentId: string;
  dispatchId: string;
  placeId: string;
  acao: Acoes;
  resultado: Resultados;
  motivo: string;
  waterLitros: number;
  requestId: string;
  mundoMs: number;
};

function falhar(status: number, mensagem: string): never {
  throw Object.assign(new Error(mensagem), { status });
}

function arredondar(n: number) {
  return Number(n.toFixed(3));
}

function hash(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function reduzirHazardNaTx(
  tx: Tx,
  campaignId: string,
  incidentId: string,
  placeId: string,
  tipo: "fogo" | "fumaca" | "calor" | "gases",
  quantidade: number,
) {
  const row = tx.select().from(fireHazards).where(and(
    eq(fireHazards.campaignId, campaignId),
    eq(fireHazards.fireIncidentId, incidentId),
    eq(fireHazards.placeId, placeId),
    eq(fireHazards.tipo, tipo),
  )).get();
  if (!row) return;
  const nivelNovo = row.nivel - quantidade;
  if (nivelNovo <= 0) {
    tx.delete(fireHazards).where(eq(fireHazards.id, row.id)).run();
  } else {
    tx.update(fireHazards).set({
      nivel: nivelNovo,
      updatedAt: new Date(),
    }).where(eq(fireHazards.id, row.id)).run();
  }
}

export function executarOperacaoIncendioNaTx(tx: Tx, input: OperacaoIncendioInput) {
  const payloadHash = hash({
    campaignId: input.campaignId,
    actorId: input.actorId,
    incidentId: input.incidentId,
    dispatchId: input.dispatchId,
    placeId: input.placeId,
    acao: input.acao,
    resultado: input.resultado,
    motivo: input.motivo,
    waterLitros: input.waterLitros,
  });

  const incidente = tx.select().from(fireIncidents).where(and(
    eq(fireIncidents.id, input.incidentId),
    eq(fireIncidents.campaignId, input.campaignId),
  )).get();
  if (!incidente) falhar(404, "incendio_inexistente");

  const existente = tx.select().from(fireOperations).where(and(
    eq(fireOperations.campaignId, input.campaignId),
    eq(fireOperations.requestId, input.requestId),
  )).get();
  if (existente) {
    if (existente.payloadHash !== payloadHash) falhar(409, "request_divergente");
    return { operacao: existente, replay: true };
  }

  if (["extinto", "encerrado"].includes(incidente.status)) {
    falhar(409, "incendio_encerrado");
  }

  const dispatch = tx.select().from(fireDispatches).where(and(
    eq(fireDispatches.id, input.dispatchId),
    eq(fireDispatches.campaignId, input.campaignId),
    eq(fireDispatches.status, "em_campo"),
  )).get();
  if (!dispatch) falhar(409, "despacho_nao_esta_em_campo");

  const dataIncidente = (incidente.data ?? {}) as Record<string, unknown>;
  const callIds = Array.isArray(dataIncidente.reportCallIds)
    ? dataIncidente.reportCallIds.filter((x): x is string => typeof x === "string")
    : [incidente.emergencyCallId];
  if (!callIds.includes(dispatch.emergencyCallId)) falhar(422, "despacho_nao_vinculado_ao_incendio");

  const hazardAlvo = tx.select({ id: fireHazards.id }).from(fireHazards).where(and(
    eq(fireHazards.campaignId, input.campaignId),
    eq(fireHazards.fireIncidentId, incidente.id),
    eq(fireHazards.placeId, input.placeId),
  )).get();
  if (!hazardAlvo) falhar(422, "local_fora_da_area_conhecida");

  if (incidente.status === "contido" && !["rescaldo", "buscar", "isolar"].includes(input.acao)) {
    falhar(409, "incendio_contido");
  }
  if (input.acao === "rescaldo" && incidente.status !== "contido") {
    falhar(409, "rescaldo_exige_incendio_contido");
  }

  const equipe = tx.select().from(fireDispatchCrew).where(and(
    eq(fireDispatchCrew.campaignId, input.campaignId),
    eq(fireDispatchCrew.dispatchId, dispatch.id),
    eq(fireDispatchCrew.status, "reservado"),
  )).orderBy(asc(fireDispatchCrew.createdAt), asc(fireDispatchCrew.id)).all();
  if (!equipe.length) falhar(409, "guarnicao_indisponivel");

  const qualificacoes = new Set(equipe.flatMap((m) =>
    Array.isArray(m.qualificacoes) ? m.qualificacoes : [],
  ));
  const requisitos: Record<Acoes, string[]> = {
    combater: ["combate_estrutural"],
    resfriar: ["combate_estrutural", "operacao_bomba"],
    ventilar: ["ventilacao_operacional", "combate_estrutural"],
    buscar: ["busca_resgate", "salvamento"],
    isolar: ["isolamento_area", "combate_estrutural"],
    conter: ["combate_estrutural"],
    rescaldo: ["combate_estrutural"],
  };
  if (!requisitos[input.acao].every((x) => qualificacoes.has(x))) {
    falhar(422, "qualificacao_incompativel");
  }

  const exigeAgua = ["combater", "resfriar", "conter", "rescaldo"].includes(input.acao);
  if (exigeAgua && input.waterLitros <= 0) falhar(422, "agua_obrigatoria");
  if (!exigeAgua && input.waterLitros !== 0) falhar(422, "agua_nao_aplicavel");

  let saldoAntes: number | null = null;
  let saldoDepois: number | null = null;
  let waterStockId: string | null = null;

  if (input.waterLitros > 0) {
    const stock = tx.select().from(fireStationStocks).where(and(
      eq(fireStationStocks.id, dispatch.waterStockId),
      eq(fireStationStocks.campaignId, input.campaignId),
      eq(fireStationStocks.stationId, dispatch.stationId),
      eq(fireStationStocks.codigo, "agua"),
      eq(fireStationStocks.unidade, "litro"),
    )).get();
    if (!stock || !stock.vehicleId) falhar(409, "agua_embarcada_indisponivel");

    const viatura = tx.select().from(fireStationVehicles).where(and(
      eq(fireStationVehicles.id, dispatch.stationVehicleId),
      eq(fireStationVehicles.campaignId, input.campaignId),
      eq(fireStationVehicles.stationId, dispatch.stationId),
      eq(fireStationVehicles.status, "operacional"),
      eq(fireStationVehicles.vehicleId, stock.vehicleId),
    )).get();
    if (!viatura) falhar(409, "viatura_indisponivel");

    saldoAntes = stock.quantidade;
    saldoDepois = arredondar(saldoAntes - input.waterLitros);
    if (saldoDepois < 0) falhar(422, "agua_insuficiente");

    const atualizada = tx.update(fireStationStocks).set({
      quantidade: saldoDepois,
      updatedAt: new Date(),
    }).where(and(
      eq(fireStationStocks.id, stock.id),
      eq(fireStationStocks.campaignId, input.campaignId),
      gte(fireStationStocks.quantidade, input.waterLitros),
    )).returning().all();
    if (atualizada.length !== 1) falhar(422, "agua_insuficiente");

    waterStockId = stock.id;
  }

  const operationId = randomUUID();
  if (waterStockId && saldoAntes !== null && saldoDepois !== null) {
    tx.insert(fireStationResourceMovements).values({
      id: randomUUID(),
      campaignId: input.campaignId,
      stationId: dispatch.stationId,
      stockId: waterStockId,
      actorId: input.actorId,
      tipo: "consumo",
      quantidade: input.waterLitros,
      saldoAntes,
      saldoDepois,
      motivo: "Operação de incêndio: " + input.motivo,
      requestId: "fire-operation:" + input.requestId,
      payloadHash,
      createdAt: new Date(),
    }).run();
  }

  let novoStatus = incidente.status;
  let novaIntensidade = incidente.intensidade;
  if (input.resultado === "sucesso" || input.resultado === "parcial") {
    const reducao = input.resultado === "sucesso" ? 2 : 1;
    if (input.acao === "combater") {
      novaIntensidade = Math.max(1, incidente.intensidade - reducao);
      const fogoRows = tx.select().from(fireHazards).where(and(
        eq(fireHazards.campaignId, input.campaignId),
        eq(fireHazards.fireIncidentId, incidente.id),
        eq(fireHazards.tipo, "fogo"),
      )).all();
      for (const hazard of fogoRows) {
        tx.update(fireHazards).set({
          nivel: Math.max(1, hazard.nivel - reducao),
          updatedAt: new Date(),
        }).where(eq(fireHazards.id, hazard.id)).run();
      }
      if (input.resultado === "sucesso" && novaIntensidade === 1) novoStatus = "contido";
    } else if (input.acao === "resfriar") {
      reduzirHazardNaTx(tx, input.campaignId, incidente.id, input.placeId, "calor", reducao);
    } else if (input.acao === "ventilar") {
      reduzirHazardNaTx(tx, input.campaignId, incidente.id, input.placeId, "fumaca", reducao);
    } else if (input.acao === "conter" && input.resultado === "sucesso") {
      novoStatus = "contido";
    } else if (input.acao === "rescaldo" && input.resultado === "sucesso") {
      novoStatus = "extinto";
      // fire_hazards é estado atual, não arquivo de eventos: a ação
      // de rescaldo limpa os focos de chama; fumaça/calor/gases remanescentes
      // permanecem registrados para a etapa própria de dispersão.
      tx.delete(fireHazards).where(and(
        eq(fireHazards.campaignId, input.campaignId),
        eq(fireHazards.fireIncidentId, incidente.id),
        eq(fireHazards.tipo, "fogo"),
      )).run();
    }
  }

  const fimMundoMs = novoStatus === "extinto" ? input.mundoMs : incidente.fimMundoMs;
  tx.update(fireIncidents).set({
    status: novoStatus,
    intensidade: novaIntensidade,
    fimMundoMs,
    data: {
      ...dataIncidente,
      ultimaOperacao: {
        acao: input.acao, resultado: input.resultado, motivo: input.motivo,
        mundoMs: input.mundoMs,
      },
    },
    updatedAt: new Date(),
  }).where(eq(fireIncidents.id, incidente.id)).run();

  const operacao = {
    id: operationId,
    campaignId: input.campaignId,
    fireIncidentId: incidente.id,
    dispatchId: dispatch.id,
    placeId: input.placeId,
    actorId: input.actorId,
    acao: input.acao,
    resultado: input.resultado,
    motivo: input.motivo,
    waterStockId,
    waterLitros: input.waterLitros,
    crewCharacterIds: equipe.map((m) => m.characterId),
    mundoMs: input.mundoMs,
    requestId: input.requestId,
    payloadHash,
    data: { saldoAntes, saldoDepois },
    createdAt: new Date(),
  };
  tx.insert(fireOperations).values(operacao).run();

  return { operacao, replay: false };
}
