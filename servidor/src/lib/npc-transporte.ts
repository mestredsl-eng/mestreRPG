import { and, eq, inArray } from "drizzle-orm";
import {
  auditLogs, rideRequests, vehicles, worldPlaces,
} from "../db/schema.js";
import type { Tx } from "./folha.js";
import {
  campanhaDataNaTx,
  cobrarTarifaCorridaNaTx,
  contaCorridaNaTx,
  contaPlataformaNaTx,
  motoristaNpcDisponivelNaTx,
  plataformaNaTx,
  proximaTransicaoCorrida,
  tarifaCentsNaTx,
  tarifaParamsNaTx,
  veiculosElegiveisMotoristaNaTx,
  STATUS_CORRIDA_ATIVOS,
} from "./corridas.js";
import {
  consumoPorKmNaTx,
  fuelLevelNaTx,
  locatarioAtualNaTx,
  registrarConsumoViagemNaTx,
} from "./vehicles.js";

export interface OpcaoTransporteNpc {
  modo: "caminhada" | "bicicleta" | "veiculo_proprio" | "veiculo_compartilhado" | "veiculo_alugado" | "app_transporte";
  km: number;
  etaMs: number;
  custoCents: number;
  duracaoPorArestaMs: number[];
  vehicleId: string | null;
  driverId: string | null;
  rideId: string | null;
  tripId: string | null;
}

interface OpcaoInterna extends OpcaoTransporteNpc {
  velocidadeKmh: number;
}

function numeroPositivo(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && valor > 0 ? valor : null;
}

function distribuirDuracao(edgesKm: number[], velocidadeKmh: number): { etaMs: number; duracaoPorArestaMs: number[] } | null {
  if (!edgesKm.length || !Number.isFinite(velocidadeKmh) || velocidadeKmh <= 0
    || edgesKm.some((km) => !Number.isFinite(km) || km <= 0)) return null;
  const km = edgesKm.reduce((soma, valor) => soma + valor, 0);
  if (!Number.isFinite(km) || km <= 0) return null;
  const etaMs = Math.round(km / velocidadeKmh * 3_600_000);
  if (!Number.isSafeInteger(etaMs) || etaMs < edgesKm.length) return null;
  const exatos = edgesKm.map((parte) => etaMs * parte / km);
  const duracoes = exatos.map((valor) => Math.max(1, Math.floor(valor)));
  let restante = etaMs - duracoes.reduce((soma, valor) => soma + valor, 0);
  if (restante < 0) return null;
  const ordem = exatos.map((valor, indice) => ({ indice, resto: valor - Math.floor(valor) }))
    .sort((a, b) => b.resto - a.resto || a.indice - b.indice);
  for (let i = 0; restante > 0; i++, restante--) duracoes[ordem[i % ordem.length].indice] += 1;
  if (duracoes.reduce((soma, valor) => soma + valor, 0) !== etaMs
    || duracoes.some((valor) => !Number.isSafeInteger(valor) || valor <= 0)) return null;
  return { etaMs, duracaoPorArestaMs: duracoes };
}

function distanciaDasArestasNaTx(tx: Tx, campaignId: string, placeIds: string[]): number[] | null {
  if (placeIds.length < 2) return null;
  const locais = tx.select({
    id: worldPlaces.id, posX: worldPlaces.posX, posY: worldPlaces.posY,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.campaignId, campaignId),
    inArray(worldPlaces.id, placeIds),
  )).all();
  const porId = new Map(locais.map((local) => [local.id, local]));
  const settings = campanhaDataNaTx(tx, campaignId);
  const escalaKm = typeof settings.mundo_km_diametro === "number"
    && Number.isFinite(settings.mundo_km_diametro) && settings.mundo_km_diametro > 0
    ? settings.mundo_km_diametro : 20;
  const distancias: number[] = [];
  for (let i = 0; i < placeIds.length - 1; i++) {
    const a = porId.get(placeIds[i]);
    const b = porId.get(placeIds[i + 1]);
    if (!a || !b || a.posX == null || a.posY == null || b.posX == null || b.posY == null) return null;
    const km = Math.hypot(a.posX - b.posX, a.posY - b.posY) * escalaKm;
    if (!Number.isFinite(km) || km <= 0) return null;
    distancias.push(km);
  }
  return distancias;
}

function veiculoOcupadoNaTx(tx: Tx, campaignId: string, vehicleId: string): boolean {
  const ativas = tx.select({ data: rideRequests.data }).from(rideRequests).where(and(
    eq(rideRequests.campaignId, campaignId),
    inArray(rideRequests.status, [...STATUS_CORRIDA_ATIVOS]),
  )).all();
  if (ativas.some((corrida) => ((corrida.data ?? {}) as Record<string, unknown>).veiculo_id === vehicleId)) return true;
  const veiculo = tx.select({ data: vehicles.data }).from(vehicles).where(and(
    eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
  )).get();
  const reserva = ((veiculo?.data ?? {}) as Record<string, unknown>).npc_viagem_ativa;
  return !!reserva && typeof reserva === "object";
}

function opcoesVeiculosNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, mundoMs: number, edgesKm: number[],
): OpcaoInterna[] {
  const elegiveis = veiculosElegiveisMotoristaNaTx(tx, campaignId, characterId, mundoMs);
  if (elegiveis.size === 0) return [];
  const rows = tx.select().from(vehicles).where(and(
    eq(vehicles.campaignId, campaignId), inArray(vehicles.id, [...elegiveis]),
  )).all().sort((a, b) => a.id.localeCompare(b.id));
  const km = edgesKm.reduce((soma, valor) => soma + valor, 0);
  const opcoes: OpcaoInterna[] = [];
  for (const vehicle of rows) {
    const data = (vehicle.data ?? {}) as Record<string, unknown>;
    if (data.estacionamento || veiculoOcupadoNaTx(tx, campaignId, vehicle.id)) continue;
    const locatario = locatarioAtualNaTx(vehicle);
    if (locatario && locatario !== characterId) continue;
    const velocidade = numeroPositivo(data.velocidade_media_kmh);
    if (!velocidade) continue;
    const kind = (vehicle.kind ?? "").trim().toLocaleLowerCase();
    if (kind !== "bicicleta" && kind !== "carro" && kind !== "moto") continue;
    if (typeof data.custo_por_km_cents === "number" && data.custo_por_km_cents > 0) continue;
    const bicicleta = kind === "bicicleta";
    if (!bicicleta) {
      const consumo = km * consumoPorKmNaTx(vehicle);
      if (!Number.isFinite(consumo) || fuelLevelNaTx(vehicle) < consumo) continue;
    }
    const tempo = distribuirDuracao(edgesKm, velocidade);
    if (!tempo) continue;
    const modo: OpcaoInterna["modo"] = bicicleta ? "bicicleta"
      : locatario === characterId ? "veiculo_alugado"
        : vehicle.ownerType === "empresa" || vehicle.ownership === "compartilhado"
          ? "veiculo_compartilhado" : "veiculo_proprio";
    opcoes.push({
      modo, km, etaMs: tempo.etaMs, custoCents: 0,
      duracaoPorArestaMs: tempo.duracaoPorArestaMs,
      vehicleId: vehicle.id, driverId: null, rideId: null, tripId: null, velocidadeKmh: velocidade,
    });
  }
  return opcoes;
}

/** Avalia modos apenas quando os parâmetros e recursos estão cadastrados.
 * ETA primeiro, custo monetário depois e desempate determinístico. */
