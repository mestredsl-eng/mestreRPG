import { and, asc, eq, inArray } from "drizzle-orm";
import {
  auditLogs, characters, companies, emergencyCalls, equipmentEntries, incidents, inventoryEntries,
  memberships, orgMembers, publicOrganDispatchRules, publicOrganResources, publicOrgans, publicPoliceDispatchMembers,
  publicPoliceDispatchResources, publicPoliceDispatches, vehicles, worldPlaces,
} from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { buscarCaminhoNaTx } from "./caminhos.js";
import { chaveItemDe } from "./internet.js";
import { morteVigente } from "./morte.js";
import {
  jurisdicaoPolicialAbrangeNaTx, membrosPoliciaisDePlantaoNaTx,
  validarRegraDespachoPolicial, type ConfiguracaoRegraDespachoPolicial,
  type MembroPolicialDePlantao,
} from "./pol2-escala.js";
import { selecionarTransporteNpcNaTx } from "./npc-transporte.js";

const MISSAO_INICIAL = "resposta_inicial";
const MEMBROS_RESERVADOS = ["reservado", "em_transito", "em_cena"] as const;

interface FonteOcorrenciaPolicial {
  sourceType: "incidente" | "emergencia";
  sourceId: string;
  occurrenceType: string;
  placeId: string;
  openedWorldMs: number;
  /** Gravidade declarada do incidente; NULL quando a fonte não possui o campo. */
  gravidadeRelatada: "leve" | "moderada" | "grave" | null;
}

/**
 * Ordenação ordinal explícita da gravidade que já existe no domínio C-S1.
 * Não infere risco, vítimas, evidências ou confiabilidade a partir da descrição;
 * fontes sem classificação registrada permanecem neutras.
 */
export function prioridadeGravidadeRelatada(valor: unknown): number {
  if (valor === "grave") return 3;
  if (valor === "moderada") return 2;
  if (valor === "leve") return 1;
  return 0;
}

interface CandidatoEquipe extends MembroPolicialDePlantao {
  placeIds: string[];
  routeIds: string[];
  vehicleIds: string[];
}

function objeto(valor: unknown): Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : {};
}

function motivoPendenteNaTx(
  tx: Tx, dispatchId: string, motivo: string, mundoMs: number,
  organId: string | null = null, priority: number | null = null,
) {
  const [anterior] = tx.select({
    campaignId: publicPoliceDispatches.campaignId,
    sourceType: publicPoliceDispatches.sourceType,
    sourceId: publicPoliceDispatches.sourceId,
    mission: publicPoliceDispatches.mission,
    motivoPendente: publicPoliceDispatches.motivoPendente,
  }).from(publicPoliceDispatches).where(eq(publicPoliceDispatches.id, dispatchId)).limit(1).all();

  tx.update(publicPoliceDispatches).set({
    organId, priority, status: "pendente", motivoPendente: motivo, updatedAt: new Date(),
  }).where(eq(publicPoliceDispatches.id, dispatchId)).run();

  // Uma linha de auditoria por mudança real de indisponibilidade; ticks
  // repetidos com o mesmo bloqueio não poluem o histórico.
  if (anterior && anterior.motivoPendente !== motivo) {
    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: null, campaignId: anterior.campaignId, guildId: null,
      action: "policia.despacho_indisponivel",
      detail: {
        dispatchId, sourceType: anterior.sourceType, sourceId: anterior.sourceId,
        mission: anterior.mission, motivoAnterior: anterior.motivoPendente,
        motivo, mundoMs,
      },
      createdAt: new Date(),
    }).run();
  }
}

function fontesAtivasNaTx(tx: Tx, campaignId: string): FonteOcorrenciaPolicial[] {
  const crimes = tx.select({
    id: incidents.id, occurrenceType: incidents.tipo, placeId: incidents.placeId,
    openedWorldMs: incidents.abertoMundoMs, gravidade: incidents.gravidade,
  }).from(incidents).where(and(
    eq(incidents.campaignId, campaignId),
    inArray(incidents.status, ["reportado", "em_atuacao"]),
  )).all().map((row) => ({
    sourceType: "incidente" as const, sourceId: row.id,
    occurrenceType: row.occurrenceType, placeId: row.placeId, openedWorldMs: row.openedWorldMs,
    gravidadeRelatada: row.gravidade === "leve" || row.gravidade === "moderada" || row.gravidade === "grave"
      ? row.gravidade as "leve" | "moderada" | "grave" : null,
  }));
  const chamados = tx.select({
    id: emergencyCalls.id, occurrenceType: emergencyCalls.tipo, placeId: emergencyCalls.placeId,
    openedWorldMs: emergencyCalls.abertoMundoMs,
  }).from(emergencyCalls).where(and(
    eq(emergencyCalls.campaignId, campaignId),
    eq(emergencyCalls.tipo, "seguranca"),
    inArray(emergencyCalls.status, ["aberto", "despachado", "em_campo"]),
  )).all().map((row) => ({
    sourceType: "emergencia" as const, sourceId: row.id,
    occurrenceType: row.occurrenceType, placeId: row.placeId, openedWorldMs: row.openedWorldMs,
    gravidadeRelatada: null,
  }));
  return [...crimes, ...chamados].sort((a, b) =>
    a.openedWorldMs - b.openedWorldMs || a.sourceType.localeCompare(b.sourceType)
      || a.sourceId.localeCompare(b.sourceId));
}

type CandidatoRegraPolicial = {
  organId: string;
  regraId: string;
  regra: ConfiguracaoRegraDespachoPolicial;
};

