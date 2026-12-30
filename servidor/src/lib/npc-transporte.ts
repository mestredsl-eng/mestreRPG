import { and, eq, gt, inArray, lt } from "drizzle-orm";
import {
  auditLogs, bookings, characters, employments, financialAccounts, rideRequests, transitRoutes, vehicles, worldPlaces, worldRoutes,
} from "../db/schema.js";
import { pernaFolha, type Tx } from "./folha.js";
import { morteVigente } from "./morte.js";
import { erarioTerritorioNaTx } from "./defesa.js";
import {
  campanhaDataNaTx,
  cobrarTarifaCorridaNaTx,
  contaCorridaNaTx,
  contaPlataformaNaTx,
  motoristasNpcDisponiveisNaTx,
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
  locacaoVigenteNaTx,
  registrarConsumoViagemNaTx,
} from "./vehicles.js";

export interface OpcaoTransporteNpc {
  modo: "caminhada" | "bicicleta" | "veiculo_proprio" | "veiculo_compartilhado" | "veiculo_alugado" | "app_transporte" | "transporte_publico";
  km: number | null;
  etaMs: number;
  custoCents: number;
  duracaoPorArestaMs: number[];
  vehicleId: string | null;
  driverId: string | null;
  rideId: string | null;
  tripId: string | null;
  bookingId: string | null;
  transitRouteId: string | null;
  inicioMundoMs: number | null;
}

interface OpcaoInterna extends OpcaoTransporteNpc {
  velocidadeKmh: number;
}

function numeroPositivo(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && valor > 0 ? valor : null;
}

export function calcularDuracaoNpcPorAresta(edgesKm: number[], velocidadeKmh: number): { etaMs: number; duracaoPorArestaMs: number[] } | null {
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

export function proximaPartidaTransportePublico(
  horarios: unknown, mundoMs: number, duracaoMs: number,
): number | null {
  if (!Number.isSafeInteger(mundoMs) || !Number.isSafeInteger(duracaoMs) || duracaoMs <= 0
    || !Array.isArray(horarios)) return null;
  const partida = [...new Set(horarios.filter((valor): valor is number =>
    typeof valor === "number" && Number.isSafeInteger(valor) && valor >= mundoMs))]
    .sort((a, b) => a - b)[0];
  return partida !== undefined && Number.isSafeInteger(partida + duracaoMs) ? partida : null;
}

export function ordenarOpcoesTransporteNpc<T extends Pick<
  OpcaoTransporteNpc, "etaMs" | "custoCents" | "modo" | "transitRouteId" | "vehicleId"
>>(opcoes: readonly T[]): T[] {
  return [...opcoes].sort((a, b) => a.etaMs - b.etaMs || a.custoCents - b.custoCents
    || a.modo.localeCompare(b.modo)
    || (a.transitRouteId ?? a.vehicleId ?? "").localeCompare(b.transitRouteId ?? b.vehicleId ?? ""));
}

export function distanciasFisicasEmKm(
  distanciasMetros: readonly (number | null | undefined)[],
): number[] | null {
  if (distanciasMetros.length < 1) return null;
  const km = distanciasMetros.map((metros) => {
    if (typeof metros !== "number" || !Number.isSafeInteger(metros) || metros <= 0 || metros > 100_000_000) return null;
    const valor = metros / 1000;
    return Number.isFinite(valor) && valor > 0 ? valor : null;
  });
  return km.every((valor): valor is number => valor !== null) ? km : null;
}

function distanciaDasArestasNaTx(tx: Tx, campaignId: string, routeIds: string[]): number[] | null {
  if (routeIds.length < 1) return null;
  const rotas = tx.select({
    id: worldRoutes.id,
    distanciaMetros: worldRoutes.distanciaMetros,
  }).from(worldRoutes).where(and(
    eq(worldRoutes.campaignId, campaignId),
    eq(worldRoutes.arquivado, false),
    inArray(worldRoutes.id, routeIds),
  )).all();
  const porId = new Map(rotas.map((rota) => [rota.id, rota]));
  // routeIds segue a ordem física do caminho encontrado por NAV. Cada aresta
  // precisa ter distância explícita; ausência de uma única medida bloqueia ETA.
  return distanciasFisicasEmKm(routeIds.map((routeId) => porId.get(routeId)?.distanciaMetros));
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
  veiculosPermitidos?: readonly string[],
): OpcaoInterna[] {
  const elegiveis = veiculosElegiveisMotoristaNaTx(tx, campaignId, characterId, mundoMs);
  // Recursos de frota pública/organizacional chegam nesta lista somente
  // após validação de titularidade e reserva pelo despachador policial,
  // dentro da mesma transação. Não exigem vínculo empregatício na empresa.
  for (const vehicleId of veiculosPermitidos ?? []) {
    if (typeof vehicleId === "string" && vehicleId.trim()) elegiveis.add(vehicleId);
  }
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
    const locacaoAtiva = locacaoVigenteNaTx(tx, campaignId, vehicle.id);
    const proprietario = vehicle.ownerType === "personagem" ? vehicle.ownerId : vehicle.characterId;
    // Frota empresarial só pode ser usada quando o despachador a validou
    // e reservou explicitamente. A allowlist não libera outros bens de terceiros.
    const frotaEmpresarialAutorizada = vehicle.ownerType === "empresa"
      && vehicle.characterId === null
      && veiculosPermitidos?.includes(vehicle.id) === true;
    if ((proprietario !== characterId && !frotaEmpresarialAutorizada)
      || locatario !== null || locacaoAtiva || vehicle.ownership === "compartilhado") continue;
    const velocidade = numeroPositivo(data.velocidade_media_kmh);
    if (!velocidade) continue;
    const kind = (vehicle.kind ?? "").trim().toLocaleLowerCase();
    if (kind !== "bicicleta" && kind !== "carro" && kind !== "moto") continue;
    const custoPorKm = data.custo_por_km_cents;
    // Não descartar silenciosamente custo: modalidade com preço configurado
    // fica indisponível até existir liquidação pelo ledger canônico.
    if (custoPorKm !== undefined
      && (typeof custoPorKm !== "number" || !Number.isSafeInteger(custoPorKm) || custoPorKm < 0 || custoPorKm > 0)) continue;
    const bicicleta = kind === "bicicleta";
    if (!bicicleta) {
      const consumo = km * consumoPorKmNaTx(vehicle);
      if (!Number.isFinite(consumo) || fuelLevelNaTx(vehicle) < consumo) continue;
    }
    const tempo = calcularDuracaoNpcPorAresta(edgesKm, velocidade);
    if (!tempo) continue;
    const modo: OpcaoInterna["modo"] = bicicleta ? "bicicleta"
      : locatario === characterId ? "veiculo_alugado"
        : vehicle.ownerType === "empresa" || vehicle.ownership === "compartilhado"
          ? "veiculo_compartilhado" : "veiculo_proprio";
    opcoes.push({
      modo, km, etaMs: tempo.etaMs, custoCents: 0,
      duracaoPorArestaMs: tempo.duracaoPorArestaMs,
      vehicleId: vehicle.id, driverId: null, rideId: null, tripId: null,
      bookingId: null, transitRouteId: null, inicioMundoMs: null, velocidadeKmh: velocidade,
    });
  }
  return opcoes;
}

