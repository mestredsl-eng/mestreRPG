// Motor de simulação orçamentada de NPCs — N-VIVO-1/N-VIVO-2 (#522).
//
// Cada avanço processa uma fatia keyset. N-VIVO-2 reutiliza NEC-F1 para
// consumir necessidades reais do inventário e registra sono na residência.
// Emprego/folha pertencem à #552; deslocamento depende do grafo explícito
// e de um serviço NAV interno autorizado após #554.
//
// Invariantes do contrato:
//  - nunca "todos a cada tick", nunca timer/setInterval — só dentro da
//    tx do avanço de mundo (congelamento natural: pausa/servidor
//    desligado não processa, sem catch-up);
//  - falha de um NPC grava `ultimoErroSimulacao` no cursor e segue —
//    nunca rollback do relógio;
//  - NPC sem `currentPlaceId` pode consumir comida/bebida do próprio
//    inventário, mas nunca usa saneamento, dorme ou se desloca sem local;
//  - idempotência por `__simulacao.mundoMs === mundoMs` do avanço;
//  - morto (epoch `__morte` vigente) e status não-ativo nunca entram
//    na fila;
//  - `__simulacao` é chave interna server-managed — não projetada.
import crypto from "node:crypto";
import { and, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import {
  auditLogs, campaigns, characters, employments, properties, rideRequests, worldPlaces, memberships,
  orgMembers, incidents, emergencyCalls, publicPoliceDispatches,
  publicPoliceDispatchMembers, publicPoliceDispatchResources,
} from "../db/schema.js";
import { horaMundo } from "./fase-temporal-mundo.js";
import { morteVigente } from "./morte.js";
import { lerEstadoVampiro } from "./vampiros.js";
import {
  interagirNpcComNoticiaMemorizadaNaTx,
  lerNoticiasPublicasNpcNaTx,
  deveConsumirCooldownInteracaoInternetNpc,
  NPC_INTERNET_INTERACAO_INTERVALO_MUNDO_MS,
  type CursorNoticiasNpc,
} from "./npc-internet.js";
import { denunciarOcorrenciaPresenciadaNpcNaTx } from "./denuncias-npc.js";
import { trabalhosAtivosNpcNaTx, type TrabalhoAtivoNpc } from "./npc-trabalho.js";
import { buscarCaminhoNaTx, caminhoAprovadoValidoNaTx } from "./caminhos.js";
import { lojaAbertaEmMundo } from "./estoque-lojas.js";
import { selecionarTransporteNpcNaTx, iniciarTransporteNpcNaTx, concluirTransporteNpcNaTx, cancelarTransporteNpcNaTx, moverMotoristaNpcComPassageiroNaTx, transporteNpcValidoNaTx } from "./npc-transporte.js";
import { DIA_MUNDO_MS, mandatoVigenteSql } from "./relogio-mundo.js";
import { jurisdicaoPolicialAbrangeNaTx } from "./pol2-escala.js";
import { recursosDespachoPolicialValidosNaTx } from "./pol2-despacho.js";
import {
  faixaDeNecessidade,
  materializarNecessidadesPersonagemNaTx,
  primeiroItemCompativelComNecessidadeNaTx,
  NecessidadeErro,
  satisfazerNecessidadeNaTx,
  lugarPermiteSanitarioNaTx,
  type MedidoresNecessidade,
} from "./necessidades.js";
import type { Tx } from "./titularidade.js";

export const NPC_SIM_BUDGET_PADRAO = 32;
export const NPC_SIM_BUDGET_MIN = 1;
export const NPC_SIM_BUDGET_MAX = 256;
export const NPC_INTERNET_INTERVALO_MUNDO_MS = 6 * 60 * 60 * 1000;

const CHAVE_BUDGET = "npcSimBudget";
const CHAVE_CURSOR = "npcSimulacao";

/** Status de personagem que participa da simulação — mesmo critério
 *  de "ativo" de npc-visibility (aprovada|reaberta). */
const STATUS_SIMULACAO = ["aprovada", "reaberta"] as const;

export interface CursorSimulacaoNpc {
  cursorCharacterId: string | null;
  processadosNoAvanco: number;
  ultimoAvancoEm: number | null; // mundoMs do último avanço processado
  ultimoErroSimulacao?: string | null;
}

export interface TelemetriaSimulacaoNpc {
  processados: number;
  pulados: number;
  erros: number;
  /** Linhas de characters efetivamente LIDAS do SQLite neste avanço
   *  (keyset LIMIT) — prova do teto de leitura do contrato. */
  candidatosLidos: number;
  duracaoMs: number;
}

function objetoOuVazio(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown> : {};
}

/** Budget por avanço: `settings.npcSimBudget`, default 32, clamp
 *  [1,256]. Inválido/ausente ⇒ default (nunca quebra o avanço). */
export function lerNpcSimBudget(settings: unknown): number {
  const bruto = objetoOuVazio(settings)[CHAVE_BUDGET];
  if (typeof bruto !== "number" || !Number.isFinite(bruto)) return NPC_SIM_BUDGET_PADRAO;
  return Math.min(NPC_SIM_BUDGET_MAX, Math.max(NPC_SIM_BUDGET_MIN, Math.floor(bruto)));
}

export function lerCursorSimulacaoNpc(settings: unknown): CursorSimulacaoNpc {
  const bruto = objetoOuVazio(settings)[CHAVE_CURSOR];
  const o = objetoOuVazio(bruto);
  return {
    cursorCharacterId: typeof o.cursorCharacterId === "string" ? o.cursorCharacterId : null,
    processadosNoAvanco: typeof o.processadosNoAvanco === "number" ? o.processadosNoAvanco : 0,
    ultimoAvancoEm: typeof o.ultimoAvancoEm === "number" ? o.ultimoAvancoEm : null,
    ultimoErroSimulacao: typeof o.ultimoErroSimulacao === "string" ? o.ultimoErroSimulacao : null,
  };
}

export function salvarCursorSimulacaoNpc(
  settings: unknown,
  cursor: CursorSimulacaoNpc,
): Record<string, unknown> {
  return { ...objetoOuVazio(settings), [CHAVE_CURSOR]: cursor };
}

/** sequencia = hash estável do mundoMs — mesmo instante de mundo gera
 *  a mesma sequência em qualquer campanha/NPC (detecção de
 *  reprocessamento e auditoria de lote). */
function sequenciaDoAvanco(mundoMs: number): string {
  return crypto.createHash("sha256").update(`npc-sim:${mundoMs}`).digest("hex").slice(0, 16);
}

function dadosPersonagem(data: unknown): Record<string, unknown> {
  return objetoOuVazio(data);
}

interface SimulacaoGravada {
  mundoMs?: unknown;
  motivo?: unknown;
  acao?: unknown;
  localId?: unknown;
  desdeMundoMs?: unknown;
  ultimaLeituraInternetMundoMs?: unknown;
  cursorNoticiasInternet?: unknown;
  cursorBuscaSanitaria?: unknown;
  ultimaInteracaoInternetMundoMs?: unknown;
}

/** NEC-F1: ações reais de sobrevivência e estados de repouso.
 *  N-VIVO-4 adiciona viajar/trabalhar — sempre via NAV/emprego canônicos. */
export type AcaoNpcSimulada = "comer" | "beber" | "sanitario" | "dormir" | "em_casa" | "ocioso" | "viajar" | "trabalhar" | "denunciar";
export type TipoNecessidadeNpc = "comer" | "beber" | "sanitario";

export interface ContextoAtividadeNpc {
  horaMundo: number;
  naResidencia: boolean;
}

export interface ResultadoAtividadeNpc {
  acao: AcaoNpcSimulada;
  motivo: string;
}

/** Decisão determinística: não inventa jornada, rota ou expediente. */
export function escolherAtividadeNpc(contexto: ContextoAtividadeNpc): ResultadoAtividadeNpc {
  if (contexto.naResidencia) {
    const noite = contexto.horaMundo >= 20 || contexto.horaMundo < 6;
    return noite
      ? { acao: "dormir", motivo: "residencia_no_periodo_noturno" }
      : { acao: "em_casa", motivo: "na_residencia_no_periodo_diurno" };
  }
  return { acao: "ocioso", motivo: "sem_rotina_local_elegivel" };
}

/** Ordena somente necessidades em faixa crítica/colapso.
 *  Maior urgência primeiro; empate determinístico: fome, hidratação, sanitário. */
export function ordenarNecessidadesCriticasNpc(medidores: MedidoresNecessidade): TipoNecessidadeNpc[] {
  return [
    { tipo: "comer" as const, valor: medidores.fome, ordem: 0 },
    { tipo: "beber" as const, valor: medidores.hidratacao, ordem: 1 },
    { tipo: "sanitario" as const, valor: medidores.sanitario, ordem: 2 },
  ].filter(({ valor }) => {
    if (!Number.isFinite(valor)) return false;
    const faixa = faixaDeNecessidade(valor);
    return faixa === "critico" || faixa === "colapso";
  })
    .sort((a, b) => b.valor - a.valor || a.ordem - b.ordem)
    .map((n) => n.tipo);
}
/** Fator de página keyset: cada SELECT lê até budget×FATOR candidatos
 *  (ou TETO absoluto). O budget limita AÇÕES gravadas; este teto
 *  limita LEITURAS — auditoria Dono 7507189136: sem varredura O(N)
 *  por avanço, mesmo com população grande ou muitos mortos. */
const FATOR_PAGINA_CANDIDATOS = 4;
const TETO_CANDIDATOS_AVANCO = 512;
// Uma única busca sanitária não pode disparar BFSs ilimitados. O orçamento
// é compartilhado por todos os NPCs do avanço e o cursor persiste no NPC.
const LIMITE_TENTATIVAS_SANITARIO_POR_AVANCO = 64;

interface CandidatoNpc {
  id: string;
  status: string;
  data: unknown;
  templateVersionId: string | null;
  currentPlaceId: string | null;
  residencePropertyId: string | null;
}

interface ContextosAtividadeNpcNaTx {
  residenciaPersonagens: Set<string>;
  residenciaPlacePorPersonagem: Map<string, string>;
}

/** Resolve o destino residencial canônico no mesmo território/campanha. */
function contextosAtividadeNpcNaTx(
  tx: Tx,
  campaignId: string,
  candidatos: CandidatoNpc[],
): ContextosAtividadeNpcNaTx {
  const idsResidencias = [...new Set(candidatos.flatMap((p) => p.residencePropertyId ? [p.residencePropertyId] : []))];
  const propriedades = idsResidencias.length
    ? tx.select({ id: properties.id, worldPlaceId: properties.worldPlaceId })
        .from(properties)
        .innerJoin(worldPlaces, and(
          eq(properties.worldPlaceId, worldPlaces.id),
          eq(worldPlaces.campaignId, campaignId),
          eq(worldPlaces.arquivado, false),
        ))
        .where(and(
          eq(properties.campaignId, campaignId),
          inArray(properties.id, idsResidencias),
        )).all()
    : [];
  const propriedadePorId = new Map(propriedades.map((p) => [p.id, p]));
  const residenciaPersonagens = new Set<string>();
  const residenciaPlacePorPersonagem = new Map<string, string>();
  for (const p of candidatos) {
    if (!p.residencePropertyId) continue;
    const placeId = propriedadePorId.get(p.residencePropertyId)?.worldPlaceId;
    if (!placeId) continue;
    residenciaPlacePorPersonagem.set(p.id, placeId);
    if (p.currentPlaceId === placeId) residenciaPersonagens.add(p.id);
  }
  return { residenciaPersonagens, residenciaPlacePorPersonagem };
}

// ---------- N-VIVO-4 (#522, contrato Dono 7668195244 + TG 7677934959) ----------
// Jornada até o trabalho pelo grafo canônico (`world_routes` via
// `buscarCaminhoNaTx`): estado persistido em `data.__viagem`, progresso
// por tempo de mundo (nunca teleporte — `currentPlaceId` só avança por
// aresta validada), revalidação de vínculo+rota a cada tick, chegada ⇒
// `currentPlaceId` = destino + jornada auditada (folha/ledger intactos).

/**
 * WorldRoutes define conectividade, não distância nem ETA. Uma viagem só
 * pode passar de pendente para em_transito quando uma modalidade real
 * persistir um ETA canônico por aresta; nunca inferir minutos por aresta.
 */

interface ViagemGravada {
  status?: unknown;
  employmentId?: unknown;
  finalidade?: unknown;
  propertyId?: unknown;
  destinoPlaceId?: unknown;
  placeIds?: unknown;
  routeIds?: unknown;
  passo?: unknown;
  inicioMundoMs?: unknown;
  duracaoPorArestaMs?: unknown;
  modoTransporte?: unknown;
  vehicleId?: unknown;
  driverId?: unknown;
  rideId?: unknown;
  tripId?: unknown;
  bookingId?: unknown;
  transitRouteId?: unknown;
  kmEstimado?: unknown;
  motivo?: unknown;
  policeDispatchId?: unknown;
  transportesPermitidos?: unknown;
  vehicleIds?: unknown;
}

function idsStringArray(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((x) => typeof x === "string" && x.length > 0)
    ? v as string[] : null;
}

interface ResultadoViagem {
  dados: Record<string, unknown>;
  placeId: string | null;
  /** evento de atividade deste tick (viajar em trânsito) ou null
   *  quando a viagem não se aplica / acabou de chegar (decisão segue). */
  evento: { acao: AcaoNpcSimulada; motivo: string } | null;
}

/** Revalida despacho policial, membro, fonte, mandato e jurisdição na mesma tx do tick. */
function despachoPolicialValidoNaTx(
  tx: Tx, campaignId: string, characterId: string, viagem: ViagemGravada, mundoMs: number,
): { dispatchId: string; memberId: string } | null {
  if (typeof viagem.policeDispatchId !== "string") return null;
  const [dispatch] = tx.select().from(publicPoliceDispatches).where(and(
    eq(publicPoliceDispatches.id, viagem.policeDispatchId),
    eq(publicPoliceDispatches.campaignId, campaignId),
    inArray(publicPoliceDispatches.status, ["despachado", "em_transito"]),
  )).limit(1).all();
  if (!dispatch || !dispatch.organId || dispatch.placeId !== viagem.destinoPlaceId) return null;
  const [membro] = tx.select().from(publicPoliceDispatchMembers).where(and(
    eq(publicPoliceDispatchMembers.campaignId, campaignId),
    eq(publicPoliceDispatchMembers.dispatchId, dispatch.id),
    eq(publicPoliceDispatchMembers.characterId, characterId),
    inArray(publicPoliceDispatchMembers.status, ["reservado", "em_transito", "em_cena"]),
  )).limit(1).all();
  if (!membro) return null;

  // Revalida não só a existência: o ativo precisa continuar disponível,
  // associado a um membro da equipe deste despacho e titularizado por ele.
  if (!recursosDespachoPolicialValidosNaTx(tx, campaignId, dispatch.id, dispatch.organId, mundoMs)) return null;

  const [orgMember] = tx.select({
    id: orgMembers.id, status: orgMembers.status, membershipId: orgMembers.membershipId,
    characterMembershipId: characters.membershipId, characterStatus: characters.status,
    isNpc: characters.isNpc, data: characters.data, campaignId: characters.campaignId,
    territoryId: worldPlaces.territoryId,
    membershipStatus: memberships.status, membershipCampaignId: memberships.campaignId,
  }).from(orgMembers)
    .innerJoin(characters, and(
      eq(orgMembers.characterId, characters.id), eq(orgMembers.campaignId, characters.campaignId),
    ))
    .innerJoin(worldPlaces, and(
      eq(worldPlaces.id, dispatch.placeId), eq(worldPlaces.campaignId, dispatch.campaignId),
    ))
    .leftJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(orgMembers.id, membro.orgMemberId),
      eq(orgMembers.organId, dispatch.organId),
      eq(orgMembers.campaignId, campaignId),
    )).limit(1).all();
  if (!orgMember || orgMember.status !== "ativo" || !orgMember.isNpc
    || (orgMember.characterStatus !== "aprovada" && orgMember.characterStatus !== "reaberta")
    || morteVigente(objetoOuVazio(orgMember.data))
    || (orgMember.membershipId !== null && (
      orgMember.membershipId !== orgMember.characterMembershipId
      || orgMember.membershipStatus !== "ativo"
      || orgMember.membershipCampaignId !== campaignId
    ))
    || !jurisdicaoPolicialAbrangeNaTx(tx, campaignId, dispatch.organId, orgMember.territoryId)) {
    return null;
  }
  if (dispatch.sourceType === "incidente") {
    const [fonte] = tx.select({ status: incidents.status }).from(incidents).where(and(
      eq(incidents.id, dispatch.sourceId), eq(incidents.campaignId, campaignId),
    )).limit(1).all();
    if (!fonte || !["reportado", "em_atuacao"].includes(fonte.status)) return null;
  } else if (dispatch.sourceType === "emergencia") {
    const [fonte] = tx.select({ status: emergencyCalls.status }).from(emergencyCalls).where(and(
      eq(emergencyCalls.id, dispatch.sourceId), eq(emergencyCalls.campaignId, campaignId),
    )).limit(1).all();
    if (!fonte || !["aberto", "despachado", "em_campo"].includes(fonte.status)) return null;
  } else return null;
  const [mandato] = tx.select({ id: orgMembers.id }).from(orgMembers).where(and(
    eq(orgMembers.id, orgMember.id), mandatoVigenteSql(mundoMs),
  )).limit(1).all();
  return mandato ? { dispatchId: dispatch.id, memberId: membro.id } : null;
}