function regrasNaTx(
  tx: Tx, campaignId: string, organId: string, occurrenceType: string,
): { id: string; regra: ConfiguracaoRegraDespachoPolicial }[] {
  const rows = tx.select().from(publicOrganDispatchRules).where(and(
    eq(publicOrganDispatchRules.campaignId, campaignId),
    eq(publicOrganDispatchRules.organId, organId),
    eq(publicOrganDispatchRules.occurrenceType, occurrenceType),
    eq(publicOrganDispatchRules.status, "ativo"),
  )).orderBy(asc(publicOrganDispatchRules.mission), asc(publicOrganDispatchRules.id)).all();
  return rows.flatMap((row) => {
    const regra = validarRegraDespachoPolicial({
      occurrenceType: row.occurrenceType,
      mission: row.mission,
      requiredCargos: row.requiredCargos,
      requiredVehicleKinds: row.requiredVehicleKinds,
      requiredEquipmentKinds: row.requiredEquipmentKinds,
      allowedTransportModes: row.allowedTransportModes,
      priorityBase: row.priorityBase,
    });
    return regra ? [{ id: row.id, regra }] : [];
  });
}

function avaliarRegrasPorJurisdiçãoNaTx(
  tx: Tx, campaignId: string, fonte: FonteOcorrenciaPolicial, territoryId: string | null,
): { temJurisdicao: boolean; candidatos: CandidatoRegraPolicial[] } {
  const orgaos = tx.select({ id: publicOrgans.id }).from(publicOrgans).where(and(
    eq(publicOrgans.campaignId, campaignId), eq(publicOrgans.tipo, "policia"), eq(publicOrgans.status, "ativo"),
  )).orderBy(asc(publicOrgans.id)).all();
  const candidatos: CandidatoRegraPolicial[] = [];
  let temJurisdicao = false;
  for (const organ of orgaos) {
    if (!jurisdicaoPolicialAbrangeNaTx(tx, campaignId, organ.id, territoryId)) continue;
    temJurisdicao = true;
    for (const entrada of regrasNaTx(tx, campaignId, organ.id, fonte.occurrenceType)) {
      candidatos.push({ organId: organ.id, regraId: entrada.id, regra: entrada.regra });
    }
  }
  candidatos.sort((a, b) => b.regra.prioridadeBase - a.regra.prioridadeBase
    || a.regra.missao.localeCompare(b.regra.missao)
    || a.organId.localeCompare(b.organId)
    || a.regraId.localeCompare(b.regraId));
  return { temJurisdicao, candidatos };
}

/**
 * Um personagem só pode integrar um despacho policial ativo por campanha.
 * Inclui as atribuições C-S1/C-V2 legadas e reservas POL-2B, inclusive de
 * outro órgão: org_members permite que o mesmo NPC tenha vínculos distintos
 * com órgãos diferentes, enquanto o cursor de viagem é único no personagem.
 */
export function personagensOcupadosEmDespachosNaTx(
  tx: Tx, campaignId: string,
): Set<string> {
  const incidentes = tx.select({ characterId: incidents.despachadoParaId })
    .from(incidents).where(and(
      eq(incidents.campaignId, campaignId),
      eq(incidents.status, "em_atuacao"),
    )).all().map((row) => row.characterId);
  const chamadas = tx.select({ characterId: emergencyCalls.despachadoParaId })
    .from(emergencyCalls).where(and(
      eq(emergencyCalls.campaignId, campaignId),
      inArray(emergencyCalls.status, ["despachado", "em_campo"]),
      eq(emergencyCalls.despachadoParaTipo, "npc"),
    )).all().map((row) => row.characterId);
  const despachosPoliciais = tx.select({ characterId: publicPoliceDispatchMembers.characterId })
    .from(publicPoliceDispatchMembers).where(and(
      eq(publicPoliceDispatchMembers.campaignId, campaignId),
      inArray(publicPoliceDispatchMembers.status, [...MEMBROS_RESERVADOS]),
    )).all().map((row) => row.characterId);
  return new Set([...incidentes, ...chamadas, ...despachosPoliciais]
    .filter((id): id is string => typeof id === "string" && id.length > 0));
}

function candidatosDisponiveisNaTx(
  tx: Tx, campaignId: string, organId: string, mundoMs: number,
): MembroPolicialDePlantao[] {
  const ocupados = new Set(tx.select({ orgMemberId: publicPoliceDispatchMembers.orgMemberId })
    .from(publicPoliceDispatchMembers).where(and(
      eq(publicPoliceDispatchMembers.campaignId, campaignId),
      eq(publicPoliceDispatchMembers.organId, organId),
      inArray(publicPoliceDispatchMembers.status, [...MEMBROS_RESERVADOS]),
    )).all().map((row) => row.orgMemberId));
  const personagensOcupados = personagensOcupadosEmDespachosNaTx(tx, campaignId);
  return membrosPoliciaisDePlantaoNaTx(tx, campaignId, organId, mundoMs).filter((membro) => {
    if (ocupados.has(membro.orgMemberId)
      || personagensOcupados.has(membro.characterId)
      || !membro.currentPlaceId) return false;
    const [character] = tx.select({ data: characters.data }).from(characters).where(and(
      eq(characters.id, membro.characterId), eq(characters.campaignId, campaignId),
    )).limit(1).all();
    const viagem = objeto(objeto(character?.data).__viagem);
    return viagem.status !== "pendente" && viagem.status !== "em_transito";
  });
}

function caminhoDoMembroNaTx(
  tx: Tx, campaignId: string, origemId: string, destinoId: string,
): { placeIds: string[]; routeIds: string[] } | null {
  if (origemId === destinoId) return { placeIds: [destinoId], routeIds: [] };
  const caminho = buscarCaminhoNaTx(tx, campaignId, origemId, destinoId);
  return caminho.ok ? { placeIds: caminho.placeIds, routeIds: caminho.routeIds } : null;
}

