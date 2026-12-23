import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  emergencyCalls, fireHazards, fireIncidents, firePlaceProfiles, fireRouteProfiles,
  worldPlaces, worldRoutes,
} from "../db/schema.js";
import type { Tx } from "./folha.js";
import { HORA_MUNDO_MS } from "./fase-temporal-mundo.js";

type CallRow = typeof emergencyCalls.$inferSelect;
type IncidentRow = typeof fireIncidents.$inferSelect;
type HazardRow = typeof fireHazards.$inferSelect;
type HazardKind = "fogo" | "fumaca" | "calor" | "gases";

const MAX_INCIDENTS_PER_ADVANCE = 25;
const MAX_STEPS_PER_INCIDENT_PER_ADVANCE = 4;
const MAX_FIRE_FRONTS_PER_STEP = 32;
const MAX_ROUTES_PER_FRONT = 32;

function upsertHazardNaTx(
  tx: Tx,
  args: {
    campaignId: string;
    fireIncidentId: string;
    placeId: string;
    tipo: HazardKind;
    nivel: number;
    mundoMs: number;
  },
) {
  const nivel = Math.max(1, Math.min(5, Math.floor(args.nivel)));
  const existente = tx.select().from(fireHazards).where(and(
    eq(fireHazards.campaignId, args.campaignId),
    eq(fireHazards.fireIncidentId, args.fireIncidentId),
    eq(fireHazards.placeId, args.placeId),
    eq(fireHazards.tipo, args.tipo),
  )).get();

  if (existente) {
    tx.update(fireHazards).set({
      nivel: Math.max(existente.nivel, nivel),
      atualizadoMundoMs: args.mundoMs,
      updatedAt: new Date(),
    }).where(eq(fireHazards.id, existente.id)).run();
    return;
  }

  tx.insert(fireHazards).values({
    id: randomUUID(),
    campaignId: args.campaignId,
    fireIncidentId: args.fireIncidentId,
    placeId: args.placeId,
    tipo: args.tipo,
    nivel,
    primeiroMundoMs: args.mundoMs,
    atualizadoMundoMs: args.mundoMs,
    data: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  }).run();
}

/**
 * Cada chamado cria ou associa uma ocorrência física no mesmo local.
 * Chamadas simultâneas no mesmo foco compartilham a ocorrência, evitando
 * duplicar fogo só porque duas testemunhas telefonaram.
 */
export function criarIncendioReportadoNaTx(tx: Tx, call: CallRow, mundoMs: number): string {
  if (call.tipo !== "incendio") throw new Error("chamada_nao_e_incendio");

  const dadosCall = (call.data ?? {}) as Record<string, unknown>;
  const linkedId = typeof dadosCall.fire_incident_id === "string"
    ? dadosCall.fire_incident_id
    : null;
  if (linkedId) {
    const linked = tx.select({ id: fireIncidents.id }).from(fireIncidents).where(and(
      eq(fireIncidents.id, linkedId),
      eq(fireIncidents.campaignId, call.campaignId),
    )).get();
    if (linked) return linked.id;
  }

  const ativa = tx.select().from(fireIncidents).where(and(
    eq(fireIncidents.campaignId, call.campaignId),
    eq(fireIncidents.placeId, call.placeId),
    eq(fireIncidents.status, "ativo"),
  )).orderBy(asc(fireIncidents.inicioMundoMs), asc(fireIncidents.id)).limit(1).get();

  if (ativa) {
    const data = (ativa.data ?? {}) as Record<string, unknown>;
    const calls = Array.isArray(data.reportCallIds)
      ? data.reportCallIds.filter((x): x is string => typeof x === "string")
      : [ativa.emergencyCallId];
    const reportCallIds = [...new Set([...calls, call.id])];
    tx.update(fireIncidents).set({
      data: { ...data, reportCallIds },
      updatedAt: new Date(),
    }).where(eq(fireIncidents.id, ativa.id)).run();
    tx.update(emergencyCalls).set({
      data: { ...dadosCall, fire_incident_id: ativa.id },
      updatedAt: new Date(),
    }).where(eq(emergencyCalls.id, call.id)).run();
    return ativa.id;
  }

  const id = randomUUID();
  tx.insert(fireIncidents).values({
    id,
    campaignId: call.campaignId,
    emergencyCallId: call.id,
    placeId: call.placeId,
    status: "ativo",
    intensidade: 1,
    inicioMundoMs: mundoMs,
    ultimoTickMundoMs: mundoMs,
    fimMundoMs: null,
    data: { reportCallIds: [call.id], origem: "nao_confirmada", causa: "desconhecida" },
    createdAt: new Date(),
    updatedAt: new Date(),
  }).run();

  tx.insert(fireHazards).values({
    id: randomUUID(),
    campaignId: call.campaignId,
    fireIncidentId: id,
    placeId: call.placeId,
    tipo: "fogo",
    nivel: 1,
    primeiroMundoMs: mundoMs,
    atualizadoMundoMs: mundoMs,
    data: { origem: "foco_reportado" },
    createdAt: new Date(),
    updatedAt: new Date(),
  }).run();

  tx.update(emergencyCalls).set({
    data: { ...dadosCall, fire_incident_id: id },
    updatedAt: new Date(),
  }).where(eq(emergencyCalls.id, call.id)).run();

  return id;
}