/** Uma invalidação policial cancela a viagem e libera as reservas uma única vez. */
function cancelarReservaDespachoPolicialNaTx(
  tx: Tx, campaignId: string, dispatchId: string, memberId: string, motivo: string, mundoMs: number,
): void {
  tx.update(publicPoliceDispatchMembers).set({ status: "cancelado", updatedAt: new Date() })
    .where(and(
      eq(publicPoliceDispatchMembers.dispatchId, dispatchId),
      eq(publicPoliceDispatchMembers.campaignId, campaignId),
      inArray(publicPoliceDispatchMembers.status, ["reservado", "em_transito", "em_cena"]),
    )).run();
  tx.update(publicPoliceDispatchResources).set({ status: "cancelado", updatedAt: new Date() })
    .where(and(
      eq(publicPoliceDispatchResources.dispatchId, dispatchId),
      eq(publicPoliceDispatchResources.campaignId, campaignId),
      eq(publicPoliceDispatchResources.status, "reservado"),
    )).run();
  tx.update(publicPoliceDispatches).set({
    status: "cancelado", motivoPendente: motivo, updatedAt: new Date(),
    data: { ...(tx.select({ data: publicPoliceDispatches.data }).from(publicPoliceDispatches)
      .where(eq(publicPoliceDispatches.id, dispatchId)).get()?.data as Record<string, unknown> ?? {}),
      canceladoMundoMs: mundoMs, motivoCancelamento: motivo },
  }).where(and(
    eq(publicPoliceDispatches.id, dispatchId),
    inArray(publicPoliceDispatches.status, ["despachado", "em_transito", "em_cena"]),
  )).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "policia.despacho_cancelado",
    detail: { dispatchId, memberId, motivo, mundoMs }, createdAt: new Date(),
  }).run();
}