/** Avalia modos apenas quando os parâmetros e recursos estão cadastrados.
 * ETA primeiro, custo monetário depois e desempate determinístico. */
/**
 * Aplica modalidades de transporte e allowlist de viaturas sem confundir os
 * dois contratos: a allowlist restringe somente opções que usam veículo.
 * Caminhada e transporte público continuam elegíveis mesmo quando a lista
 * de viaturas reservadas está vazia ou contém apenas uma viatura da equipe.
 * O genérico preserva OpcaoInterna e seu ETA/velocidade até a projeção pública.
 */
export function filtrarOpcoesTransportePermitidas<T extends OpcaoTransporteNpc>(
  opcoes: readonly T[],
  modosPermitidos?: readonly string[],
  veiculosPermitidos?: readonly string[],
): T[] {
  const modos = modosPermitidos ? new Set(modosPermitidos) : null;
  const veiculos = veiculosPermitidos ? new Set(veiculosPermitidos) : null;
  return opcoes.filter((opcao) =>
    (!modos || modos.has(opcao.modo))
    && (!opcao.vehicleId || !veiculos || veiculos.has(opcao.vehicleId)),
  );
}

export function selecionarTransporteNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, origemPlaceId: string,
  destinoPlaceId: string, placeIds: string[], routeIds: string[], mundoMs: number,
  modosPermitidos?: readonly string[], veiculosPermitidos?: readonly string[],
): OpcaoTransporteNpc | null {
  if (placeIds[0] !== origemPlaceId || placeIds.at(-1) !== destinoPlaceId) return null;
  const options: OpcaoInterna[] = [];
  if (routeIds.length !== placeIds.length - 1) return null;
  const edgesKm = distanciaDasArestasNaTx(tx, campaignId, routeIds);
  const km = edgesKm?.reduce((soma, valor) => soma + valor, 0) ?? null;

  const settings = campanhaDataNaTx(tx, campaignId);
  const transporte = settings.transporte !== null && typeof settings.transporte === "object"
    ? settings.transporte as Record<string, unknown> : {};
  const velocidadeCaminhada = numeroPositivo(transporte.velocidade_caminhada_kmh);
  if (edgesKm && velocidadeCaminhada) {
    const tempo = calcularDuracaoNpcPorAresta(edgesKm, velocidadeCaminhada);
    if (tempo) options.push({
      modo: "caminhada", km, etaMs: tempo.etaMs, custoCents: 0,
      duracaoPorArestaMs: tempo.duracaoPorArestaMs,
      vehicleId: null, driverId: null, rideId: null, tripId: null,
      bookingId: null, transitRouteId: null, inicioMundoMs: null, velocidadeKmh: velocidadeCaminhada,
    });
  }

  if (edgesKm) options.push(...opcoesVeiculosNpcNaTx(tx, campaignId, characterId, mundoMs, edgesKm, veiculosPermitidos));

  const plataforma = plataformaNaTx(tx, campaignId);
  if (edgesKm && km !== null && typeof plataforma !== "string") {
    const motoristas = motoristasNpcDisponiveisNaTx(
      tx, campaignId, plataforma.company.id, undefined, characterId, origemPlaceId,
    );
    const params = tarifaParamsNaTx(tx, campaignId, plataforma.company);
    const tarifa = tarifaCentsNaTx(km, params);
    const tempoApp = calcularDuracaoNpcPorAresta(edgesKm, params.velocidadeKmh);
    const pagadora = contaCorridaNaTx(tx, campaignId, characterId);
    if (tempoApp && tempoApp.etaMs === Math.round(tarifa.minEstimado * 60_000)
      && typeof pagadora !== "string" && pagadora.balanceCents >= tarifa.tarifaCents) {
      for (const motorista of motoristas) {
        const elegiveis = veiculosElegiveisMotoristaNaTx(tx, campaignId, motorista.id, mundoMs);
        const veiculosMotorista = tx.select().from(vehicles).where(and(
          eq(vehicles.campaignId, campaignId), inArray(vehicles.id, [...elegiveis]),
        )).all().sort((a, b) => a.id.localeCompare(b.id));
        const veiculo = veiculosMotorista.find((v) => {
          const data = (v.data ?? {}) as Record<string, unknown>;
          const locatario = locatarioAtualNaTx(v);
          const kind = (v.kind ?? "").trim().toLocaleLowerCase();
          if (kind !== "carro" && kind !== "moto") return false;
          if (data.estacionamento || veiculoOcupadoNaTx(tx, campaignId, v.id)) return false;
          const locacaoAtiva = locacaoVigenteNaTx(tx, campaignId, v.id);
          const proprietario = v.ownerType === "personagem" ? v.ownerId : v.characterId;
          if (proprietario !== motorista.id || locatario !== null || locacaoAtiva
            || v.ownership === "compartilhado") return false;
          const custoPorKm = data.custo_por_km_cents;
          if (custoPorKm !== undefined
            && (typeof custoPorKm !== "number" || !Number.isSafeInteger(custoPorKm) || custoPorKm < 0 || custoPorKm > 0)) return false;
          const consumo = km * consumoPorKmNaTx(v);
          return Number.isFinite(consumo) && fuelLevelNaTx(v) >= consumo;
        });
        if (!veiculo) continue;
        options.push({
          modo: "app_transporte", km, etaMs: tempoApp.etaMs,
          custoCents: tarifa.tarifaCents,
          duracaoPorArestaMs: tempoApp.duracaoPorArestaMs,
          vehicleId: veiculo.id, driverId: motorista.id, rideId: null, tripId: null,
          bookingId: null, transitRouteId: null, inicioMundoMs: null,
          velocidadeKmh: params.velocidadeKmh,
        });
        break;
      }
    }
  }

  // Transporte público: apenas serviço/horário/capacidade/duração já cadastrados.
  // O embarque é direto origem→destino; não presume acesso a paradas intermediárias.
  if (placeIds.length === 2) {
    const rotas = tx.select().from(transitRoutes).where(and(
      eq(transitRoutes.campaignId, campaignId),
      eq(transitRoutes.origemPlaceId, origemPlaceId),
      eq(transitRoutes.destinoPlaceId, destinoPlaceId),
    )).all().sort((a, b) => a.id.localeCompare(b.id));
    for (const rota of rotas) {
      const dadosRota = (rota.dados ?? {}) as Record<string, unknown>;
      const duracaoMs = typeof dadosRota.duracao_ms === "number"
        && Number.isSafeInteger(dadosRota.duracao_ms) && dadosRota.duracao_ms > 0
        ? dadosRota.duracao_ms : null;
      const capacidade = Number.isSafeInteger(rota.capacidade) && rota.capacidade > 0
        ? rota.capacidade : 0;
      const tarifa = Number.isSafeInteger(rota.tarifaCents) && rota.tarifaCents >= 0
        ? rota.tarifaCents : null;
      const partida = duracaoMs
        ? proximaPartidaTransportePublico(rota.horariosMundoMs, mundoMs, duracaoMs)
        : null;
      if (!duracaoMs || !capacidade || tarifa === null || partida === null) continue;
      const fim = partida + duracaoMs;
      const ocupacoes = tx.select({ vagas: bookings.vagas }).from(bookings).where(and(
        eq(bookings.campaignId, campaignId),
        eq(bookings.resourceType, "transit_route"),
        eq(bookings.resourceId, rota.id),
        inArray(bookings.status, ["aberta", "confirmada", "em_curso"]),
        lt(bookings.startMundoMs, fim),
        gt(bookings.endMundoMs, partida),
      )).all().reduce((soma, reserva) => soma + reserva.vagas, 0);
      if (ocupacoes + 1 > capacidade) continue;

      if (tarifa > 0) {
        const pagadora = contaCorridaNaTx(tx, campaignId, characterId);
        if (typeof pagadora === "string" || pagadora.balanceCents < tarifa) continue;
        let contaDestino: typeof financialAccounts.$inferSelect | null = null;
        const contaDestinoId = typeof dadosRota.conta_destino_id === "string"
          ? dadosRota.conta_destino_id : null;
        if (contaDestinoId) {
          contaDestino = tx.select().from(financialAccounts).where(and(
            eq(financialAccounts.id, contaDestinoId),
            eq(financialAccounts.campaignId, campaignId),
          )).get() ?? null;
        } else {
          const territorioId = tx.select({ territoryId: worldPlaces.territoryId }).from(worldPlaces).where(and(
            eq(worldPlaces.id, origemPlaceId), eq(worldPlaces.campaignId, campaignId),
          )).get()?.territoryId;
          if (territorioId) {
            try { contaDestino = erarioTerritorioNaTx(tx, campaignId, territorioId); } catch { contaDestino = null; }
          }
        }
        if (!contaDestino) continue;
      }
      options.push({
        modo: "transporte_publico",
        km,
        etaMs: partida - mundoMs + duracaoMs,
        custoCents: tarifa,
        duracaoPorArestaMs: [duracaoMs],
        vehicleId: null,
        driverId: null,
        rideId: null,
        tripId: null,
        bookingId: null,
        transitRouteId: rota.id,
        inicioMundoMs: partida,
        velocidadeKmh: Number.POSITIVE_INFINITY,
      });
    }
  }

  const elegiveis = filtrarOpcoesTransportePermitidas(
    options, modosPermitidos, veiculosPermitidos,
  );
  const escolhida = ordenarOpcoesTransporteNpc(elegiveis)[0];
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
  let bookingId: string | null = null;
  let inicioMundoMs = opcoes.inicioMundoMs ?? mundoMs;
  const vehicleParaViagem = vehicleId ? tx.select().from(vehicles).where(and(
    eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
  )).get() ?? null : null;
  if (vehicleId && (!vehicleParaViagem || veiculoOcupadoNaTx(tx, campaignId, vehicleId))) {
    throw new Error("veiculo_indisponivel_no_inicio_da_viagem");
  }

  if (opcoes.modo === "transporte_publico") {
    const transitRouteId = opcoes.transitRouteId;
    if (!transitRouteId || !Number.isSafeInteger(inicioMundoMs) || inicioMundoMs < mundoMs) {
      throw new Error("horario_transporte_publico_invalido");
    }
    const rota = tx.select().from(transitRoutes).where(and(
      eq(transitRoutes.id, transitRouteId),
      eq(transitRoutes.campaignId, campaignId),
      eq(transitRoutes.origemPlaceId, origemPlaceId),
      eq(transitRoutes.destinoPlaceId, destinoPlaceId),
    )).get();
    const dadosRota = (rota?.dados ?? {}) as Record<string, unknown>;
    const horarios = Array.isArray(rota?.horariosMundoMs) ? rota.horariosMundoMs : [];
    const duracaoMs = typeof dadosRota.duracao_ms === "number"
      && Number.isSafeInteger(dadosRota.duracao_ms) && dadosRota.duracao_ms > 0
      ? dadosRota.duracao_ms : null;
    const tarifa = rota && Number.isSafeInteger(rota.tarifaCents) && rota.tarifaCents >= 0
      ? rota.tarifaCents : null;
    const capacidade = rota && Number.isSafeInteger(rota.capacidade) && rota.capacidade > 0
      ? rota.capacidade : 0;
    if (!rota || !opcoes.duracaoPorArestaMs || opcoes.duracaoPorArestaMs.length !== 1
      || duracaoMs !== opcoes.duracaoPorArestaMs[0] || tarifa !== opcoes.custoCents
      || !horarios.includes(inicioMundoMs) || !capacidade) {
      throw new Error("transporte_publico_indisponivel_no_embarque");
    }
    const fimMundoMs = inicioMundoMs + duracaoMs;
    if (!Number.isSafeInteger(fimMundoMs)) throw new Error("janela_transporte_publico_invalida");
    const ocupacoes = tx.select({ vagas: bookings.vagas }).from(bookings).where(and(
      eq(bookings.campaignId, campaignId),
      eq(bookings.resourceType, "transit_route"),
      eq(bookings.resourceId, rota.id),
      inArray(bookings.status, ["aberta", "confirmada", "em_curso"]),
      lt(bookings.startMundoMs, fimMundoMs),
      gt(bookings.endMundoMs, inicioMundoMs),
    )).all().reduce((soma, reserva) => soma + reserva.vagas, 0);
    if (ocupacoes + 1 > capacidade) throw new Error("transporte_publico_lotado");

    let pagadora: ReturnType<typeof contaCorridaNaTx> | null = null;
    let contaDestinoId: string | null = null;
    if (tarifa > 0) {
      pagadora = contaCorridaNaTx(tx, campaignId, characterId);
      if (typeof pagadora === "string" || pagadora.balanceCents < tarifa) {
        throw new Error("saldo_insuficiente_transporte_publico");
      }
      const contaDestinoConfig = typeof dadosRota.conta_destino_id === "string"
        ? dadosRota.conta_destino_id : null;
      if (contaDestinoConfig) {
        contaDestinoId = tx.select({ id: financialAccounts.id }).from(financialAccounts).where(and(
          eq(financialAccounts.id, contaDestinoConfig),
          eq(financialAccounts.campaignId, campaignId),
        )).get()?.id ?? null;
      } else {
        const territorioId = tx.select({ territoryId: worldPlaces.territoryId }).from(worldPlaces).where(and(
          eq(worldPlaces.id, origemPlaceId), eq(worldPlaces.campaignId, campaignId),
        )).get()?.territoryId;
        if (territorioId) {
          try { contaDestinoId = erarioTerritorioNaTx(tx, campaignId, territorioId).id; } catch { contaDestinoId = null; }
        }
      }
      if (!contaDestinoId) throw new Error("conta_destino_transporte_publico_indisponivel");
      const destino = tx.select().from(financialAccounts).where(and(
        eq(financialAccounts.id, contaDestinoId),
        eq(financialAccounts.campaignId, campaignId),
      )).get();
      if (!destino) throw new Error("conta_destino_transporte_publico_indisponivel");
      const request = "npc-transit:" + characterId + ":" + tripId;
      pernaFolha(tx, pagadora.id, campaignId, {
        kind: "reserva", amountCents: -tarifa,
        requestId: request + ":out", counterparty: destino.name,
      });
      pernaFolha(tx, destino.id, campaignId, {
        kind: "reserva", amountCents: tarifa,
        requestId: request + ":in", counterparty: pagadora.name,
      });
    }

    bookingId = crypto.randomUUID();
    const requestId = "npc-transit:" + characterId + ":" + tripId;
    tx.insert(bookings).values({
      id: bookingId,
      campaignId,
      requestId,
      payloadHash: null,
      resourceType: "transit_route",
      resourceId: rota.id,
      resourceLabel: rota.tipo,
      customerType: "npc",
      customerId: characterId,
      nomeConvidado: null,
      vagas: 1,
      capacidade: null,
      startMundoMs: inicioMundoMs,
      endMundoMs: fimMundoMs,
      status: "confirmada",
      precoCentavos: tarifa,
      sinalCentavos: tarifa > 0 ? tarifa : null,
      contaDestinoId,
      contaPagadoraId: typeof pagadora === "string" || pagadora === null ? null : pagadora.id,
      pagoCentavos: tarifa,
      politicaCancelamento: { reembolsavel: true },
      dadosRestritos: false,
      dados: { origem_simulacao_npc: true, tripId },
      atendenteId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }).run();
  } else {
    if (opcoes.modo === "app_transporte") {
      if (!opcoes.driverId || opcoes.km === null) throw new Error("corrida_app_sem_motorista_ou_distancia");
      const plataforma = plataformaNaTx(tx, campaignId);
      if (typeof plataforma === "string") throw new Error("plataforma_app_indisponivel");
      const params = tarifaParamsNaTx(tx, campaignId, plataforma.company);
      const motoristaDisponivel = motoristasNpcDisponiveisNaTx(
        tx, campaignId, plataforma.company.id, undefined, characterId, origemPlaceId,
      ).some((motorista) => motorista.id === opcoes.driverId);
      if (!motoristaDisponivel) throw new Error("motorista_indisponivel_no_inicio_da_viagem");
      const veiculosMotorista = veiculosElegiveisMotoristaNaTx(tx, campaignId, opcoes.driverId, mundoMs);
      if (!vehicleId || !veiculosMotorista.has(vehicleId)) throw new Error("veiculo_motorista_indisponivel");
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
  }

  // Reserve only after app and payment validations are complete.
  if (vehicleParaViagem && vehicleId) {
    const data = (vehicleParaViagem.data ?? {}) as Record<string, unknown>;
    tx.update(vehicles).set({
      data: { ...data, npc_viagem_ativa: { characterId, tripId, inicioMundoMs: mundoMs } },
      updatedAt: new Date(),
    }).where(eq(vehicles.id, vehicleId)).run();
  }

  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.transporte", detail: {
      npcId: characterId, resultado: "iniciado", modo: opcoes.modo,
      vehicleId, rideId, bookingId, mundoMs, inicioMundoMs, sequencia,
    }, createdAt: new Date(),
  }).run();
  return { ...opcoes, rideId, tripId, bookingId, inicioMundoMs };
}