export function definirEstadoIncendioNaTx(
  tx: Tx,
  call: CallRow,
  status: "ativo" | "contido" | "extinto" | "encerrado",
  mundoMs: number,
  motivo: string,
) {
  const dados = (call.data ?? {}) as Record<string, unknown>;
  const id = typeof dados.fire_incident_id === "string" ? dados.fire_incident_id : null;
  const incidente = id
    ? tx.select().from(fireIncidents).where(and(
        eq(fireIncidents.id, id),
        eq(fireIncidents.campaignId, call.campaignId),
      )).get()
    : tx.select().from(fireIncidents).where(and(
        eq(fireIncidents.campaignId, call.campaignId),
        eq(fireIncidents.emergencyCallId, call.id),
      )).get();
  if (!incidente) return;

  // Uma contenção/resolução administrativa posterior não reabre nem
  // rebaixa um incêndio que já foi efetivamente extinto por rescaldo.
  const statusFinal = incidente.status === "extinto" && status === "contido"
    ? "extinto" : status;
  const fimMundoMs = statusFinal === "extinto" || statusFinal === "encerrado"
    ? (incidente.fimMundoMs ?? mundoMs)
    : null;
  const data = (incidente.data ?? {}) as Record<string, unknown>;
  tx.update(fireIncidents).set({
    status: statusFinal,
    fimMundoMs,
    data: {
      ...data,
      ultimaTransicao: { status: statusFinal, mundoMs, motivo },
    },
    updatedAt: new Date(),
  }).where(eq(fireIncidents.id, incidente.id)).run();
}

function perfilLugarNaTx(tx: Tx, campaignId: string, placeId: string) {
  return tx.select().from(firePlaceProfiles).where(and(
    eq(firePlaceProfiles.campaignId, campaignId),
    eq(firePlaceProfiles.placeId, placeId),
  )).get();
}