function selecionarEquipeNaTx(
  tx: Tx, campaignId: string, organId: string, placeId: string, regra: ConfiguracaoRegraDespachoPolicial,
  mundoMs: number,
): CandidatoEquipe[] | null {
  const elegiveis = candidatosDisponiveisNaTx(tx, campaignId, organId, mundoMs);
  const selecionados: CandidatoEquipe[] = [];
  for (const cargo of regra.cargosObrigatorios) {
    const candidatos = elegiveis.filter((membro) =>
      membro.cargo === cargo && !selecionados.some((s) => s.orgMemberId === membro.orgMemberId),
    );
    let escolhido: CandidatoEquipe | null = null;
    for (const candidato of candidatos) {
      const caminho = caminhoDoMembroNaTx(tx, campaignId, candidato.currentPlaceId!, placeId);
      if (!caminho) continue;
      escolhido = { ...candidato, ...caminho, vehicleIds: [] };
      break;
    }
    if (!escolhido) return null;
    selecionados.push(escolhido);
  }
  return selecionados;
}

function recursosDisponiveisNaTx(tx: Tx, campaignId: string, organId: string) {
  const reservados = new Set(tx.select({ organResourceId: publicPoliceDispatchResources.organResourceId })
    .from(publicPoliceDispatchResources).where(and(
      eq(publicPoliceDispatchResources.campaignId, campaignId),
      eq(publicPoliceDispatchResources.status, "reservado"),
    )).all().map((row) => row.organResourceId));
  return tx.select().from(publicOrganResources).where(and(
    eq(publicOrganResources.campaignId, campaignId),
    eq(publicOrganResources.organId, organId),
    eq(publicOrganResources.status, "disponivel"),
  )).orderBy(asc(publicOrganResources.resourceType), asc(publicOrganResources.resourceId))
    .all().filter((row) => !reservados.has(row.id));
}

/**
 * Viatura de personagem só pode ser usada pelo próprio titular.
 * Viatura de frota empresarial não tem characterId: exige ownerId
 * apontando para empresa ativa da mesma campanha.
 */
export function veiculoPolicialElegivelNaTx(
  tx: Tx, campaignId: string, vehicleId: string, characterId: string, kind: string,
): boolean {
  const [vehicle] = tx.select().from(vehicles).where(and(
    eq(vehicles.id, vehicleId),
    eq(vehicles.campaignId, campaignId),
  )).limit(1).all();
  if (!vehicle || typeof vehicle.kind !== "string"
    || vehicle.kind.trim().toLowerCase() !== kind.trim().toLowerCase()) return false;

  if (vehicle.ownerType === "empresa") {
    if (!vehicle.ownerId || vehicle.characterId !== null) return false;
    return !!tx.select({ id: companies.id }).from(companies).where(and(
      eq(companies.id, vehicle.ownerId),
      eq(companies.campaignId, campaignId),
      eq(companies.status, "ativo"),
    )).limit(1).all()[0];
  }

  if (vehicle.characterId !== characterId) return false;
  if (vehicle.ownerType === "personagem") return vehicle.ownerId === characterId;
  if (vehicle.ownerType === null) return vehicle.ownerId === null || vehicle.ownerId === characterId;
  return false;
}

/** Revalida o vínculo e a titularidade de cada ativo reservado pelo despacho.
 * A associação administrativa pode mudar durante o deslocamento; a reserva
 * só permanece válida enquanto o ativo continuar disponível para o mesmo
 * agente que integra esta equipe. */