/**
 * Move o motorista NPC junto com o passageiro, aresta a aresta. A chamada
 * ocorre na mesma transação/savepoint do tick; divergência de posição falha
 * fechada em vez de teleportar ou deixar o motorista executar outra rotina.
 */
export function moverMotoristaNpcComPassageiroNaTx(
  tx: Tx, campaignId: string, rideId: string, driverId: string,
  origemPlaceId: string, destinoPlaceId: string,
): boolean {
  const ride = tx.select().from(rideRequests).where(and(
    eq(rideRequests.id, rideId), eq(rideRequests.campaignId, campaignId),
  )).get();
  if (!ride || ride.motoristaCharacterId !== driverId
    || !["em_andamento", "concluida"].includes(ride.status)) return false;
  const motorista = tx.select({
    id: characters.id, currentPlaceId: characters.currentPlaceId,
    status: characters.status, isNpc: characters.isNpc,
  }).from(characters).where(and(
    eq(characters.id, driverId), eq(characters.campaignId, campaignId),
  )).get();
  if (!motorista || motorista.isNpc !== true
    || !["aprovada", "reaberta"].includes(motorista.status)
    || motorista.currentPlaceId !== origemPlaceId) return false;
  return tx.update(characters).set({
    currentPlaceId: destinoPlaceId, updatedAt: new Date(),
  }).where(and(
    eq(characters.id, driverId), eq(characters.campaignId, campaignId),
    eq(characters.currentPlaceId, origemPlaceId),
  )).run().changes === 1;
}