/** Grava cancelamento auditado de uma viagem em `data.__viagem`. */
function cancelarViagemNaTx(
  tx: Tx, campaignId: string, characterId: string,
  dados: Record<string, unknown>, viagem: ViagemGravada,
  motivo: string, mundoMs: number, sequencia: string,
): void {
  cancelarTransporteNpcNaTx(
    tx, campaignId, characterId,
    typeof viagem.tripId === "string" ? viagem.tripId : null,
    typeof viagem.modoTransporte === "string" ? viagem.modoTransporte : null,
    typeof viagem.vehicleId === "string" ? viagem.vehicleId : null,
    typeof viagem.rideId === "string" ? viagem.rideId : null,
    typeof viagem.bookingId === "string" ? viagem.bookingId : null,
    mundoMs, motivo,
  );
  const novosDados = {
    ...dados,
    __viagem: {
      status: "cancelada", motivo, mundoMs,
      employmentId: viagem.employmentId ?? null,
      finalidade: viagem.finalidade ?? (viagem.employmentId ? "trabalho" : null),
      propertyId: viagem.propertyId ?? null,
      destinoPlaceId: viagem.destinoPlaceId ?? null,
    },
  };
  tx.update(characters).set({ data: novosDados, updatedAt: new Date() })
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.viagem",
    detail: {
      npcId: characterId, resultado: "cancelada", motivo, mundoMs, sequencia,
      employmentId: viagem.employmentId ?? null,
      finalidade: viagem.finalidade ?? (viagem.employmentId ? "trabalho" : null),
      propertyId: viagem.propertyId ?? null,
      destinoPlaceId: viagem.destinoPlaceId ?? null,
    },
    createdAt: new Date(),
  }).run();
}

/** Processa a viagem em trânsito do NPC neste tick: revalida vínculo e
 *  snapshot de rota, avança o passo por tempo de mundo e só então move
 *  `currentPlaceId` aresta a aresta. Chegada ⇒ status concluida e o
 *  caller segue para a decisão de atividade (trabalho) no mesmo tick. */