export function recursosDespachoPolicialValidosNaTx(
  tx: Tx, campaignId: string, dispatchId: string, organId: string, mundoMs: number,
): boolean {
  const [despacho] = tx.select({
    data: publicPoliceDispatches.data,
    organId: publicPoliceDispatches.organId,
    status: publicPoliceDispatches.status,
    placeId: publicPoliceDispatches.placeId,
  }).from(publicPoliceDispatches).where(and(
    eq(publicPoliceDispatches.id, dispatchId),
    eq(publicPoliceDispatches.campaignId, campaignId),
  )).limit(1).all();
  if (!despacho || despacho.organId !== organId
    || !["despachado", "em_transito", "em_cena"].includes(despacho.status)) return false;
  const [local] = tx.select({
    territoryId: worldPlaces.territoryId,
    arquivado: worldPlaces.arquivado,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.id, despacho.placeId),
    eq(worldPlaces.campaignId, campaignId),
  )).limit(1).all();
  if (!local || local.arquivado
    || !jurisdicaoPolicialAbrangeNaTx(tx, campaignId, organId, local.territoryId)) return false;
  const snapshot = objeto(despacho.data);
  const membrosObrigatorios = snapshot.membrosObrigatorios;
  const veiculosObrigatorios = snapshot.veiculosObrigatorios;
  const equipamentosObrigatorios = snapshot.equipamentosObrigatorios;
  if (!Array.isArray(membrosObrigatorios)
    || membrosObrigatorios.length === 0
    || !membrosObrigatorios.every((item) => typeof item === "string" && item.trim().length > 0)
    || new Set(membrosObrigatorios).size !== membrosObrigatorios.length
    || !Array.isArray(veiculosObrigatorios)
    || !veiculosObrigatorios.every((item) => typeof item === "string" && item.trim().length > 0)
    || !Array.isArray(equipamentosObrigatorios)
    || !equipamentosObrigatorios.every((item) => typeof item === "string" && item.trim().length > 0)) return false;

  // Não basta a reserva histórica existir: o agente ainda precisa
  // pertencer ao órgão ativo, manter o vínculo/membership e continuar
  // sendo um NPC jogável e vivo enquanto a equipe está em trânsito.
  const membros = tx.select({
    orgMemberId: publicPoliceDispatchMembers.orgMemberId,
    characterId: publicPoliceDispatchMembers.characterId,
    orgMemberStatus: orgMembers.status,
    orgMemberMembershipId: orgMembers.membershipId,
    characterMembershipId: characters.membershipId,
    membershipStatus: memberships.status,
    membershipCampaignId: memberships.campaignId,
    organStatus: publicOrgans.status,
    organTipo: publicOrgans.tipo,
    characterStatus: characters.status,
    characterIsNpc: characters.isNpc,
    characterData: characters.data,
  }).from(publicPoliceDispatchMembers)
    .innerJoin(orgMembers, and(
      eq(publicPoliceDispatchMembers.orgMemberId, orgMembers.id),
      eq(publicPoliceDispatchMembers.campaignId, orgMembers.campaignId),
      eq(publicPoliceDispatchMembers.organId, orgMembers.organId),
      eq(publicPoliceDispatchMembers.characterId, orgMembers.characterId),
    ))
    .innerJoin(publicOrgans, and(
      eq(publicPoliceDispatchMembers.organId, publicOrgans.id),
      eq(publicPoliceDispatchMembers.campaignId, publicOrgans.campaignId),
    ))
    .innerJoin(characters, and(
      eq(publicPoliceDispatchMembers.characterId, characters.id),
      eq(publicPoliceDispatchMembers.campaignId, characters.campaignId),
    ))
    .leftJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(publicPoliceDispatchMembers.campaignId, campaignId),
      eq(publicPoliceDispatchMembers.dispatchId, dispatchId),
      eq(publicPoliceDispatchMembers.organId, organId),
      inArray(publicPoliceDispatchMembers.status, [...MEMBROS_RESERVADOS]),
    )).all();
  if (membros.length !== membrosObrigatorios.length) return false;
  const idsMembrosAtuais = membros.map((membro) => membro.orgMemberId).sort();
  const idsMembrosEsperados = [...membrosObrigatorios].sort();
  if (idsMembrosAtuais.some((id, indice) => id !== idsMembrosEsperados[indice])) return false;
  // A reserva também depende do turno: a equipe não continua elegível
  // depois do fim da escala ou quando entra em vigor um afastamento.
  const escaladosAgora = new Set(membrosPoliciaisDePlantaoNaTx(tx, campaignId, organId, mundoMs)
    .map((membro) => membro.orgMemberId));
  if (membrosObrigatorios.some((id) => !escaladosAgora.has(id))) return false;
  for (const membro of membros) {
    if (membro.orgMemberStatus !== "ativo"
      || membro.organStatus !== "ativo"
      || membro.organTipo !== "policia"
      || (membro.characterStatus !== "aprovada" && membro.characterStatus !== "reaberta")
      || membro.characterIsNpc !== true
      || morteVigente(objeto(membro.characterData))
      || (membro.orgMemberMembershipId !== null
        && (membro.orgMemberMembershipId !== membro.characterMembershipId
          || membro.membershipCampaignId !== campaignId || membro.membershipStatus !== "ativo"))) {
      return false;
    }
  }
  const membrosPorId = new Map(membros.map((membro) => [membro.orgMemberId, membro]));

  const reservas = tx.select({
    resourceType: publicPoliceDispatchResources.resourceType,
    resourceId: publicPoliceDispatchResources.resourceId,
    reservaStatus: publicPoliceDispatchResources.status,
    organId: publicOrganResources.organId,
    resourceTypeAtual: publicOrganResources.resourceType,
    resourceIdAtual: publicOrganResources.resourceId,
    assignedOrgMemberId: publicOrganResources.assignedOrgMemberId,
    organResourceStatus: publicOrganResources.status,
  }).from(publicPoliceDispatchResources).innerJoin(publicOrganResources, and(
    eq(publicPoliceDispatchResources.organResourceId, publicOrganResources.id),
    eq(publicPoliceDispatchResources.campaignId, publicOrganResources.campaignId),
  )).where(and(
    eq(publicPoliceDispatchResources.campaignId, campaignId),
    eq(publicPoliceDispatchResources.dispatchId, dispatchId),
  )).all();

  // A quantidade e os tipos reservados precisam continuar cobrindo a regra
  // original. Ex.: excluir a linha do órgão apaga a reserva por FK CASCADE;
  // uma lista vazia não pode transformar recurso obrigatório em opcional.
  const veiculosPendentes = [...veiculosObrigatorios] as string[];
  const equipamentosPendentes = [...equipamentosObrigatorios] as string[];
  if (reservas.length !== veiculosPendentes.length + equipamentosPendentes.length) return false;

  for (const reserva of reservas) {
    if (reserva.reservaStatus !== "reservado"
      || reserva.organResourceStatus !== "disponivel"
      || reserva.organId !== organId
      || reserva.resourceType !== reserva.resourceTypeAtual
      || reserva.resourceId !== reserva.resourceIdAtual
      || !reserva.assignedOrgMemberId) return false;

    const membro = membrosPorId.get(reserva.assignedOrgMemberId);
    if (!membro) return false;

    if (reserva.resourceType === "veiculo") {
      const indice = veiculosPendentes.findIndex((kind) =>
        veiculoPolicialElegivelNaTx(tx, campaignId, reserva.resourceId, membro.characterId, kind));
      if (indice < 0) return false;
      veiculosPendentes.splice(indice, 1);
    } else if (reserva.resourceType === "equipamento") {
      const [ativo] = tx.select({
        characterId: equipmentEntries.characterId,
        kind: equipmentEntries.kind,
        data: equipmentEntries.data,
      }).from(equipmentEntries).innerJoin(characters, and(
        eq(equipmentEntries.characterId, characters.id),
        eq(characters.campaignId, campaignId),
      )).where(eq(equipmentEntries.id, reserva.resourceId)).limit(1).all();
      if (!ativo || ativo.characterId !== membro.characterId) return false;
      const regraKey = chaveItemDe(ativo.data).regraKey;
      const indice = equipamentosPendentes.findIndex((kind) => ativo.kind === kind || regraKey === kind);
      if (indice < 0) return false;
      equipamentosPendentes.splice(indice, 1);
    } else if (reserva.resourceType === "inventario") {
      const [ativo] = tx.select({
        characterId: inventoryEntries.characterId,
        quantity: inventoryEntries.quantity,
        category: inventoryEntries.category,
        data: inventoryEntries.data,
      }).from(inventoryEntries).innerJoin(characters, and(
        eq(inventoryEntries.characterId, characters.id),
        eq(characters.campaignId, campaignId),
      )).where(eq(inventoryEntries.id, reserva.resourceId)).limit(1).all();
      if (!ativo || ativo.characterId !== membro.characterId || ativo.quantity <= 0) return false;
      const regraKey = chaveItemDe(ativo.data).regraKey;
      const indice = equipamentosPendentes.findIndex((kind) => ativo.category === kind || regraKey === kind);
      if (indice < 0) return false;
      equipamentosPendentes.splice(indice, 1);
    } else {
      return false;
    }
  }
  return veiculosPendentes.length === 0 && equipamentosPendentes.length === 0;
}

