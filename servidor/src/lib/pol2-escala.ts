import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import {
  characters, memberships, orgMembers, publicOrgans, publicOrganJurisdictions,
  publicOrganShiftExceptions, publicOrganShiftMembers, publicOrganShifts,
} from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { morteVigente } from "./morte.js";
import { DIA_MUNDO_MS, mandatoVigenteSql } from "./relogio-mundo.js";

const MINUTOS_POR_DIA = 24 * 60;
const MODALIDADES = new Set([
  "caminhada", "bicicleta", "veiculo_proprio", "veiculo_compartilhado",
  "veiculo_alugado", "app_transporte", "transporte_publico",
]);
const TIPOS_OCORRENCIA = new Set([
  "roubo", "assalto", "vandalismo", "perturbacao",
  "medica", "incendio", "seguranca", "desastre",
]);

export interface ConfiguracaoRegraDespachoPolicial {
  tipoOcorrencia: string;
  missao: string;
  cargosObrigatorios: string[];
  veiculosObrigatorios: string[];
  equipamentosObrigatorios: string[];
  transportesPermitidos: string[];
  prioridadeBase: number;
}

export interface MembroPolicialDePlantao {
  orgMemberId: string;
  characterId: string;
  nome: string;
  cargo: string;
  shiftId: string;
  shiftName: string;
  currentPlaceId: string | null;
}

/** Calendário canônico de sete dias da campanha: mundoMs=0 é domingo às 00:00;
 * domingo=0, segunda=1, ... sábado=6. Essa referência é do relógio lógico
 * da campanha, não do epoch UTC nem do fuso/relógio da máquina. */
export function diaSemanaMundo(mundoMs: number): number | null {
  if (!Number.isSafeInteger(mundoMs) || mundoMs < 0) return null;
  return Math.floor(mundoMs / DIA_MUNDO_MS) % 7;
}

export function minutoDoDiaMundo(mundoMs: number): number | null {
  if (!Number.isSafeInteger(mundoMs) || mundoMs < 0) return null;
  return Math.floor((mundoMs % DIA_MUNDO_MS) / 60_000);
}

/** Intervalo semiaberto [início, fim); fim <= início representa turno
 * noturno que termina no dia seguinte. O dia configurado é o dia de início. */
export function escalaCobreInstante(
  diasSemana: unknown,
  inicioMinuto: number,
  fimMinuto: number,
  mundoMs: number,
): boolean {
  if (!Array.isArray(diasSemana) || diasSemana.length === 0
    || !diasSemana.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    || new Set(diasSemana).size !== diasSemana.length
    || !Number.isInteger(inicioMinuto) || inicioMinuto < 0 || inicioMinuto >= MINUTOS_POR_DIA
    || !Number.isInteger(fimMinuto) || fimMinuto < 0 || fimMinuto >= MINUTOS_POR_DIA
    || inicioMinuto === fimMinuto) return false;
  const dia = diaSemanaMundo(mundoMs);
  const minuto = minutoDoDiaMundo(mundoMs);
  if (dia === null || minuto === null) return false;
  const dias = new Set(diasSemana as number[]);
  if (inicioMinuto < fimMinuto) {
    return dias.has(dia) && minuto >= inicioMinuto && minuto < fimMinuto;
  }
  const diaAnterior = (dia + 6) % 7;
  return (dias.has(dia) && minuto >= inicioMinuto)
    || (dias.has(diaAnterior) && minuto < fimMinuto);
}

function listaStrings(value: unknown, obrigatoria: boolean): string[] | null {
  if (!Array.isArray(value) || (obrigatoria && value.length === 0)
    || value.length > 32
    || !value.every((v) => typeof v === "string" && v.trim().length > 0 && v.length <= 80)) return null;
  const normalizada = value.map((v) => (v as string).trim());
  return new Set(normalizada).size === normalizada.length ? normalizada : null;
}

/** Regra incompleta/inválida bloqueia despacho; [] nunca significa "qualquer". */
export function validarRegraDespachoPolicial(value: unknown): ConfiguracaoRegraDespachoPolicial | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const d = value as Record<string, unknown>;
  const tipoOcorrencia = typeof d.occurrenceType === "string" ? d.occurrenceType.trim() : "";
  const missao = typeof d.mission === "string" ? d.mission.trim() : "";
  const cargos = listaStrings(d.requiredCargos, true);
  const veiculos = listaStrings(d.requiredVehicleKinds, false);
  const equipamentos = listaStrings(d.requiredEquipmentKinds, false);
  const transportes = listaStrings(d.allowedTransportModes, true);
  const prioridade = d.priorityBase;
  if (!TIPOS_OCORRENCIA.has(tipoOcorrencia) || !missao || missao.length > 80
    || !cargos || !veiculos || !equipamentos || !transportes
    || !transportes.every((modo) => MODALIDADES.has(modo))
    || !Number.isInteger(prioridade) || (prioridade as number) < 1 || (prioridade as number) > 100) {
    return null;
  }
  return {
    tipoOcorrencia,
    missao,
    cargosObrigatorios: cargos,
    veiculosObrigatorios: veiculos,
    equipamentosObrigatorios: equipamentos,
    transportesPermitidos: transportes,
    prioridadeBase: prioridade as number,
  };
}

/** Apenas membros explicitamente escalados, NPCs vivos/aprovados, vínculo
 * ativo, mandato vigente e órgão policial ativo retornam elegíveis. */