/** Revalida o recurso reservado em todo avanço, inclusive durante espera
 * pelo horário e durante o trajeto. Uma reserva não sobrevive a rota/serviço
 * removido nem a corrida cancelada por outro fluxo. */
export function transporteNpcValidoNaTx(
  tx: Tx, campaignId: string, characterId: string, viagem: {
    modoTransporte?: unknown;
    tripId?: unknown;
    vehicleId?: unknown;
    driverId?: unknown;
    rideId?: unknown;
    bookingId?: unknown;
    transitRouteId?: unknown;
    inicioMundoMs?: unknown;
    duracaoPorArestaMs?: unknown;
    destinoPlaceId?: unknown;
    placeIds?: unknown;
    passo?: unknown;
    kmEstimado?: unknown;
  },
): boolean {
  const modo = viagem.modoTransporte;
  if (typeof modo !== "string") return false;
  const tripId = typeof viagem.tripId === "string" ? viagem.tripId : null;
  const vehicleId = typeof viagem.vehicleId === "string" ? viagem.vehicleId : null;
  const vehicle = vehicleId ? tx.select().from(vehicles).where(and(
    eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
  )).get() : null;
  if (vehicleId) {
    const reserva = ((vehicle?.data ?? {}) as Record<string, unknown>).npc_viagem_ativa;
    if (!reserva || typeof reserva !== "object"
      || (reserva as { characterId?: unknown; tripId?: unknown }).characterId !== characterId
      || (reserva as { tripId?: unknown }).tripId !== tripId) return false;
  }
  if (modo === "transporte_publico") {
    const bookingId = typeof viagem.bookingId === "string" ? viagem.bookingId : null;
    const routeId = typeof viagem.transitRouteId === "string" ? viagem.transitRouteId : null;
    const start = typeof viagem.inicioMundoMs === "number" ? viagem.inicioMundoMs : null;
    const duration = Array.isArray(viagem.duracaoPorArestaMs)
      && viagem.duracaoPorArestaMs.length === 1
      && typeof viagem.duracaoPorArestaMs[0] === "number"
      ? viagem.duracaoPorArestaMs[0] : null;
    const destination = typeof viagem.destinoPlaceId === "string" ? viagem.destinoPlaceId : null;
    const origin = Array.isArray(viagem.placeIds) && typeof viagem.placeIds[0] === "string"
      ? viagem.placeIds[0] : null;
    if (!bookingId || !routeId || start === null || !duration || !origin || !destination || !tripId) return false;
    const route = tx.select().from(transitRoutes).where(and(
      eq(transitRoutes.id, routeId), eq(transitRoutes.campaignId, campaignId),
      eq(transitRoutes.origemPlaceId, origin), eq(transitRoutes.destinoPlaceId, destination),
    )).get();
    const durationAtual = (route?.dados as Record<string, unknown> | null)?.duracao_ms;
    if (!route || durationAtual !== duration || !Array.isArray(route.horariosMundoMs)
      || !route.horariosMundoMs.includes(start)) return false;
    const booking = tx.select().from(bookings).where(and(
      eq(bookings.id, bookingId), eq(bookings.campaignId, campaignId),
      eq(bookings.resourceType, "transit_route"), eq(bookings.resourceId, routeId),
      eq(bookings.customerType, "npc"), eq(bookings.customerId, characterId),
    )).get();
    const dadosReserva = (booking?.dados ?? {}) as Record<string, unknown>;
    return !!booking
      && ["confirmada", "em_curso", "realizada"].includes(booking.status)
      && booking.startMundoMs === start
      && booking.endMundoMs === start + duration
      && dadosReserva.tripId === tripId;
  }
  if (modo === "app_transporte") {
    const rideId = typeof viagem.rideId === "string" ? viagem.rideId : null;
    if (!rideId) return false;
    const ride = tx.select().from(rideRequests).where(and(
      eq(rideRequests.id, rideId), eq(rideRequests.campaignId, campaignId),
      eq(rideRequests.passageiroCharacterId, characterId),
    )).get();
    const driverId = typeof viagem.driverId === "string" ? viagem.driverId : null;
    const placeIds = Array.isArray(viagem.placeIds) ? viagem.placeIds : [];
    const passo = typeof viagem.passo === "number" && Number.isSafeInteger(viagem.passo) ? viagem.passo : 0;
    const localEsperado = typeof placeIds[passo] === "string" ? placeIds[passo] : null;
    const origemEsperada = typeof placeIds[0] === "string" ? placeIds[0] : null;
    const dadosCorrida = (ride?.data ?? {}) as Record<string, unknown>;
    if (!ride || ride.status !== "em_andamento" || ride.origemPlaceId !== origemEsperada
      || ride.destinoPlaceId !== viagem.destinoPlaceId
      || !driverId || ride.motoristaCharacterId !== driverId || !localEsperado
      || dadosCorrida.veiculo_id !== vehicleId || dadosCorrida.viagemId !== tripId) return false;
    const veiculo = vehicleId ? tx.select().from(vehicles).where(and(
      eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
    )).get() : null;
    if (!veiculo) return false;
    const dadosVeiculo = (veiculo.data ?? {}) as Record<string, unknown>;
    const proprietarioVeiculo = veiculo.ownerType === "personagem" ? veiculo.ownerId : veiculo.characterId;
    const custoVeiculo = dadosVeiculo.custo_por_km_cents;
    const tipoVeiculo = (veiculo.kind ?? "").trim().toLocaleLowerCase();
    const kmEstimado = typeof viagem.kmEstimado === "number" ? viagem.kmEstimado : null;
    if (proprietarioVeiculo !== driverId || veiculo.ownership === "compartilhado"
      || locatarioAtualNaTx(veiculo) !== null || locacaoVigenteNaTx(tx, campaignId, veiculo.id)
      || dadosVeiculo.estacionamento || (tipoVeiculo !== "carro" && tipoVeiculo !== "moto")
      || (custoVeiculo !== undefined && (typeof custoVeiculo !== "number"
        || !Number.isSafeInteger(custoVeiculo) || custoVeiculo < 0 || custoVeiculo > 0))
      || kmEstimado === null || !Number.isFinite(kmEstimado) || kmEstimado <= 0
      || fuelLevelNaTx(veiculo) < kmEstimado * consumoPorKmNaTx(veiculo)) return false;
    const plataforma = plataformaNaTx(tx, campaignId);
    if (typeof plataforma === "string" || plataforma.company.id !== ride.plataformaCompanyId) return false;

    // A corrida precisa conservar o vínculo ativo do motorista com a
    // plataforma, a ficha aprovada/viva e a presença física no ponto
    // esperado. Não depender apenas da lista de disponibilidade: ela é
    // usada também na seleção inicial e pode mudar entre os ticks.
    const motorista = tx.select().from(characters).where(and(
      eq(characters.id, driverId), eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
      inArray(characters.status, ["aprovada", "reaberta"]),
      eq(characters.currentPlaceId, localEsperado),
    )).get();
    if (!motorista || morteVigente((motorista.data ?? {}) as Record<string, unknown>) !== null) return false;
    const empregoMotorista = tx.select({ id: employments.id }).from(employments).where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.companyId, ride.plataformaCompanyId),
      eq(employments.characterId, driverId),
      eq(employments.status, "ativo"),
    )).limit(1).get();
    if (!empregoMotorista) return false;

    return motoristasNpcDisponiveisNaTx(
      tx, campaignId, ride.plataformaCompanyId, ride.id, characterId, localEsperado,
    ).some((candidato) => candidato.id === driverId);
  }
  if (modo === "caminhada") {
    const settings = campanhaDataNaTx(tx, campaignId);
    const transporte = settings.transporte !== null && typeof settings.transporte === "object"
      ? settings.transporte as Record<string, unknown> : {};
    return numeroPositivo(transporte.velocidade_caminhada_kmh) !== null
      && !vehicleId && !viagem.rideId && !viagem.bookingId;
  }
  if (modo === "bicicleta" || modo === "veiculo_proprio") {
    if (!vehicle || !vehicleId || viagem.rideId || viagem.bookingId) return false;
    const data = (vehicle.data ?? {}) as Record<string, unknown>;
    const proprietario = vehicle.ownerType === "personagem" ? vehicle.ownerId : vehicle.characterId;
    const custoPorKm = data.custo_por_km_cents;
    const kind = (vehicle.kind ?? "").trim().toLocaleLowerCase();
    const km = typeof viagem.kmEstimado === "number" && Number.isFinite(viagem.kmEstimado)
      && viagem.kmEstimado > 0 ? viagem.kmEstimado : null;
    if (proprietario !== characterId
      || (vehicle.ownerType != null && vehicle.ownerType !== "personagem")
      || vehicle.ownership === "compartilhado" || data.estacionamento
      || locatarioAtualNaTx(vehicle) !== null || locacaoVigenteNaTx(tx, campaignId, vehicle.id)
      || (custoPorKm !== undefined && (typeof custoPorKm !== "number"
        || !Number.isSafeInteger(custoPorKm) || custoPorKm < 0 || custoPorKm > 0))
      || km === null) return false;
    if (modo === "bicicleta") return kind === "bicicleta";
    return (kind === "carro" || kind === "moto")
      && fuelLevelNaTx(vehicle) >= km * consumoPorKmNaTx(vehicle);
  }
  // Frota compartilhada e veículos alugados não fazem parte do aceite
  // desta fatia: estado legado/corrompido não pode mantê-los em trânsito.
  return false;
}