export function selecionarTransporteNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, origemPlaceId: string,
  destinoPlaceId: string, placeIds: string[], mundoMs: number,
): OpcaoTransporteNpc | null {
  if (placeIds[0] !== origemPlaceId || placeIds.at(-1) !== destinoPlaceId) return null;
  const edgesKm = distanciaDasArestasNaTx(tx, campaignId, placeIds);
  if (!edgesKm) return null;
  const km = edgesKm.reduce((soma, valor) => soma + valor, 0);
  const options: OpcaoInterna[] = [];

  const settings = campanhaDataNaTx(tx, campaignId);
  const transporte = settings.transporte !== null && typeof settings.transporte === "object"
    ? settings.transporte as Record<string, unknown> : {};
  const velocidadeCaminhada = numeroPositivo(transporte.velocidade_caminhada_kmh);
  if (velocidadeCaminhada) {
    const tempo = distribuirDuracao(edgesKm, velocidadeCaminhada);
    if (tempo) options.push({
      modo: "caminhada", km, etaMs: tempo.etaMs, custoCents: 0,
      duracaoPorArestaMs: tempo.duracaoPorArestaMs,
      vehicleId: null, driverId: null, rideId: null, tripId: null, velocidadeKmh: velocidadeCaminhada,
    });
  }

  options.push(...opcoesVeiculosNpcNaTx(tx, campaignId, characterId, mundoMs, edgesKm));

  const plataforma = plataformaNaTx(tx, campaignId);
  if (typeof plataforma !== "string") {
    const motorista = motoristaNpcDisponivelNaTx(
      tx, campaignId, plataforma.company.id, undefined, characterId, origemPlaceId,
    );
    if (motorista) {
      const elegiveis = veiculosElegiveisMotoristaNaTx(tx, campaignId, motorista.id, mundoMs);
      const ativas = tx.select({ data: rideRequests.data }).from(rideRequests).where(and(
        eq(rideRequests.campaignId, campaignId),
        inArray(rideRequests.status, [...STATUS_CORRIDA_ATIVOS]),
      )).all();
      const idsOcupados = new Set(ativas.map((corrida) =>
        ((corrida.data ?? {}) as Record<string, unknown>).veiculo_id).filter((id): id is string => typeof id === "string"));
      const veiculo = tx.select().from(vehicles).where(and(
        eq(vehicles.campaignId, campaignId), inArray(vehicles.id, [...elegiveis]),
      )).all().filter((v) => {
        const data = (v.data ?? {}) as Record<string, unknown>;
        const locatario = locatarioAtualNaTx(v);
        const kind = (v.kind ?? "").trim().toLocaleLowerCase();
        if (kind !== "carro" && kind !== "moto") return false;
        if (data.estacionamento || data.npc_viagem_ativa || idsOcupados.has(v.id)) return false;
        if (locatario && locatario !== motorista.id) return false;
        const consumo = km * consumoPorKmNaTx(v);
        return Number.isFinite(consumo) && fuelLevelNaTx(v) >= consumo;
      }).sort((a, b) => a.id.localeCompare(b.id))[0];
      if (veiculo) {
        const params = tarifaParamsNaTx(tx, campaignId, plataforma.company);
        const tarifa = tarifaCentsNaTx(km, params);
        const tempo = distribuirDuracao(edgesKm, params.velocidadeKmh);
        if (tempo && Math.round(tarifa.minEstimado * 60_000) === tempo.etaMs && tarifa.tarifaCents >= 0) {
          const pagadora = contaCorridaNaTx(tx, campaignId, characterId);
          if (typeof pagadora !== "string" && pagadora.balanceCents >= tarifa.tarifaCents) {
            options.push({
              modo: "app_transporte", km, etaMs: tempo.etaMs,
              custoCents: tarifa.tarifaCents,
              duracaoPorArestaMs: tempo.duracaoPorArestaMs,
              vehicleId: veiculo.id, driverId: motorista.id, rideId: null, tripId: null,
              velocidadeKmh: params.velocidadeKmh,
            });
          }
        }
      }
    }
  }

  options.sort((a, b) => a.etaMs - b.etaMs || a.custoCents - b.custoCents
    || a.modo.localeCompare(b.modo) || (a.vehicleId ?? "").localeCompare(b.vehicleId ?? ""));
  const escolhida = options[0];
  if (!escolhida) return null;
  const { velocidadeKmh: _velocidade, ...publica } = escolhida;
  return publica;
}

export function iniciarTransporteNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, origemPlaceId: string,
  destinoPlaceId: string, mundoMs: number, sequencia: string,
  opcoes: OpcaoTransporteNpc,
): OpcaoTransporteNpc {
  const vehicleId = opcoes.vehicleId;
  const tripId = crypto.randomUUID();
  let rideId: string | null = null;
  if (vehicleId) {
    const vehicle = tx.select().from(vehicles).where(and(
      eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
    )).get();
    if (!vehicle || veiculoOcupadoNaTx(tx, campaignId, vehicleId)) {
      throw new Error("veiculo_indisponivel_no_inicio_da_viagem");
    }
    const data = (vehicle.data ?? {}) as Record<string, unknown>;
    tx.update(vehicles).set({
      data: { ...data, npc_viagem_ativa: { characterId, tripId, inicioMundoMs: mundoMs } },
      updatedAt: new Date(),
    }).where(eq(vehicles.id, vehicleId)).run();
  }

  if (opcoes.modo === "app_transporte") {
    if (!opcoes.driverId) throw new Error("corrida_app_sem_motorista");
    const plataforma = plataformaNaTx(tx, campaignId);
    if (typeof plataforma === "string") throw new Error("plataforma_app_indisponivel");
    const params = tarifaParamsNaTx(tx, campaignId, plataforma.company);
    const estimativa = tarifaCentsNaTx(opcoes.km, params);
    const pagadora = contaCorridaNaTx(tx, campaignId, characterId);
    if (typeof pagadora === "string" || pagadora.balanceCents < estimativa.tarifaCents) {
      throw new Error("saldo_insuficiente");
    }
    contaPlataformaNaTx(tx, campaignId, plataforma.company.id);
    let status = "solicitada";
    for (const verbo of ["aceitar", "a_caminho", "iniciar"]) {
      const proximo = proximaTransicaoCorrida(status, verbo);
      if (!proximo) throw new Error("transicao_corrida_invalida");
      status = proximo;
    }
    rideId = crypto.randomUUID();
    const requestId = "npc:" + characterId + ":" + tripId;
    tx.insert(rideRequests).values({
      id: rideId, campaignId,
      passageiroCharacterId: characterId,
      motoristaCharacterId: opcoes.driverId,
      origemPlaceId, destinoPlaceId,
      distanciaKm: opcoes.km,
      tarifaCents: estimativa.tarifaCents,
      comissaoCents: estimativa.comissaoCents,
      status,
      aceiteAteMundoMs: mundoMs,
      inicioMundoMs: mundoMs,
      fimPrevistoMundoMs: mundoMs + opcoes.etaMs,
      startedMundoMs: mundoMs,
      endedMundoMs: null,
      cancelamentoCents: 0,
      motivo: null,
      plataformaCompanyId: plataforma.company.id,
      requestId,
      payloadHash: null,
      data: {
        motorista_tipo: "npc", veiculo_id: vehicleId,
        min_estimado: estimativa.minEstimado,
        tarifa_params: {
          base_cents: params.baseCents, por_km_cents: params.porKmCents,
          por_min_cents: params.porMinCents, comissao_bp: params.comissaoBp,
          velocidade_media_kmh: params.velocidadeKmh,
        },
        origem_simulacao_npc: true, viagemId: tripId,
      },
      createdAt: new Date(), updatedAt: new Date(),
    }).run();
  }

  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.transporte", detail: {
      npcId: characterId, resultado: "iniciado", modo: opcoes.modo,
      vehicleId, rideId, mundoMs, sequencia,
    }, createdAt: new Date(),
  }).run();
  return { ...opcoes, rideId, tripId };
}