function selecionarRecursosNaTx(
  tx: Tx, campaignId: string, membros: CandidatoEquipe[], recursos: ReturnType<typeof recursosDisponiveisNaTx>,
  regra: ConfiguracaoRegraDespachoPolicial,
): typeof publicOrganResources.$inferSelect[] | null {
  const recursosSelecionados: typeof publicOrganResources.$inferSelect[] = [];
  const membrosPorId = new Map(membros.map((m) => [m.orgMemberId, m]));
  for (const kind of regra.veiculosObrigatorios) {
    let escolhido: typeof publicOrganResources.$inferSelect | null = null;
    for (const recurso of recursos) {
      if (recurso.resourceType !== "veiculo" || !recurso.assignedOrgMemberId) continue;
      const membro = membrosPorId.get(recurso.assignedOrgMemberId);
      if (!membro || recursosSelecionados.some((r) => r.id === recurso.id)) continue;
      if (veiculoPolicialElegivelNaTx(tx, campaignId, recurso.resourceId, membro.characterId, kind)) {
        escolhido = recurso;
        membro.vehicleIds.push(recurso.resourceId);
        break;
      }
    }
    if (!escolhido) return null;
    recursosSelecionados.push(escolhido);
  }
  for (const kind of regra.equipamentosObrigatorios) {
    let escolhido: typeof publicOrganResources.$inferSelect | null = null;
    for (const recurso of recursos) {
      if ((recurso.resourceType !== "equipamento" && recurso.resourceType !== "inventario")
        || !recurso.assignedOrgMemberId
        || recursosSelecionados.some((r) => r.id === recurso.id)) continue;
      const membro = membrosPorId.get(recurso.assignedOrgMemberId);
      if (!membro) continue;
      if (recurso.resourceType === "equipamento") {
        const [asset] = tx.select().from(equipmentEntries).innerJoin(characters, and(
          eq(equipmentEntries.characterId, characters.id), eq(characters.campaignId, campaignId),
        )).where(eq(equipmentEntries.id, recurso.resourceId)).limit(1).all();
        if (!asset || asset.equipment_entries.characterId !== membro.characterId) continue;
        const regraKey = chaveItemDe(asset.equipment_entries.data).regraKey;
        if (asset.equipment_entries.kind !== kind && regraKey !== kind) continue;
      } else {
        const [asset] = tx.select().from(inventoryEntries).innerJoin(characters, and(
          eq(inventoryEntries.characterId, characters.id), eq(characters.campaignId, campaignId),
        )).where(eq(inventoryEntries.id, recurso.resourceId)).limit(1).all();
        if (!asset || asset.inventory_entries.characterId !== membro.characterId || asset.inventory_entries.quantity <= 0) continue;
        const regraKey = chaveItemDe(asset.inventory_entries.data).regraKey;
        if (asset.inventory_entries.category !== kind && regraKey !== kind) continue;
      }
      escolhido = recurso;
      break;
    }
    if (!escolhido) return null;
    recursosSelecionados.push(escolhido);
  }
  return recursosSelecionados;
}