export function concluirTransporteNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, tripId: string,
  modo: string, vehicleId: string | null, km: number, rideId: string | null,
  bookingId: string | null, mundoMs: number, sequencia: string,
): boolean {
  const vehicle = vehicleId ? tx.select().from(vehicles).where(and(
    eq(vehicles.id, vehicleId), eq(vehicles.campaignId, campaignId),
  )).get() : null;
  if (vehicleId) {
    const reserva = ((vehicle?.data ?? {}) as Record<string, unknown>).npc_viagem_ativa;
    if (!vehicle || !reserva || typeof reserva !== "object"
      || (reserva as { tripId?: unknown }).tripId !== tripId) return false;
  }

  const ride = rideId ? tx.select().from(rideRequests).where(and(
    eq(rideRequests.id, rideId), eq(rideRequests.campaignId, campaignId),
  )).get() : null;
  if (rideId && (!ride || ride.status !== "em_andamento"
    || ride.passageiroCharacterId !== characterId || ride.motoristaCharacterId === characterId)) return false;

  const booking = bookingId ? tx.select().from(bookings).where(and(
    eq(bookings.id, bookingId), eq(bookings.campaignId, campaignId),
    eq(bookings.resourceType, "transit_route"), eq(bookings.customerType, "npc"),
    eq(bookings.customerId, characterId),
  )).get() : null;
  if (bookingId && (!booking || !["confirmada", "em_curso", "realizada"].includes(booking.status))) return false;

  if (ride) {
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

  if (booking) {
    tx.update(bookings).set({ status: "realizada", updatedAt: new Date() })
      .where(eq(bookings.id, booking.id)).run();
  }
  if (vehicle) {
    if (modo !== "bicicleta") registrarConsumoViagemNaTx(tx, vehicle, km, tripId);
    const atuais = (tx.select({ data: vehicles.data }).from(vehicles)
      .where(eq(vehicles.id, vehicleId!)).get()?.data ?? {}) as Record<string, unknown>;
    const { npc_viagem_ativa: _reserva, ...resto } = atuais;
    tx.update(vehicles).set({ data: resto, updatedAt: new Date() }).where(eq(vehicles.id, vehicleId!)).run();
  }
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.transporte", detail: {
      npcId: characterId, resultado: "concluido", modo, vehicleId, rideId, bookingId, mundoMs, sequencia,
    }, createdAt: new Date(),
  }).run();
  return true;
}