export function concluirTransporteNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, tripId: string,
  modo: string, vehicleId: string | null, km: number, rideId: string | null,
  mundoMs: number, sequencia: string,
): boolean {
  if (rideId) {
    const ride = tx.select().from(rideRequests).where(and(
      eq(rideRequests.id, rideId), eq(rideRequests.campaignId, campaignId),
    )).get();
    if (!ride || ride.status !== "em_andamento" || ride.passageiroCharacterId !== characterId) return false;
    try {
      const contaPlat = contaPlataformaNaTx(tx, campaignId, ride.plataformaCompanyId);
      cobrarTarifaCorridaNaTx(tx, campaignId, ride, undefined, null, "npc-viagem:" + ride.id, contaPlat);
    } catch {
      return false;
    }
    tx.update(rideRequests).set({
      status: "concluida", endedMundoMs: mundoMs, updatedAt: new Date(),
    }).where(and(eq(rideRequests.id, ride.id), eq(rideRequests.status, "em_andamento"))).run();
  }
  if (vehicleId) {
    const vehicle = tx.select().from(vehicles).where(and(
      eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
    )).get();
    if (!vehicle) return false;
    const data = (vehicle.data ?? {}) as Record<string, unknown>;
    const reserva = data.npc_viagem_ativa as { tripId?: unknown } | undefined;
    if (reserva?.tripId !== tripId) return false;
    if (modo !== "bicicleta") registrarConsumoViagemNaTx(tx, vehicle, km, tripId);
    const atuais = (tx.select({ data: vehicles.data }).from(vehicles)
      .where(eq(vehicles.id, vehicleId)).get()?.data ?? {}) as Record<string, unknown>;
    const { npc_viagem_ativa: _reserva, ...resto } = atuais;
    tx.update(vehicles).set({ data: resto, updatedAt: new Date() }).where(eq(vehicles.id, vehicleId)).run();
  }
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.transporte", detail: {
      npcId: characterId, resultado: "concluido", modo, vehicleId, rideId, mundoMs, sequencia,
    }, createdAt: new Date(),
  }).run();
  return true;
}

export function cancelarTransporteNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, tripId: string | null,
  modo: string | null, vehicleId: string | null, rideId: string | null,
  mundoMs: number, motivo: string,
): void {
  if (rideId) {
    const ride = tx.select().from(rideRequests).where(and(
      eq(rideRequests.id, rideId), eq(rideRequests.campaignId, campaignId),
    )).get();
    if (ride && ride.status === "em_andamento") {
      tx.update(rideRequests).set({
        status: "cancelada_pelo_motorista", endedMundoMs: mundoMs,
        motivo, updatedAt: new Date(),
      }).where(eq(rideRequests.id, rideId)).run();
    }
  }
  if (vehicleId && tripId) {
    const vehicle = tx.select().from(vehicles).where(and(
      eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
    )).get();
    if (vehicle) {
      const data = (vehicle.data ?? {}) as Record<string, unknown>;
      const reserva = data.npc_viagem_ativa as { tripId?: unknown } | undefined;
      if (reserva?.tripId === tripId) {
        const { npc_viagem_ativa: _reserva, ...resto } = data;
        tx.update(vehicles).set({ data: resto, updatedAt: new Date() }).where(eq(vehicles.id, vehicleId)).run();
      }
    }
  }
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.transporte", detail: {
      npcId: characterId, resultado: "cancelado", modo, vehicleId, rideId, mundoMs, motivo,
    }, createdAt: new Date(),
  }).run();
}