function aplicarViagemTrabalhoNaTx(
  tx: Tx, campaignId: string, characterId: string,
  dados: Record<string, unknown>, mundoMs: number, placeIdAtual: string | null,
  sequencia: string, residencePropertyId: string | null,
): ResultadoViagem | null {
  const bruta = dados.__viagem;
  if (!bruta || typeof bruta !== "object" || Array.isArray(bruta)) return null;
  let v = bruta as ViagemGravada;
  if (v.status !== "em_transito" && v.status !== "pendente") return null;
  let pendente = v.status === "pendente";
  const placeIds = idsStringArray(v.placeIds);
  const routeIds = idsStringArray(v.routeIds);
  const passo = typeof v.passo === "number" && Number.isSafeInteger(v.passo) ? v.passo : 0;
  let inicio = typeof v.inicioMundoMs === "number" && Number.isSafeInteger(v.inicioMundoMs) ? v.inicioMundoMs : null;
  const employmentId = typeof v.employmentId === "string" ? v.employmentId : null;
  const finalidade = v.finalidade === "residencia" || v.finalidade === "sanitario" || v.finalidade === "policial"
    ? v.finalidade : (employmentId ? "trabalho" : null);
  const propertyId = typeof v.propertyId === "string" ? v.propertyId : null;
  const destino = typeof v.destinoPlaceId === "string" ? v.destinoPlaceId : null;
  const cancelar = (motivo: string): ResultadoViagem => {
    cancelarViagemNaTx(tx, campaignId, characterId, dados, v, motivo, mundoMs, sequencia);
    if (finalidade === "policial" && typeof v.policeDispatchId === "string") {
      const [membroReserva] = tx.select({ id: publicPoliceDispatchMembers.id })
        .from(publicPoliceDispatchMembers).where(and(
          eq(publicPoliceDispatchMembers.dispatchId, v.policeDispatchId),
          eq(publicPoliceDispatchMembers.characterId, characterId),
          inArray(publicPoliceDispatchMembers.status, ["reservado", "em_transito", "em_cena"]),
        )).limit(1).all();
      if (membroReserva) cancelarReservaDespachoPolicialNaTx(
        tx, campaignId, v.policeDispatchId, membroReserva.id, motivo, mundoMs,
      );
    }
    const [fresh] = tx.select({ data: characters.data }).from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).limit(1).all();
    // Não iniciar outro modo de transporte nem consumir necessidades
    // no mesmo tick em que um recurso da viagem foi invalidado. A nova
    // seleção/fallback fica para o próximo avanço do mundo.
    return {
      dados: dadosPersonagem(fresh?.data ?? dados),
      placeId: placeIdAtual,
      evento: { acao: "ocioso", motivo: "viagem_cancelada_replanejamento_no_proximo_avanco" },
    };
  };
  if (!finalidade || !destino || !placeIds || !routeIds || (!pendente && inicio === null)
      || placeIds.length < 2 || routeIds.length !== placeIds.length - 1
      || placeIds[passo] !== placeIdAtual || placeIds.at(-1) !== destino || passo < 0 || passo > routeIds.length) {
    return cancelar("viagem_invalida");
  }
  let membroDespacho: { dispatchId: string; memberId: string } | null = null;
  if (finalidade === "policial") {
    membroDespacho = despachoPolicialValidoNaTx(tx, campaignId, characterId, v, mundoMs);
    if (!membroDespacho) return cancelar("autorizacao_ou_ocorrencia_policial_invalidada");
  }
  if (finalidade === "trabalho") {
    if (!employmentId) return cancelar("viagem_invalida");
    const [emp] = tx.select({ id: employments.id }).from(employments).where(and(
      eq(employments.id, employmentId), eq(employments.characterId, characterId),
      eq(employments.campaignId, campaignId), eq(employments.status, "ativo"),
    )).limit(1).all();
    if (!emp) return cancelar("vinculo_encerado");
  } else if (finalidade === "residencia") {
    if (!propertyId || propertyId !== residencePropertyId) return cancelar("vinculo_residencial_removido");
    const [prop] = tx.select({ worldPlaceId: properties.worldPlaceId }).from(properties).where(and(
      eq(properties.id, propertyId), eq(properties.campaignId, campaignId),
    )).limit(1).all();
    if (!prop || prop.worldPlaceId !== destino) return cancelar("vinculo_residencial_removido");
  }
  const [destRow] = tx.select().from(worldPlaces).where(and(
    eq(worldPlaces.id, destino), eq(worldPlaces.campaignId, campaignId),
  )).limit(1).all();
  if (!destRow || destRow.arquivado) return cancelar("destino_arquivado");
  if (finalidade === "sanitario"
      && (destRow.acesso !== "livre" || !lugarPermiteSanitarioNaTx(tx, destRow))) {
    return cancelar("servico_indisponivel");
  }
  // Revalida a rota em TODO tick de mundo, inclusive enquanto a duração
  // da aresta atual ainda não venceu. Bloqueio/arquivamento não pode ficar
  // invisível até o próximo avanço físico do passo.
  const valido = caminhoAprovadoValidoNaTx(tx, campaignId, placeIds[0], destino, { placeIds, routeIds }, false);
  if (!valido) return cancelar("caminho_invalidado");
  if (!pendente && !transporteNpcValidoNaTx(tx, campaignId, characterId, v)) {
    return cancelar("recurso_transporte_indisponivel");
  }
  if (pendente) {
    const modosPermitidos = finalidade === "policial"
      ? (Array.isArray(v.transportesPermitidos) ? v.transportesPermitidos.filter((x): x is string => typeof x === "string") : [])
      : undefined;
    const vehicleIdsPermitidos = finalidade === "policial"
      ? (Array.isArray(v.vehicleIds) ? v.vehicleIds.filter((x): x is string => typeof x === "string") : [])
      : undefined;
    const opcao = selecionarTransporteNpcNaTx(
      tx, campaignId, characterId, placeIdAtual!, destino, placeIds, routeIds, mundoMs,
      modosPermitidos, vehicleIdsPermitidos?.length ? vehicleIdsPermitidos : undefined,
    );
    if (!opcao) {
      return {
        dados: { ...dados, __viagem: { ...v, motivo: "sem_modalidade_com_eta_e_recursos_disponiveis" } },
        placeId: placeIdAtual,
        evento: { acao: "ocioso", motivo: "deslocamento_pendente_sem_modalidade_disponivel" },
      };
    }
    const iniciado = iniciarTransporteNpcNaTx(
      tx, campaignId, characterId, placeIdAtual!, destino, mundoMs, sequencia, opcao,
    );
    v = {
      ...v,
      status: "em_transito",
      inicioMundoMs: iniciado.inicioMundoMs ?? mundoMs,
      duracaoPorArestaMs: iniciado.duracaoPorArestaMs,
      modoTransporte: iniciado.modo,
      vehicleId: iniciado.vehicleId,
      driverId: iniciado.driverId,
      rideId: iniciado.rideId,
      tripId: iniciado.tripId,
      bookingId: iniciado.bookingId,
      transitRouteId: iniciado.transitRouteId,
      kmEstimado: iniciado.km ?? 0,
      motivo: "modalidade_real_selecionada",
    };
    pendente = false;
    inicio = iniciado.inicioMundoMs ?? mundoMs;
    if (finalidade === "policial" && membroDespacho) {
      tx.update(publicPoliceDispatchMembers).set({ status: "em_transito", updatedAt: new Date() })
        .where(and(eq(publicPoliceDispatchMembers.id, membroDespacho.memberId), eq(publicPoliceDispatchMembers.status, "reservado"))).run();
      tx.update(publicPoliceDispatches).set({ status: "em_transito", motivoPendente: null, updatedAt: new Date() })
        .where(and(eq(publicPoliceDispatches.id, membroDespacho.dispatchId), inArray(publicPoliceDispatches.status, ["despachado", "em_transito"]))).run();
      tx.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
        action: "policia.equipe_em_transito",
        detail: { dispatchId: membroDespacho.dispatchId, characterId, mundoMs, modoTransporte: iniciado.modo },
        createdAt: new Date(),
      }).run();
    }
  }
  const duracoes = v.duracaoPorArestaMs;
  const modo = v.modoTransporte;
  const modosValidos = new Set([
    "caminhada", "bicicleta", "veiculo_proprio", "veiculo_compartilhado",
    "veiculo_alugado", "app_transporte", "transporte_publico",
  ]);
  if (!Array.isArray(duracoes)
    || duracoes.length !== routeIds.length
    || !duracoes.every((x) => Number.isSafeInteger(x) && x > 0)
    || typeof modo !== "string" || !modosValidos.has(modo)
    || inicio === null) {
    return cancelar("tempo_estimado_canonico_ausente");
  }
  if (modo === "transporte_publico" && mundoMs < inicio) {
    return {
      dados: { ...dados, __viagem: v },
      placeId: placeIdAtual,
      evento: { acao: "ocioso", motivo: "aguardando_partida_transporte_publico" },
    };
  }
  const tempoDecorrido = Math.max(0, mundoMs - inicio);
  let tempoAcumulado = 0;
  let novoPasso = 0;
  for (let i = 0; i < duracoes.length; i++) {
    tempoAcumulado += duracoes[i] as number;
    if (!Number.isSafeInteger(tempoAcumulado)) {
      return cancelar("tempo_estimado_canonico_invalido");
    }
    if (tempoDecorrido >= tempoAcumulado) novoPasso = i + 1;
    else break;
  }
  const decorridas = Math.max(0, Math.min(routeIds.length, novoPasso));
  if (decorridas <= passo) return {
    dados: { ...dados, __viagem: v },
    placeId: placeIdAtual,
    evento: { acao: "viajar", motivo: "em_transito" },
  };
  novoPasso = decorridas;
  const novoPlaceId = placeIds[novoPasso];
  const chegada = novoPasso === routeIds.length;
  const tripId = typeof v.tripId === "string" ? v.tripId : null;
  const driverId = typeof v.driverId === "string" ? v.driverId : null;
  const vehicleId = typeof v.vehicleId === "string" ? v.vehicleId : null;
  const rideId = typeof v.rideId === "string" ? v.rideId : null;
  const bookingId = typeof v.bookingId === "string" ? v.bookingId : null;
  const kmEstimado = typeof v.kmEstimado === "number" && Number.isFinite(v.kmEstimado) ? v.kmEstimado : 0;
  if (chegada) {
    const concluido = concluirTransporteNpcNaTx(
      tx, campaignId, characterId, tripId ?? "", String(modo), vehicleId,
      kmEstimado, rideId, bookingId, mundoMs, sequencia,
    );
    if (!concluido) {
      return {
        dados: { ...dados, __viagem: v },
        placeId: placeIdAtual,
        evento: { acao: "ocioso", motivo: "chegada_aguardando_regularizacao_transporte" },
      };
    }
  }
  if (modo === "app_transporte" && rideId && driverId) {
    const origemMotorista = placeIds[passo];
    if (!origemMotorista || !moverMotoristaNpcComPassageiroNaTx(
      tx, campaignId, rideId, driverId, origemMotorista, novoPlaceId,
    )) throw new Error("motorista_nao_acompanhou_a_viagem");
  }
  const novoViagem = chegada
    ? { status: "concluida", finalidade, employmentId, propertyId, destinoPlaceId: destino,
        chegadaMundoMs: mundoMs, motivo: "chegada_validada", modoTransporte: modo,
        vehicleId, driverId, rideId, tripId, bookingId, kmEstimado }
    : { ...v, finalidade, passo: novoPasso, ultimoAvancoMundoMs: mundoMs };
  const novosDados = { ...dados, __viagem: novoViagem };
  tx.update(characters).set({ data: novosDados, currentPlaceId: novoPlaceId, updatedAt: new Date() })
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).run();
  if (chegada && finalidade === "policial" && membroDespacho) {
    tx.update(publicPoliceDispatchMembers).set({ status: "em_cena", updatedAt: new Date() })
      .where(eq(publicPoliceDispatchMembers.id, membroDespacho.memberId)).run();
    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
      action: "policia.membro_chegou",
      detail: { dispatchId: membroDespacho.dispatchId, characterId, placeId: novoPlaceId, mundoMs },
      createdAt: new Date(),
    }).run();
  }
  if (chegada) {
    tx.insert(auditLogs).values({ id: crypto.randomUUID(), actorId: null, campaignId, guildId: null, action: "npc.viagem",
      detail: { npcId: characterId, resultado: "concluida", finalidade, mundoMs, sequencia, employmentId, propertyId, destinoPlaceId: destino, arestas: routeIds.length },
      createdAt: new Date() }).run();
  }
  const [fresh] = tx.select({ data: characters.data }).from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).limit(1).all();
  return { dados: dadosPersonagem(fresh?.data ?? dados), placeId: novoPlaceId, evento: chegada ? null : { acao: "viajar", motivo: "em_transito" } };
}