function tentativaDespachoNaTx(
  tx: Tx, campaignId: string, dispatchId: string, fonte: FonteOcorrenciaPolicial,
  organId: string, regraId: string, regra: ConfiguracaoRegraDespachoPolicial, mundoMs: number,
): { ok: true; emCena: boolean } | { ok: false; motivo: string } {
  const equipe = selecionarEquipeNaTx(tx, campaignId, organId, fonte.placeId, regra, mundoMs);
  if (!equipe) return { ok: false, motivo: "equipe_ou_rota_NAV_indisponivel" };
  const recursos = selecionarRecursosNaTx(
    tx, campaignId, equipe, recursosDisponiveisNaTx(tx, campaignId, organId), regra,
  );
  if (!recursos) return { ok: false, motivo: "recurso_obrigatorio_indisponivel" };

  // Pré-valida ETA/modalidade real antes de reservar. A mesma lista é guardada
  // na viagem e revalidada no tick em que o motor NPC a inicia.
  for (const membro of equipe) {
    if (membro.routeIds.length === 0) continue;
    const opcao = selecionarTransporteNpcNaTx(
      tx, campaignId, membro.characterId, membro.currentPlaceId!, fonte.placeId,
      membro.placeIds, membro.routeIds, mundoMs,
      regra.transportesPermitidos, membro.vehicleIds.length ? membro.vehicleIds : undefined,
    );
    if (!opcao) return { ok: false, motivo: "sem_modalidade_com_ETA_e_recurso_permitidos" };
  }

  const agora = new Date();
  const membrosEmCena = equipe.filter((m) => m.routeIds.length === 0).length;
  const dispatchStatus = membrosEmCena === equipe.length ? "em_cena" : "despachado";
  tx.update(publicPoliceDispatches).set({
    organId, priority: regra.prioridadeBase, status: dispatchStatus, motivoPendente: null,
    despachadoMundoMs: mundoMs, chegadaMundoMs: dispatchStatus === "em_cena" ? mundoMs : null,
    data: {
      regraId,
      aceitoMundoMs: mundoMs,
      aceite: "automatico_por_alocacao",
      gravidadeRelatada: fonte.gravidadeRelatada,
      transportesPermitidos: regra.transportesPermitidos,
      membrosObrigatorios: equipe.map((membro) => membro.orgMemberId).sort(),
      veiculosObrigatorios: regra.veiculosObrigatorios,
      equipamentosObrigatorios: regra.equipamentosObrigatorios,
    },
    updatedAt: agora,
  }).where(eq(publicPoliceDispatches.id, dispatchId)).run();

  for (const membro of equipe) {
    const naCena = membro.routeIds.length === 0;
    tx.insert(publicPoliceDispatchMembers).values({
      id: crypto.randomUUID(), campaignId, dispatchId, organId,
      orgMemberId: membro.orgMemberId, characterId: membro.characterId,
      origemPlaceId: membro.currentPlaceId,
      placeIds: membro.placeIds, routeIds: membro.routeIds,
      status: naCena ? "em_cena" : "reservado",
      data: { transportesPermitidos: regra.transportesPermitidos, vehicleIds: membro.vehicleIds },
      createdAt: agora, updatedAt: agora,
    }).run();
    if (!naCena) {
      const [character] = tx.select({ data: characters.data }).from(characters).where(and(
        eq(characters.id, membro.characterId), eq(characters.campaignId, campaignId),
      )).limit(1).all();
      const data = objeto(character?.data);
      tx.update(characters).set({
        data: {
          ...data,
          __viagem: {
            status: "pendente", finalidade: "policial", policeDispatchId: dispatchId,
            destinoPlaceId: fonte.placeId, placeIds: membro.placeIds, routeIds: membro.routeIds,
            passo: 0, inicioMundoMs: null, transportesPermitidos: regra.transportesPermitidos,
            vehicleIds: membro.vehicleIds, motivo: "despacho_policial",
          },
        },
        updatedAt: agora,
      }).where(and(eq(characters.id, membro.characterId), eq(characters.campaignId, campaignId))).run();
    }
  }
  for (const recurso of recursos) {
    tx.insert(publicPoliceDispatchResources).values({
      id: crypto.randomUUID(), campaignId, dispatchId, organResourceId: recurso.id,
      resourceType: recurso.resourceType, resourceId: recurso.resourceId,
      status: "reservado", createdAt: agora, updatedAt: agora,
    }).run();
  }
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "policia.despacho_aceito",
    detail: {
      dispatchId, organId, sourceType: fonte.sourceType, sourceId: fonte.sourceId,
      mission: regra.missao, membros: equipe.map((m) => m.orgMemberId),
      aceite: "automatico_por_alocacao", mundoMs,
    },
    createdAt: agora,
  }).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "policia.despacho_criado",
    detail: { dispatchId, organId, sourceType: fonte.sourceType, sourceId: fonte.sourceId,
      occurrenceType: fonte.occurrenceType, mission: regra.missao, membros: equipe.map((m) => m.orgMemberId),
      recursos: recursos.map((r) => ({ type: r.resourceType, id: r.resourceId })) },
    createdAt: agora,
  }).run();
  return { ok: true, emCena: dispatchStatus === "em_cena" };
}

/**
 * Fecha despachos cujo chamado de origem terminou. A reserva é liberada no
 * mesmo avanço que observa a resolução/cancelamento; os estados terminais
 * impedem replay e dupla liberação.
 */
export function reconciliarDespachosEncerradosNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
): number {
  const abertos = tx.select().from(publicPoliceDispatches).where(and(
    eq(publicPoliceDispatches.campaignId, campaignId),
    inArray(publicPoliceDispatches.status, [
      "pendente", "despachado", "em_transito", "em_cena",
    ]),
  )).orderBy(asc(publicPoliceDispatches.abertoMundoMs), asc(publicPoliceDispatches.id)).all();
  let encerrados = 0;
  for (const dispatch of abertos) {
    let statusFinal: "concluido" | "cancelado" | null = null;
    let motivoFinal: string | null = null;
    // A perda do órgão de um despacho já despachado é causa terminal
    // prioritária. Mesmo que o chamado de origem tenha sido resolvido no
    // mesmo avanço, não existe órgão responsável para concluir esse despacho.
    // Despachos pendentes sem órgão continuam válidos enquanto aguardam configuração.
    if (dispatch.status !== "pendente" && !dispatch.organId) {
      statusFinal = "cancelado";
      motivoFinal = "orgao_policia_inexistente";
    } else if (dispatch.sourceType === "incidente") {
      const [fonte] = tx.select({ status: incidents.status })
        .from(incidents).where(and(
          eq(incidents.id, dispatch.sourceId),
          eq(incidents.campaignId, campaignId),
        )).limit(1).all();
      if (!fonte) { statusFinal = "cancelado"; motivoFinal = "ocorrencia_inexistente"; }
      else if (fonte.status === "resolvido") statusFinal = "concluido";
      else if (fonte.status === "arquivado") { statusFinal = "cancelado"; motivoFinal = "ocorrencia_arquivada"; }
    } else if (dispatch.sourceType === "emergencia") {
      const [fonte] = tx.select({ status: emergencyCalls.status })
        .from(emergencyCalls).where(and(
          eq(emergencyCalls.id, dispatch.sourceId),
          eq(emergencyCalls.campaignId, campaignId),
        )).limit(1).all();
      if (!fonte) { statusFinal = "cancelado"; motivoFinal = "chamada_inexistente"; }
      else if (fonte.status === "resolvido") statusFinal = "concluido";
      else if (fonte.status === "cancelado") { statusFinal = "cancelado"; motivoFinal = "chamada_cancelada"; }
    } else {
      statusFinal = "cancelado";
      motivoFinal = "origem_de_despacho_invalida";
    }
    if (!statusFinal && dispatch.organId
      && !recursosDespachoPolicialValidosNaTx(tx, campaignId, dispatch.id, dispatch.organId, mundoMs)) {
      // Aplica também em_cena: o agente não permanece reservado após o
      // fim do turno ou quando deixa de satisfazer os requisitos da equipe.
      statusFinal = "cancelado";
      motivoFinal = "equipe_ou_recurso_indisponivel";
    }
    if (!statusFinal) continue;

    const estadoReserva = statusFinal === "concluido" ? "liberado" : "cancelado";
    tx.update(publicPoliceDispatchMembers).set({ status: estadoReserva, updatedAt: new Date() })
      .where(and(
        eq(publicPoliceDispatchMembers.campaignId, campaignId),
        eq(publicPoliceDispatchMembers.dispatchId, dispatch.id),
        inArray(publicPoliceDispatchMembers.status, ["reservado", "em_transito", "em_cena"]),
      )).run();
    tx.update(publicPoliceDispatchResources).set({ status: estadoReserva, updatedAt: new Date() })
      .where(and(
        eq(publicPoliceDispatchResources.campaignId, campaignId),
        eq(publicPoliceDispatchResources.dispatchId, dispatch.id),
        eq(publicPoliceDispatchResources.status, "reservado"),
      )).run();

    const dados = dispatch.data && typeof dispatch.data === "object" && !Array.isArray(dispatch.data)
      ? dispatch.data as Record<string, unknown> : {};
    tx.update(publicPoliceDispatches).set({
      status: statusFinal,
      motivoPendente: null,
      data: {
        ...dados,
        encerradoMundoMs: mundoMs,
        resultadoEncerramento: statusFinal,
        ...(motivoFinal ? { motivoEncerramento: motivoFinal } : {}),
      },
      updatedAt: new Date(),
    }).where(and(
      eq(publicPoliceDispatches.id, dispatch.id),
      inArray(publicPoliceDispatches.status, ["pendente", "despachado", "em_transito", "em_cena"]),
    )).run();

    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
      action: statusFinal === "concluido" ? "policia.despacho_concluido" : "policia.despacho_cancelado",
      detail: { dispatchId: dispatch.id, sourceType: dispatch.sourceType, sourceId: dispatch.sourceId,
        mission: dispatch.mission, motivo: motivoFinal, mundoMs },
      createdAt: new Date(),
    }).run();
    encerrados++;
  }
  return encerrados;
}