function rotasConfiguradasNaTx(tx: Tx, campaignId: string, placeId: string) {
  const saidas = tx.select({
    rota: worldRoutes,
    perfil: fireRouteProfiles,
    destinoPlaceId: worldRoutes.destinoPlaceId,
  }).from(worldRoutes).innerJoin(fireRouteProfiles, eq(fireRouteProfiles.routeId, worldRoutes.id))
    .where(and(
      eq(worldRoutes.campaignId, campaignId),
      eq(worldRoutes.origemPlaceId, placeId),
      eq(worldRoutes.arquivado, false),
      inArray(worldRoutes.sentido, ["bidirecional", "origem_para_destino"]),
      eq(fireRouteProfiles.campaignId, campaignId),
    )).orderBy(asc(worldRoutes.id)).limit(MAX_ROUTES_PER_FRONT + 1).all();

  const entradas = tx.select({
    rota: worldRoutes,
    perfil: fireRouteProfiles,
    destinoPlaceId: worldRoutes.origemPlaceId,
  }).from(worldRoutes).innerJoin(fireRouteProfiles, eq(fireRouteProfiles.routeId, worldRoutes.id))
    .where(and(
      eq(worldRoutes.campaignId, campaignId),
      eq(worldRoutes.destinoPlaceId, placeId),
      eq(worldRoutes.arquivado, false),
      inArray(worldRoutes.sentido, ["bidirecional", "destino_para_origem"]),
      eq(fireRouteProfiles.campaignId, campaignId),
    )).orderBy(asc(worldRoutes.id)).limit(MAX_ROUTES_PER_FRONT + 1).all();

  const porId = new Map<string, (typeof saidas)[number]>();
  for (const rota of [...saidas, ...entradas]) porId.set(rota.rota.id, rota);
  if (porId.size > MAX_ROUTES_PER_FRONT) return null;
  return [...porId.values()].sort((a, b) => a.rota.id.localeCompare(b.rota.id));
}

function propagarNivel(sourceLevel: number, transmission: number): number {
  return Math.floor((sourceLevel * transmission) / 100);
}

function processarFrenteNaTx(
  tx: Tx,
  incidente: IncidentRow,
  frente: HazardRow,
  mundoMs: number,
) {
  const perfilOrigem = perfilLugarNaTx(tx, incidente.campaignId, frente.placeId);
  if (!perfilOrigem && frente.tipo === "fogo") {
    tx.update(fireHazards).set({
      atualizadoMundoMs: mundoMs,
      updatedAt: new Date(),
    }).where(eq(fireHazards.id, frente.id)).run();
    return;
  }

  // Geração local de fumaça/calor/gases acontece somente na frente de fogo
  // e usa o perfil configurado do local. Riscos já gerados propagam em
  // horas seguintes sem exigir novo perfil no local intermediário.
  if (frente.tipo === "fogo" && perfilOrigem) {
    const proporcoes: Array<{ tipo: HazardKind; geracao: number }> = [
      { tipo: "fumaca", geracao: perfilOrigem.geracaoFumaca },
      { tipo: "calor", geracao: perfilOrigem.geracaoCalor },
      { tipo: "gases", geracao: perfilOrigem.geracaoGases },
    ];
    for (const risco of proporcoes) {
      if (risco.geracao <= 0) continue;
      const nivel = Math.ceil((risco.geracao * frente.nivel) / 5);
      upsertHazardNaTx(tx, {
        campaignId: incidente.campaignId,
        fireIncidentId: incidente.id,
        placeId: frente.placeId,
        tipo: risco.tipo,
        nivel,
        mundoMs,
      });
    }
  }

  const rotas = rotasConfiguradasNaTx(tx, incidente.campaignId, frente.placeId);
  if (rotas) {
    for (const conexao of rotas) {
      const destinoId = conexao.destinoPlaceId;
      const destino = tx.select({ id: worldPlaces.id, arquivado: worldPlaces.arquivado })
        .from(worldPlaces).where(and(
          eq(worldPlaces.id, destinoId),
          eq(worldPlaces.campaignId, incidente.campaignId),
        )).get();
      if (!destino || destino.arquivado) continue;

      const perfilRota = conexao.perfil;
      const perfilDestino = perfilLugarNaTx(tx, incidente.campaignId, destinoId);

      const transmitir = (
        transmissao: number,
        destinoKind: HazardKind,
      ) => {
        if (transmissao <= 0) return;
        const level = propagarNivel(frente.nivel, transmissao);
        if (level < 1) return;
        if (destinoKind === "fogo") {
          if (!perfilDestino || perfilDestino.cargaCombustivel <= 0) return;
          const ajustado = Math.floor(
            (level * perfilDestino.cargaCombustivel * (100 - perfilDestino.resistenciaIgnicao)) / 10000,
          );
          if (ajustado < 1) return;
          upsertHazardNaTx(tx, {
            campaignId: incidente.campaignId,
            fireIncidentId: incidente.id,
            placeId: destinoId,
            tipo: "fogo",
            nivel: ajustado,
            mundoMs,
          });
          return;
        }
        upsertHazardNaTx(tx, {
          campaignId: incidente.campaignId,
          fireIncidentId: incidente.id,
          placeId: destinoId,
          tipo: destinoKind,
          nivel: level,
          mundoMs,
        });
      };

      if (frente.tipo === "fogo") {
        transmitir(perfilRota.propagacaoFogo, "fogo");
      } else if (frente.tipo === "fumaca") {
        transmitir(perfilRota.propagacaoFumaca, "fumaca");
      } else if (frente.tipo === "calor") {
        transmitir(perfilRota.propagacaoCalor, "calor");
      } else if (frente.tipo === "gases") {
        transmitir(perfilRota.propagacaoGases, "gases");
      }
    }
  }

  tx.update(fireHazards).set({
    atualizadoMundoMs: mundoMs,
    updatedAt: new Date(),
  }).where(eq(fireHazards.id, frente.id)).run();
}