interface CursorBuscaSanitariaNpc {
  origemPlaceId: string;
  /** rowid percorrido no índice world_places_campaign_idx (budget de linhas lidas). */
  ultimoRowId: number;
}

interface ResultadoBuscaSanitariaNpc {
  destino: { placeId: string; placeIds: string[]; routeIds: string[] } | null;
  cursor: CursorBuscaSanitariaNpc | null;
  lugaresExaminados: number;
}

function lerCursorBuscaSanitariaNpc(valor: unknown, origemPlaceId: string | null): CursorBuscaSanitariaNpc | null {
  const cursor = objetoOuVazio(valor);
  if (!origemPlaceId || cursor.origemPlaceId !== origemPlaceId
      || typeof cursor.ultimoRowId !== "number"
      || !Number.isSafeInteger(cursor.ultimoRowId) || cursor.ultimoRowId < 0) return null;
  return { origemPlaceId, ultimoRowId: cursor.ultimoRowId };
}

/**
 * Procura serviços com teto REAL de linhas lidas pelo SQLite.
 *
 * A consulta keyset percorre todas as linhas da campanha por rowid usando
 * world_places_campaign_idx; só depois da leitura limitada verifica se o
 * lugar é saneamento. Assim, uma campanha sem sanitários também consome o
 * budget e persiste o último rowid examinado. Não há filtro JSON/OR antes do
 * LIMIT, que poderia obrigar o SQLite a varrer a campanha inteira sem retornar
 * candidatos. Cada página lê no máximo o saldo global de 64 lugares.
 */
function buscarDestinoSanitarioNpcNaTx(
  tx: Tx,
  campaignId: string,
  origemPlaceId: string,
  cursorAnterior: CursorBuscaSanitariaNpc | null,
  limiteExaminados: number,
): ResultadoBuscaSanitariaNpc {
  const limite = Math.max(0, Math.min(
    LIMITE_TENTATIVAS_SANITARIO_POR_AVANCO,
    Math.floor(limiteExaminados),
  ));
  let ultimoRowId = cursorAnterior?.origemPlaceId === origemPlaceId
    ? cursorAnterior.ultimoRowId : 0;
  let examinados = 0;
  const tamanhoPagina = 50;

  while (examinados < limite) {
    const limitePagina = Math.min(tamanhoPagina, limite - examinados);
    const pagina = tx.select({
      rowId: sql<number>`rowid`,
      place: worldPlaces,
    }).from(worldPlaces)
      // O índice secundário por campaign_id também contém rowid como
      // desempate implícito do B-tree, permitindo keyset/ordem sem sort global.
      .where(and(
        eq(worldPlaces.campaignId, campaignId),
        sql`rowid > ${ultimoRowId}`,
      ))
      .orderBy(sql`rowid ASC`)
      .limit(limitePagina)
      .all();

    if (pagina.length === 0) {
      return { destino: null, cursor: null, lugaresExaminados: examinados };
    }

    for (const linha of pagina) {
      ultimoRowId = linha.rowId;
      examinados++;
      const place = linha.place;
      if (place.id === origemPlaceId || place.arquivado || place.acesso !== "livre") continue;
      if (!lugarPermiteSanitarioNaTx(tx, place)) continue;
      const caminho = buscarCaminhoNaTx(tx, campaignId, origemPlaceId, place.id, {});
      if (caminho.ok) {
        return {
          destino: { placeId: place.id, placeIds: caminho.placeIds, routeIds: caminho.routeIds },
          cursor: null,
          lugaresExaminados: examinados,
        };
      }
    }

    if (pagina.length < limitePagina) {
      return { destino: null, cursor: null, lugaresExaminados: examinados };
    }
  }

  return {
    destino: null,
    cursor: ultimoRowId > 0 ? { origemPlaceId, ultimoRowId } : cursorAnterior,
    lugaresExaminados: examinados,
  };
}
interface DecisaoTrabalho {
  acao: AcaoNpcSimulada;
  motivo: string;
  /** Início de jornada — gravado em `data.__viagem` pelo caller. */
  viagem?: Record<string, unknown>;
  /** Registro de jornada — gravado em `data.__jornada` + audit. */
  jornada?: { employmentId: string; diaMundo: number; placeId: string };
}

/** Decisão de trabalho do NPC empregado: no local + expediente aberto
 *  ⇒ trabalhar (jornada deduplicada por dia de mundo); fora ⇒ inicia
 *  viagem pelo grafo canônico somente para local com loja aberta. */
function decidirTrabalhoNpcNaTx(
  tx: Tx, campaignId: string, characterId: string,
  placeIdAtual: string | null, trabalho: TrabalhoAtivoNpc,
  dadosBase: Record<string, unknown>, mundoMs: number,
): DecisaoTrabalho {
  if (!placeIdAtual) return { acao: "ocioso", motivo: "sem_localizacao" };
  const localAtual = trabalho.locais.find((l) => l.placeId === placeIdAtual);
  if (localAtual) {
    if (!lojaAbertaEmMundo(localAtual.shopData, mundoMs)) {
      return { acao: "ocioso", motivo: "expediente_fechado" };
    }
    const diaMundo = Math.floor(mundoMs / DIA_MUNDO_MS);
    const j = dadosBase.__jornada;
    const jaRegistrada = !!j && typeof j === "object" && !Array.isArray(j)
      && (j as Record<string, unknown>).employmentId === trabalho.employmentId
      && (j as Record<string, unknown>).diaMundo === diaMundo;
    return {
      acao: "trabalhar", motivo: "expediente",
      jornada: jaRegistrada ? undefined
        : { employmentId: trabalho.employmentId, diaMundo, placeId: placeIdAtual },
    };
  }
  if (trabalho.locais.length === 0) {
    return { acao: "ocioso", motivo: "emprego_sem_local" };
  }
  // Tenta cada local em ordem estável; só viaja para loja aberta agora
  // (chegada fora de expediente não gera jornada — evita viagem à toa).
  for (const local of trabalho.locais) {
    if (!lojaAbertaEmMundo(local.shopData, mundoMs)) continue;
    const caminho = buscarCaminhoNaTx(tx, campaignId, placeIdAtual, local.placeId, {});
    if (!caminho.ok) continue;
    return {
      acao: "ocioso", motivo: "deslocamento_pendente_sem_eta_canonico",
      viagem: {
        status: "pendente",
        finalidade: "trabalho",
        employmentId: trabalho.employmentId,
        companyId: trabalho.companyId,
        destinoPlaceId: local.placeId,
        placeIds: caminho.placeIds,
        routeIds: caminho.routeIds,
        passo: 0,
        motivo: "sem_eta_canonico_para_modalidade_disponivel",
      },
    };
  }
  return { acao: "ocioso", motivo: "sem_rota_trabalho" };
}