/** Cria/atualiza fila e tenta reservar uma equipe real, sempre dentro da tx do relógio. */
export function materializarDespachosPoliciaisNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
): { avaliados: number; despachados: number; pendentes: number } {
  reconciliarDespachosEncerradosNaTx(tx, campaignId, mundoMs);
  const fontes = fontesAtivasNaTx(tx, campaignId);
  const tarefas: {
    fonte: FonteOcorrenciaPolicial;
    lugar: { territoryId: string | null; arquivado: boolean } | null;
    temJurisdicao: boolean;
    missao: string;
    candidatos: CandidatoRegraPolicial[];
    prioridade: number | null;
  }[] = [];

  for (const fonte of fontes) {
    const [lugar] = tx.select({
      territoryId: worldPlaces.territoryId,
      arquivado: worldPlaces.arquivado,
    }).from(worldPlaces).where(and(
      eq(worldPlaces.id, fonte.placeId),
      eq(worldPlaces.campaignId, campaignId),
    )).limit(1).all();
    const avaliacao = lugar && !lugar.arquivado
      ? avaliarRegrasPorJurisdiçãoNaTx(tx, campaignId, fonte, lugar.territoryId)
      : { temJurisdicao: false, candidatos: [] as CandidatoRegraPolicial[] };

    // Cada missão configurada é uma tarefa idempotente própria. Quando não
    // existe uma regra válida, mantém-se uma única tarefa inicial pendente
    // para expor a ausência de configuração, sem inventar uma missão.
    const porMissao = new Map<string, CandidatoRegraPolicial[]>();
    for (const candidato of avaliacao.candidatos) {
      const lista = porMissao.get(candidato.regra.missao) ?? [];
      lista.push(candidato);
      porMissao.set(candidato.regra.missao, lista);
    }
    if (porMissao.size === 0) {
      tarefas.push({
        fonte, lugar: lugar ?? null, temJurisdicao: avaliacao.temJurisdicao,
        missao: MISSAO_INICIAL, candidatos: [], prioridade: null,
      });
    } else {
      for (const [missao, candidatos] of porMissao) {
        tarefas.push({
          fonte, lugar: lugar ?? null, temJurisdicao: avaliacao.temJurisdicao,
          missao, candidatos, prioridade: candidatos[0]?.regra.prioridadeBase ?? null,
        });
      }
    }
  }

  // Ocorrências e missões de maior prioridade recebem recursos primeiro;
  // empate preserva antiguidade e chaves determinísticas.
  tarefas.sort((a, b) =>
    prioridadeGravidadeRelatada(b.fonte.gravidadeRelatada)
      - prioridadeGravidadeRelatada(a.fonte.gravidadeRelatada)
    || (b.prioridade ?? 0) - (a.prioridade ?? 0)
    || a.fonte.openedWorldMs - b.fonte.openedWorldMs
    || a.fonte.sourceType.localeCompare(b.fonte.sourceType)
    || a.fonte.sourceId.localeCompare(b.fonte.sourceId)
    || a.missao.localeCompare(b.missao));

  let despachados = 0, pendentes = 0;
  for (const tarefa of tarefas) {
    const { fonte, lugar, temJurisdicao, candidatos, prioridade, missao } = tarefa;
    const [existente] = tx.select().from(publicPoliceDispatches).where(and(
      eq(publicPoliceDispatches.campaignId, campaignId),
      eq(publicPoliceDispatches.sourceType, fonte.sourceType),
      eq(publicPoliceDispatches.sourceId, fonte.sourceId),
      eq(publicPoliceDispatches.mission, missao),
    )).limit(1).all();
    if (existente && existente.status !== "pendente") continue;

    let dispatchId = existente?.id;
    if (!dispatchId) {
      dispatchId = crypto.randomUUID();
      tx.insert(publicPoliceDispatches).values({
        id: dispatchId, campaignId, organId: null,
        sourceType: fonte.sourceType, sourceId: fonte.sourceId,
        occurrenceType: fonte.occurrenceType, mission: missao,
        placeId: fonte.placeId, priority: null, status: "pendente",
        motivoPendente: "avaliacao_inicial",
        abertoMundoMs: fonte.openedWorldMs,
        data: { gravidadeRelatada: fonte.gravidadeRelatada },
        createdAt: new Date(), updatedAt: new Date(),
      }).run();
    }
    if (!lugar || lugar.arquivado) {
      motivoPendenteNaTx(tx, dispatchId, "local_da_ocorrencia_indisponivel", mundoMs);
      pendentes++;
      continue;
    }
    let motivo = !temJurisdicao ? "sem_jurisdicao_policial_ativa"
      : candidatos.length === 0 ? "regra_despacho_ausente_ou_invalida"
      : "equipe_ou_rota_NAV_indisponivel";
    let enviado = false;
    for (const candidato of candidatos) {
      try {
        const resultado = tx.transaction((sub) => tentativaDespachoNaTx(
          sub, campaignId, dispatchId!, fonte, candidato.organId, candidato.regraId, candidato.regra, mundoMs,
        ));
        if (resultado.ok) { enviado = true; break; }
        motivo = resultado.motivo;
      } catch (erro) {
        // Savepoint desfaz toda reserva parcial se outro despacho ganhou a corrida.
        motivo = String(erro).includes("UNIQUE") || String(erro).includes("constraint")
          ? "recurso_ou_agente_reservado_concorrentemente"
          : "falha_ao_reservar_equipe_ou_recurso";
      }
    }
    if (enviado) despachados++;
    else {
      motivoPendenteNaTx(tx, dispatchId, motivo, mundoMs, null, prioridade);
      pendentes++;
    }
  }
  return { avaliados: fontes.length, despachados, pendentes };
}

/** Atualiza o estado de chegada somente depois do avanço físico do motor NPC. */
export function materializarChegadasDespachosPoliciaisNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
): number {
  const dispatches = tx.select().from(publicPoliceDispatches).where(and(
    eq(publicPoliceDispatches.campaignId, campaignId),
    inArray(publicPoliceDispatches.status, ["despachado", "em_transito"]),
  )).orderBy(asc(publicPoliceDispatches.abertoMundoMs), asc(publicPoliceDispatches.id)).all();
  let chegadas = 0;
  for (const dispatch of dispatches) {
    const membros = tx.select().from(publicPoliceDispatchMembers).where(and(
      eq(publicPoliceDispatchMembers.campaignId, campaignId),
      eq(publicPoliceDispatchMembers.dispatchId, dispatch.id),
      inArray(publicPoliceDispatchMembers.status, ["reservado", "em_transito", "em_cena"]),
    )).all();
    if (membros.length === 0) continue;
    let emCena = 0, emTransito = 0;
    for (const membro of membros) {
      if (membro.status === "em_cena") { emCena++; continue; }
      const [character] = tx.select({ data: characters.data, currentPlaceId: characters.currentPlaceId })
        .from(characters).where(and(eq(characters.id, membro.characterId), eq(characters.campaignId, campaignId)))
        .limit(1).all();
      const viagem = objeto(objeto(character?.data).__viagem);
      if (character?.currentPlaceId === dispatch.placeId && viagem.policeDispatchId === dispatch.id
        && viagem.status === "concluida") {
        tx.update(publicPoliceDispatchMembers).set({ status: "em_cena", updatedAt: new Date() })
          .where(eq(publicPoliceDispatchMembers.id, membro.id)).run();
        emCena++;
      } else if (viagem.policeDispatchId === dispatch.id && viagem.status === "em_transito") {
        if (membro.status !== "em_transito") {
          tx.update(publicPoliceDispatchMembers).set({ status: "em_transito", updatedAt: new Date() })
            .where(eq(publicPoliceDispatchMembers.id, membro.id)).run();
        }
        emTransito++;
      }
    }
    if (emCena === membros.length) {
      tx.update(publicPoliceDispatches).set({
        status: "em_cena", chegadaMundoMs: mundoMs, motivoPendente: null, updatedAt: new Date(),
      }).where(eq(publicPoliceDispatches.id, dispatch.id)).run();
      tx.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
        action: "policia.equipe_chegou",
        detail: { dispatchId: dispatch.id, organId: dispatch.organId, placeId: dispatch.placeId },
        createdAt: new Date(),
      }).run();
      chegadas++;
    } else if (emTransito > 0 && dispatch.status !== "em_transito") {
      tx.update(publicPoliceDispatches).set({ status: "em_transito", updatedAt: new Date() })
        .where(eq(publicPoliceDispatches.id, dispatch.id)).run();
    }
  }
  return chegadas;
}