export function cancelarTransporteNpcNaTx(
  tx: Tx, campaignId: string, characterId: string, tripId: string | null,
  modo: string | null, vehicleId: string | null, rideId: string | null,
  bookingId: string | null, mundoMs: number, motivo: string,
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
  if (bookingId) {
    const booking = tx.select().from(bookings).where(and(
      eq(bookings.id, bookingId), eq(bookings.campaignId, campaignId),
      eq(bookings.customerType, "npc"), eq(bookings.customerId, characterId),
    )).get();
    if (booking && booking.status !== "cancelada") {
      const reembolso = Math.max(0, Math.min(booking.pagoCentavos, booking.precoCentavos ?? 0));
      if (reembolso > 0 && booking.contaPagadoraId && booking.contaDestinoId) {
        const pagadora = tx.select().from(financialAccounts).where(and(
          eq(financialAccounts.id, booking.contaPagadoraId),
          eq(financialAccounts.campaignId, campaignId),
        )).get();
        const destino = tx.select().from(financialAccounts).where(and(
          eq(financialAccounts.id, booking.contaDestinoId),
          eq(financialAccounts.campaignId, campaignId),
        )).get();
        if (pagadora && destino) {
          const request = "npc-transit-cancel:" + booking.id;
          pernaFolha(tx, destino.id, campaignId, {
            kind: "estorno", amountCents: -reembolso, requestId: request + ":out",
            counterparty: pagadora.name,
          });
          pernaFolha(tx, pagadora.id, campaignId, {
            kind: "estorno", amountCents: reembolso, requestId: request + ":in",
            counterparty: destino.name,
          });
        }
      }
      tx.update(bookings).set({ status: "cancelada", updatedAt: new Date() })
        .where(eq(bookings.id, booking.id)).run();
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
      npcId: characterId, resultado: "cancelado", modo, vehicleId, rideId, bookingId, mundoMs, motivo,
    }, createdAt: new Date(),
  }).run();
}