/** Processa uma fatia orçamentada de NPCs ativos no avanço de mundo.
 *  Seleção keyset no SQLite (`id > pos ORDER BY id LIMIT n`, wrap
 *  `id <= cursor`) — leitura limitada por página, nunca .all() global.
 *  Retorna telemetria para o caller expor na resposta/auditoria.
 *  Nunca lança por falha individual — erro por NPC é contido e
 *  registrado no cursor (`ultimoErroSimulacao`). */
export function materializarSimulacaoNpcNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
): TelemetriaSimulacaoNpc {
  const inicio = Date.now();
  const telemetria: TelemetriaSimulacaoNpc = { processados: 0, pulados: 0, erros: 0, candidatosLidos: 0, duracaoMs: 0 };

  const [campanha] = tx.select({ settings: campaigns.settings })
    .from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).all();
  if (!campanha) return telemetria;
  const settings = objetoOuVazio(campanha.settings);
  const budget = lerNpcSimBudget(settings);
  const cursorAnterior = lerCursorSimulacaoNpc(settings);
  const cursorId = cursorAnterior.cursorCharacterId;

  const acoesRestantes = () => budget - (telemetria.processados + telemetria.pulados + telemetria.erros);
  const pageSize = Math.min(TETO_CANDIDATOS_AVANCO, Math.max(budget * FATOR_PAGINA_CANDIDATOS, budget));

  const sequencia = sequenciaDoAvanco(mundoMs);
  const agoraIso = new Date().toISOString();
  let ultimoErro: string | null = cursorAnterior.ultimoErroSimulacao ?? null;

  // Varredura intercalada: cada página keyset é processada antes da
  // próxima — o loop para quando o budget de ações enche OU o teto de
  // leituras estoura, o que vier primeiro. Mortos consomem leitura
  // (data é necessário p/ morteVigente) mas nunca ação.
  let apos: string | null = cursorId;   // exclusivo, fase principal
  let ate: string | null = null;        // inclusivo, só na volta
  let voltas = 0;                        // 0 = id>cursor..fim; 1 = inicio..cursor
  let cursorFinal: string | null = cursorId;
  let tentativasSanitariasRestantes = LIMITE_TENTATIVAS_SANITARIO_POR_AVANCO;

  while (acoesRestantes() > 0 && telemetria.candidatosLidos < TETO_CANDIDATOS_AVANCO) {
    const limite = Math.min(pageSize, TETO_CANDIDATOS_AVANCO - telemetria.candidatosLidos);
    const pagina = tx.select({
      id: characters.id,
      status: characters.status,
      data: characters.data,
      currentPlaceId: characters.currentPlaceId,
      residencePropertyId: characters.residencePropertyId,
      templateVersionId: characters.templateVersionId,
    }).from(characters).where(and(
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
      or(
        inArray(characters.status, [...STATUS_SIMULACAO]),
        inArray(sql`json_extract(${characters.data}, '$.__viagem.status')`, ["em_transito", "pendente"]),
      ),
      ...(apos ? [gt(characters.id, apos)] : []),
      ...(ate ? [lte(characters.id, ate)] : []),
    )).orderBy(characters.id).limit(limite).all() as unknown as CandidatoNpc[];
    if (pagina.length === 0) {
      // Fim do espaço: se ainda há cursor e não demos a volta, recomeça
      // do início até o cursor (cada linha lida no máx. 1×/avanço).
      if (cursorId && voltas === 0) { voltas = 1; apos = null; ate = cursorId; continue; }
      break;
    }

    // Conta todas as linhas materializadas pelo SELECT, inclusive as que
    // não cabem no orçamento de ações e serão examinadas no próximo avanço.
    telemetria.candidatosLidos += pagina.length;
    const contextosAtividade = contextosAtividadeNpcNaTx(tx, campaignId, pagina);
    const trabalhos = trabalhosAtivosNpcNaTx(tx, campaignId, pagina.map((p) => p.id));
    const motoristasEmCorrida = new Set(tx.select({ id: rideRequests.motoristaCharacterId })
      .from(rideRequests).where(and(
        eq(rideRequests.campaignId, campaignId),
        inArray(rideRequests.motoristaCharacterId, pagina.map((p) => p.id)),
        inArray(rideRequests.status, ["solicitada", "aceita", "a_caminho", "em_andamento"]),
      )).all().map((r) => r.id));
    const horaAtualMundo = horaMundo(mundoMs);
    let pararPorOrcamentoSanitario = false;

    for (const p of pagina) {
      // Budget cheio ⇒ para ANTES de marcar o candidato como examinado:
      // senão o cursor avançaria sobre uma linha nunca avaliada e ela
      // ficaria permanentemente atrás da fila (furo de cobertura).
      if (acoesRestantes() <= 0) break;
      // O orçamento de BFS é global ao avanço. Se um NPC o esgotar,
      // pare antes do próximo candidato: cursorFinal deve ficar no NPC
      // atual para que o próximo avanço comece pelo seguinte. Continuar
      // com limiteTentativas=0 faria os demais não progredirem e o primeiro
      // NPC voltaria a consumir todo o orçamento em cada avanço.
      if (tentativasSanitariasRestantes <= 0) {
        pararPorOrcamentoSanitario = true;
        break;
      }
      apos = p.id;
      cursorFinal = p.id;
      let savepoint: string | null = null;
      try {
        const dadosOriginais = dadosPersonagem(p.data);
        const viagemBruta = dadosOriginais.__viagem;
        const viagemEmCurso = !!viagemBruta && typeof viagemBruta === "object"
          && !Array.isArray(viagemBruta)
          && ["em_transito", "pendente"].includes(String((viagemBruta as Record<string, unknown>).status));
        // Motorista designado pertence à viagem do passageiro: não processa
        // rotina/necessidades em paralelo; a posição é sincronizada por aresta.
        if (motoristasEmCorrida.has(p.id)) { telemetria.pulados++; continue; }
        const morto = morteVigente(dadosOriginais) !== null;
        const inativo = !STATUS_SIMULACAO.includes(p.status as (typeof STATUS_SIMULACAO)[number]);
        if (morto || inativo) {
          if (!viagemEmCurso) continue;
          // Viagem de NPC morto/arquivado é encerrada com trilha, sem
          // avançar rota, consumir necessidade ou reativar a ficha.
          savepoint = `npc_cancelamento_viagem_${telemetria.candidatosLidos - pagina.length + pagina.indexOf(p) + 1}`;
          tx.run(sql.raw(`SAVEPOINT ${savepoint}`));
          try {
            cancelarViagemNaTx(
              tx, campaignId, p.id, dadosOriginais, viagemBruta as ViagemGravada,
              morto ? "personagem_morto" : "personagem_inativo", mundoMs, sequencia,
            );
            tx.run(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
            savepoint = null;
            telemetria.processados++;
          } catch (erro) {
            if (savepoint) {
              tx.run(sql.raw(`ROLLBACK TO SAVEPOINT ${savepoint}`));
              tx.run(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
              savepoint = null;
            }
            telemetria.erros++;
            ultimoErro = String(erro instanceof Error ? erro.message : erro).slice(0, 200);
          }
          continue;
        }
        const vampiroTemMetadata = Object.prototype.hasOwnProperty.call(dadosOriginais, "__vampiro");
        const vampiroEstado = lerEstadoVampiro(dadosOriginais);
        // Vampiro no caixão não consome necessidades, trabalha, denuncia
        // ou avança viagem por conta própria. Metadata reservada inválida
        // também falha fechado e não autoriza movimento autônomo.
        if (vampiroTemMetadata && (!vampiroEstado || vampiroEstado.torporDentroCaixao)) {
          telemetria.pulados++;
          continue;
        }
        const simBruta = dadosOriginais.__simulacao;
        const sim = simBruta && typeof simBruta === "object" && !Array.isArray(simBruta)
          ? simBruta as SimulacaoGravada : null;
        if (sim?.mundoMs === mundoMs) { telemetria.pulados++; continue; }

        // Savepoint cobre decaimento, consumo do inventário, estado e
        // trilha. Falha em qualquer etapa desfaz tudo para este NPC.
        savepoint = `npc_simulacao_${telemetria.candidatosLidos - pagina.length + pagina.indexOf(p) + 1}`;
        tx.run(sql.raw(`SAVEPOINT ${savepoint}`));
        let dadosBase = dadosOriginais;
        let acaoNecessidade: TipoNecessidadeNpc | null = null;
        let necessidadeSemRecurso = false;
        let viagemPlanejada: Record<string, unknown> | null = null;
        // Viagem em curso tem prioridade: só executa consumo/serviço após chegada validada.
        let placeIdAtual = p.currentPlaceId;
        let viagemEvento: { acao: AcaoNpcSimulada; motivo: string } | null = null;
        const viagem = aplicarViagemTrabalhoNaTx(tx, campaignId, p.id, dadosBase, mundoMs, placeIdAtual, sequencia, p.residencePropertyId);
        if (viagem) { dadosBase = viagem.dados; placeIdAtual = viagem.placeId; viagemEvento = viagem.evento; }
        // A corrida pode ter sido criada por um passageiro processado antes
        // do motorista na mesma página. Atualize o conjunto em memória para
        // bloquear a rotina do motorista ainda neste mesmo avanço.
        const viagemAtual = objetoOuVazio(dadosBase.__viagem);
        if (viagemAtual.status === "em_transito" && viagemAtual.modoTransporte === "app_transporte"
          && typeof viagemAtual.driverId === "string") motoristasEmCorrida.add(viagemAtual.driverId);
        let cursorBuscaSanitaria = lerCursorBuscaSanitariaNpc(sim?.cursorBuscaSanitaria, placeIdAtual);
        const necessidades = materializarNecessidadesPersonagemNaTx(tx, campaignId,
          { id: p.id, templateVersionId: p.templateVersionId, data: dadosBase, currentPlaceId: placeIdAtual }, mundoMs);
        if (necessidades) {
          dadosBase = necessidades.dados;
          if (!viagemEvento) {
            for (const tipo of ordenarNecessidadesCriticasNpc(necessidades.medidores)) {
              if (tipo === "sanitario") {
                const [localAtual] = placeIdAtual ? tx.select().from(worldPlaces).where(and(eq(worldPlaces.id, placeIdAtual), eq(worldPlaces.campaignId, campaignId))).limit(1).all() : [];
                if (!localAtual || localAtual.arquivado || localAtual.acesso !== "livre"
                    || !lugarPermiteSanitarioNaTx(tx, localAtual)) {
                  const buscaSanitaria = placeIdAtual
                    ? buscarDestinoSanitarioNpcNaTx(
                        tx, campaignId, placeIdAtual, cursorBuscaSanitaria, tentativasSanitariasRestantes,
                      )
                    : { destino: null, cursor: cursorBuscaSanitaria, lugaresExaminados: 0 };
                  tentativasSanitariasRestantes = Math.max(0, tentativasSanitariasRestantes - buscaSanitaria.lugaresExaminados);
                  cursorBuscaSanitaria = buscaSanitaria.cursor;
                  const destinoSanitario = buscaSanitaria.destino;
                  if (!destinoSanitario) { necessidadeSemRecurso = true; continue; }
                  viagemPlanejada = { status: "pendente", finalidade: "sanitario", destinoPlaceId: destinoSanitario.placeId,
                    placeIds: destinoSanitario.placeIds, routeIds: destinoSanitario.routeIds, passo: 0,
                    motivo: "sem_eta_canonico_para_modalidade_disponivel" };
                  viagemEvento = { acao: "ocioso", motivo: "deslocamento_pendente_sem_eta_canonico" };
                  break;
                }
                cursorBuscaSanitaria = null;
              }
              const itemId = tipo === "sanitario" ? undefined : primeiroItemCompativelComNecessidadeNaTx(tx, p.id, tipo);
              if (tipo !== "sanitario" && !itemId) { necessidadeSemRecurso = true; continue; }
              if (!placeIdAtual) { necessidadeSemRecurso = true; continue; }
              try {
                satisfazerNecessidadeNaTx(tx, campaignId,
                  { id: p.id, templateVersionId: p.templateVersionId, data: dadosBase, currentPlaceId: placeIdAtual },
                  { tipo, ...(itemId ? { itemId } : {}), ...(tipo === "sanitario" ? { placeId: placeIdAtual } : {}),
                    requestId: "npc:" + p.id + ":" + mundoMs + ":" + tipo, actorId: null, origemPrivadaNpc: true }, mundoMs);
                const atual = tx.select({ data: characters.data }).from(characters)
                  .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId))).limit(1).all()[0];
                dadosBase = dadosPersonagem(atual?.data ?? dadosBase);
                acaoNecessidade = tipo;
                break;
              } catch (erro) {
                if (!(erro instanceof NecessidadeErro)) throw erro;
                necessidadeSemRecurso = true;
              }
            }
          }
        }
        let decisaoTrabalho: DecisaoTrabalho | null = null;
        const trabalho = placeIdAtual ? trabalhos.get(p.id) ?? null : null;
        let escolha: { acao: AcaoNpcSimulada; motivo: string } = acaoNecessidade
          ? { acao: acaoNecessidade, motivo: "necessidade_critica_" + acaoNecessidade }
          : necessidadeSemRecurso ? { acao: "ocioso" as const, motivo: "necessidade_critica_sem_recurso" }
          : viagemEvento ? viagemEvento
          : trabalho ? (decisaoTrabalho = decidirTrabalhoNpcNaTx(tx, campaignId, p.id, placeIdAtual, trabalho, dadosBase, mundoMs))
          : placeIdAtual ? escolherAtividadeNpc({ horaMundo: horaAtualMundo, naResidencia: contextosAtividade.residenciaPlacePorPersonagem.get(p.id) === placeIdAtual })
          : { acao: "ocioso" as const, motivo: "sem_localizacao" };
        const residenciaPlaceId = contextosAtividade.residenciaPlacePorPersonagem.get(p.id) ?? null;
        const periodoSono = horaAtualMundo >= 20 || horaAtualMundo < 6;
        if (!acaoNecessidade && !necessidadeSemRecurso && !viagemEvento && !decisaoTrabalho?.jornada
            && (!trabalho || decisaoTrabalho?.acao === "ocioso") && periodoSono && placeIdAtual
            && residenciaPlaceId && placeIdAtual !== residenciaPlaceId) {
          const caminhoCasa = buscarCaminhoNaTx(tx, campaignId, placeIdAtual, residenciaPlaceId, {});
          if (caminhoCasa.ok) {
            viagemPlanejada = { status: "pendente", finalidade: "residencia", propertyId: p.residencePropertyId,
              destinoPlaceId: residenciaPlaceId, placeIds: caminhoCasa.placeIds, routeIds: caminhoCasa.routeIds,
              passo: 0, motivo: "sem_eta_canonico_para_modalidade_disponivel" };
            escolha = { acao: "ocioso", motivo: "deslocamento_pendente_sem_eta_canonico" };
          } else escolha = { acao: "ocioso", motivo: "sem_rota_residencia" };
        }

        // POL-1B: a memória pode ser adquirida ao presenciar uma ocorrência
        // pública no local atual; denunciar só substitui a ação quando o NPC
        // está livre. A mesma tx/savepoint protege memória, denúncia e tick.
        if (placeIdAtual && !viagemEvento) {
          const denunciaNpc = denunciarOcorrenciaPresenciadaNpcNaTx(tx, {
            campaignId,
            npc: { id: p.id, data: dadosBase, currentPlaceId: placeIdAtual },
            placeId: placeIdAtual,
            mundoMs,
            podeAgir: escolha.acao === "ocioso" && !acaoNecessidade && !necessidadeSemRecurso,
          });
          if (denunciaNpc.denunciou) {
            escolha = { acao: "denunciar", motivo: "testemunhou_ocorrencia_publica" };
          }
        }

        // Mutações derivadas da decisão de trabalho — mesma tx/savepoint:
        // início de jornada (__viagem) e registro de jornada (__jornada).
        const viagemIniciada = decisaoTrabalho?.viagem ?? viagemPlanejada;
        if (viagemIniciada) {
          dadosBase = { ...dadosBase, __viagem: viagemIniciada };
          tx.insert(auditLogs).values({
            id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
            action: "npc.viagem",
            detail: {
              npcId: p.id, resultado: viagemIniciada.status === "pendente" ? "pendente_eta" : "iniciada",
              motivo: viagemIniciada.motivo ?? null, finalidade: viagemIniciada.finalidade ?? "trabalho",
              mundoMs, sequencia, employmentId: viagemIniciada.employmentId ?? null,
              propertyId: viagemIniciada.propertyId ?? null, destinoPlaceId: viagemIniciada.destinoPlaceId ?? null,
              arestas: Array.isArray(viagemIniciada.routeIds) ? viagemIniciada.routeIds.length : 0,
            },
            createdAt: new Date(),
          }).run();
        }
        if (decisaoTrabalho?.jornada) {
          const j = decisaoTrabalho.jornada;
          dadosBase = {
            ...dadosBase,
            __jornada: { ...j, registradoEmMundoMs: mundoMs },
          };
          const empRow = trabalho ? { cargo: trabalho.cargo } : { cargo: null };
          tx.insert(auditLogs).values({
            id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
            action: "npc.jornada",
            detail: {
              npcId: p.id, employmentId: j.employmentId, cargo: empRow.cargo,
              placeId: j.placeId, diaMundo: j.diaMundo, mundoMs, sequencia,
            },
            createdAt: new Date(),
          }).run();
        }
        const mesmaAtividade = sim?.acao === escolha.acao
          && sim?.motivo === escolha.motivo
          && sim?.localId === placeIdAtual;
        const desdeMundoMs = mesmaAtividade && typeof sim?.desdeMundoMs === "number"
          ? sim.desdeMundoMs
          : mundoMs;
        // A leitura social usa o mesmo savepoint do tick: memória e cursor
        // nunca avançam parcialmente em relação à atividade/necessidades do NPC.
        const ultimaLeituraAnterior = typeof sim?.ultimaLeituraInternetMundoMs === "number"
          ? sim.ultimaLeituraInternetMundoMs
          : null;
        let ultimaLeituraInternetMundoMs = ultimaLeituraAnterior;
        let cursorNoticiasInternet: CursorNoticiasNpc | null =
          sim?.cursorNoticiasInternet
          && typeof sim.cursorNoticiasInternet === "object"
          && (sim.cursorNoticiasInternet as CursorNoticiasNpc).ordem === "updated_at_v1"
          && typeof (sim.cursorNoticiasInternet as CursorNoticiasNpc).ordenadoEmMs === "number"
          && typeof (sim.cursorNoticiasInternet as CursorNoticiasNpc).id === "string"
            ? sim.cursorNoticiasInternet as CursorNoticiasNpc
            : null;

        let leituraInternetElegivel = false;
        if (p.currentPlaceId && (
          ultimaLeituraAnterior === null
          || mundoMs - ultimaLeituraAnterior >= NPC_INTERNET_INTERVALO_MUNDO_MS
        )) {
          const leitura = lerNoticiasPublicasNpcNaTx(
            tx, campaignId, p.id, new Date(), 2, cursorNoticiasInternet,
          );
          ultimaLeituraInternetMundoMs = mundoMs;
          cursorNoticiasInternet = leitura.cursor;
          leituraInternetElegivel = leitura.motivo === "noticias_publicas_lidas"
            || leitura.motivo === "sem_noticias_publicas";
        }

        const ultimaInteracaoAnterior = typeof sim?.ultimaInteracaoInternetMundoMs === "number"
          ? sim.ultimaInteracaoInternetMundoMs
          : null;
        let ultimaInteracaoInternetMundoMs = ultimaInteracaoAnterior;
        if (p.currentPlaceId && leituraInternetElegivel && (
          ultimaInteracaoAnterior === null
          || mundoMs - ultimaInteracaoAnterior >= NPC_INTERNET_INTERACAO_INTERVALO_MUNDO_MS
        )) {
          const interacao = interagirNpcComNoticiaMemorizadaNaTx(
            tx, campaignId, p.id, new Date(),
          );
          if (deveConsumirCooldownInteracaoInternetNpc(interacao)) {
            ultimaInteracaoInternetMundoMs = mundoMs;
          }
        }

        const novosDados = {
          ...dadosBase,
          __simulacao: {
            mundoMs, ultimoAvancoEm: agoraIso, motivo: escolha.motivo,
            sequencia, acao: escolha.acao, localId: placeIdAtual, desdeMundoMs,
            ultimaLeituraInternetMundoMs, cursorNoticiasInternet,
            cursorBuscaSanitaria,
            ultimaInteracaoInternetMundoMs,
          },
        };
        tx.update(characters).set({ data: novosDados, updatedAt: new Date() })
          .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId))).run();

        if (!mesmaAtividade) {
          tx.insert(auditLogs).values({
            id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
            action: "npc.atividade",
            detail: {
              npcId: p.id, mundoMs, sequencia,
              anterior: typeof sim?.acao === "string"
                ? { acao: sim.acao, motivo: sim.motivo ?? null, localId: sim.localId ?? null }
                : null,
              nova: { acao: escolha.acao, motivo: escolha.motivo, localId: placeIdAtual },
              desdeMundoMs,
            },
            createdAt: new Date(),
          }).run();
        }
        tx.run(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
        savepoint = null;
        if (p.currentPlaceId || acaoNecessidade) telemetria.processados++;
        else telemetria.pulados++;
      } catch (e) {
        // Se uma gravação individual falhou, nenhum dos seus efeitos
        // (estado atual, medidores, inventário ou auditoria) pode ficar parcial.
        if (savepoint) {
          tx.run(sql.raw(`ROLLBACK TO SAVEPOINT ${savepoint}`));
          tx.run(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
        }
        telemetria.erros++;
        ultimoErro = String(e instanceof Error ? e.message : e).slice(0, 200);
      }
    }
    // Não buscar páginas adicionais quando o BFS sanitário zerou, mesmo
    // se o NPC que consumiu o orçamento foi o último desta página:
    // os próximos pertencem ao próximo avanço (round-robin).
    if (pararPorOrcamentoSanitario || tentativasSanitariasRestantes <= 0) break;
    if (pagina.length < limite) {
      if (cursorId && voltas === 0) { voltas = 1; apos = null; ate = cursorId; continue; }
      break;
    }
  }

  // Cursor = último candidato EXAMINADO (vivo, morto, pulado ou erro)
  // — round-robin cobre a fila inteira em ~ceil(N/budget) avanços sem
  // travar em trechos sem_localizacao/mortos; se a volta já ocorreu,
  // o ciclo recomeça naturalmente do início na próxima página.
  const cursor: CursorSimulacaoNpc = {
    cursorCharacterId: cursorFinal,
    processadosNoAvanco: telemetria.processados,
    ultimoAvancoEm: mundoMs,
    ultimoErroSimulacao: ultimoErro,
  };
  tx.update(campaigns)
    .set({ settings: salvarCursorSimulacaoNpc(settings, cursor), updatedAt: new Date() })
    .where(eq(campaigns.id, campaignId)).run();

  telemetria.duracaoMs = Date.now() - inicio;
  return telemetria;
}