function simularPassoNaTx(tx: Tx, incidente: IncidentRow, mundoMs: number) {
  const frentes = tx.select().from(fireHazards).where(and(
    eq(fireHazards.campaignId, incidente.campaignId),
    eq(fireHazards.fireIncidentId, incidente.id),
    inArray(fireHazards.tipo, ["fogo", "fumaca", "calor", "gases"]),
  )).orderBy(asc(fireHazards.atualizadoMundoMs), asc(fireHazards.id))
    .limit(MAX_FIRE_FRONTS_PER_STEP).all();
  for (const frente of frentes) processarFrenteNaTx(tx, incidente, frente, mundoMs);

  tx.update(fireIncidents).set({
    ultimoTickMundoMs: mundoMs,
    updatedAt: new Date(),
  }).where(and(
    eq(fireIncidents.id, incidente.id),
    eq(fireIncidents.status, "ativo"),
  )).run();
}

/**
 * Propagação determinística por hora de mundo. Só atravessa world_routes
 * não arquivadas que tenham fire_route_profiles explícitos. O destino só
 * pega fogo se possuir perfil com combustível e resistência configurados.
 * Cada avanço processa até 25 incidentes, 4 horas por incidente e 32 frentes
 * por hora; o backlog fica persistido para avanços seguintes.
 */
export function materializarIncendiosNaTx(tx: Tx, campaignId: string, mundoMs: number) {
  const incidentes = tx.select().from(fireIncidents).where(and(
    eq(fireIncidents.campaignId, campaignId),
    eq(fireIncidents.status, "ativo"),
  )).orderBy(asc(fireIncidents.ultimoTickMundoMs), asc(fireIncidents.id))
    .limit(MAX_INCIDENTS_PER_ADVANCE).all();

  for (const incidente of incidentes) {
    let atual = incidente;
    let passos = 0;
    while (mundoMs - atual.ultimoTickMundoMs >= HORA_MUNDO_MS &&
           passos < MAX_STEPS_PER_INCIDENT_PER_ADVANCE) {
      const proximoMs = atual.ultimoTickMundoMs + HORA_MUNDO_MS;
      simularPassoNaTx(tx, atual, proximoMs);
      atual = { ...atual, ultimoTickMundoMs: proximoMs };
      passos++;
    }
  }
}

/** Leitura administrativa em um incidente, com riscos agregados por lugar. */
export function riscosIncendioNaTx(tx: Tx, campaignId: string, incidentId: string) {
  const incidente = tx.select().from(fireIncidents).where(and(
    eq(fireIncidents.id, incidentId),
    eq(fireIncidents.campaignId, campaignId),
  )).get();
  if (!incidente) return null;
  const riscos = tx.select().from(fireHazards).where(and(
    eq(fireHazards.campaignId, campaignId),
    eq(fireHazards.fireIncidentId, incidente.id),
  )).orderBy(asc(fireHazards.placeId), asc(fireHazards.tipo)).all();
  return { incidente, riscos };
}