export function membrosPoliciaisDePlantaoNaTx(
  tx: Tx,
  campaignId: string,
  organId: string,
  mundoMs: number,
): MembroPolicialDePlantao[] {
  const rows = tx.select({
    orgMemberId: orgMembers.id,
    characterId: characters.id,
    nome: characters.name,
    cargo: orgMembers.cargo,
    shiftId: publicOrganShifts.id,
    shiftName: publicOrganShifts.nome,
    diasSemana: publicOrganShifts.diasSemana,
    inicioMinuto: publicOrganShifts.inicioMinuto,
    fimMinuto: publicOrganShifts.fimMinuto,
    data: characters.data,
    currentPlaceId: characters.currentPlaceId,
    membershipId: orgMembers.membershipId,
    characterMembershipId: characters.membershipId,
  }).from(publicOrganShiftMembers)
    .innerJoin(publicOrganShifts, and(
      eq(publicOrganShiftMembers.shiftId, publicOrganShifts.id),
      eq(publicOrganShiftMembers.campaignId, publicOrganShifts.campaignId),
    ))
    .innerJoin(orgMembers, and(
      eq(publicOrganShiftMembers.orgMemberId, orgMembers.id),
      eq(publicOrganShiftMembers.campaignId, orgMembers.campaignId),
    ))
    .innerJoin(characters, and(
      eq(orgMembers.characterId, characters.id),
      eq(orgMembers.campaignId, characters.campaignId),
    ))
    .innerJoin(publicOrgans, and(
      eq(publicOrganShifts.organId, publicOrgans.id),
      eq(publicOrganShifts.campaignId, publicOrgans.campaignId),
    ))
    .leftJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(publicOrganShiftMembers.campaignId, campaignId),
      eq(publicOrganShiftMembers.status, "ativo"),
      eq(publicOrganShifts.campaignId, campaignId),
      eq(publicOrganShifts.organId, organId),
      eq(publicOrganShifts.status, "ativo"),
      eq(publicOrgans.status, "ativo"),
      eq(publicOrgans.tipo, "policia"),
      eq(orgMembers.campaignId, campaignId),
      eq(orgMembers.organId, organId),
      eq(orgMembers.status, "ativo"),
      or(isNull(orgMembers.membershipId), and(
        eq(orgMembers.membershipId, characters.membershipId),
        eq(memberships.campaignId, campaignId),
        eq(memberships.status, "ativo"),
      )),
      mandatoVigenteSql(mundoMs),
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
      inArray(characters.status, ["aprovada", "reaberta"]),
    )).all();

  const cobertosPelaEscala = rows.filter((row) => escalaCobreInstante(
    row.diasSemana, row.inicioMinuto, row.fimMinuto, mundoMs,
  ));
  const orgMemberIds = [...new Set(cobertosPelaEscala.map((row) => row.orgMemberId))];
  if (orgMemberIds.length === 0) return [];

  // Afastamento e indisponibilidade têm precedência sobre qualquer turno ativo.
  const excecoes = new Set(tx.select({ orgMemberId: publicOrganShiftExceptions.orgMemberId })
    .from(publicOrganShiftExceptions)
    .where(and(
      eq(publicOrganShiftExceptions.campaignId, campaignId),
      eq(publicOrganShiftExceptions.organId, organId),
      inArray(publicOrganShiftExceptions.orgMemberId, orgMemberIds),
      eq(publicOrganShiftExceptions.status, "ativo"),
      lte(publicOrganShiftExceptions.inicioMundoMs, mundoMs),
      gt(publicOrganShiftExceptions.fimMundoMs, mundoMs),
    )).all().map((row) => row.orgMemberId));

  const unicos = new Map<string, MembroPolicialDePlantao>();
  for (const row of cobertosPelaEscala) {
    if (excecoes.has(row.orgMemberId) || morteVigente(
      row.data && typeof row.data === "object" && !Array.isArray(row.data)
        ? row.data as Record<string, unknown> : {},
    )) continue;
    // Turnos sobrepostos não duplicam o mesmo agente em uma equipe.
    const anterior = unicos.get(row.orgMemberId);
    if (anterior && anterior.shiftId.localeCompare(row.shiftId) <= 0) continue;
    unicos.set(row.orgMemberId, {
      orgMemberId: row.orgMemberId,
      characterId: row.characterId,
      nome: row.nome,
      cargo: row.cargo,
      shiftId: row.shiftId,
      shiftName: row.shiftName,
      currentPlaceId: row.currentPlaceId,
    });
  }
  return [...unicos.values()].sort((a, b) => a.characterId.localeCompare(b.characterId)
    || a.orgMemberId.localeCompare(b.orgMemberId));
}

/** A sede do órgão não implica jurisdição: somente associação explícita. */
export function jurisdicaoPolicialAbrangeNaTx(
  tx: Tx,
  campaignId: string,
  organId: string,
  territoryId: string | null,
): boolean {
  if (!territoryId) return false;
  const [row] = tx.select({ id: publicOrganJurisdictions.id }).from(publicOrganJurisdictions)
    .where(and(
      eq(publicOrganJurisdictions.campaignId, campaignId),
      eq(publicOrganJurisdictions.organId, organId),
      eq(publicOrganJurisdictions.territoryId, territoryId),
      eq(publicOrganJurisdictions.status, "ativo"),
    )).limit(1).all();
  return !!row;
}
