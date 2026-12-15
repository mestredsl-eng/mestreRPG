// C-S1 (#411, contrato contratos-iii): incidentes de segurança —
// despacho de NPC-segurança (employments cargo guarda|policial na
// empresa com data.app_seguranca) espelhando o padrão C-V2; resolução
// por ticks do relógio com rateio fail-soft (erário do território →
// chamador → empresa absorve); gravidade 'grave' abre legal_case
// C-J1 automático na resolução. Tudo NaTx; dinheiro via pernaFolha.
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  campaigns, characters, companies, employments, financialAccounts,
  incidents, legalCases, worldPlaces,
} from "../db/schema.js";
import { contaCorrentePersonagemNaTx, pernaFolha, type Tx } from "./folha.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { campanhaDataNaTx } from "./emergencia.js";

export const TIPOS_INCIDENTE = ["roubo", "assalto", "vandalismo", "perturbacao"] as const;
export const GRAVIDADES_INCIDENTE = ["leve", "moderada", "grave"] as const;
export const STATUS_INCIDENTE_ATIVOS = ["reportado", "em_atuacao"] as const;
export const CARGOS_SEGURANCA = ["guarda", "policial"] as const;

const TICKS_RESOLUCAO_PADRAO = 3;

type IncidenteRow = typeof incidents.$inferSelect;
type CompanyRow = typeof companies.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

const custosDe = (i: IncidenteRow): Record<string, unknown> =>
  ((i.custos ?? {}) as Record<string, unknown>);

/** Empresa de segurança: companies.data.app_seguranca — `true`
 *  atende todos os tipos; array/objeto {tipos:[...]} restringe
 *  (mesma semântica app_emergencia/app_banco). Exatamente uma por
 *  tipo — ausente → 'ausente', >1 → 'ambigua'. */
export function empresaSegurancaNaTx(
  tx: Tx, campaignId: string, tipo: string,
): { company: CompanyRow; conta: ContaRow } | "ausente" | "ambigua" | "sem_conta" {
  const rows = tx.select().from(companies).where(and(
    eq(companies.campaignId, campaignId), eq(companies.status, "ativo"),
  )).all().filter((c) => {
    const flag = (c.data ?? {}) as Record<string, unknown>;
    const f = flag.app_seguranca;
    if (f === true) return true;
    if (Array.isArray(f)) return f.includes(tipo);
    if (f && typeof f === "object") {
      const tipos = (f as Record<string, unknown>).tipos;
      return Array.isArray(tipos) ? tipos.includes(tipo) : false;
    }
    return false;
  });
  if (!rows.length) return "ausente";
  if (rows.length > 1) return "ambigua";
  const company = rows[0];
  const conta = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.companyId, company.id),
  )).all();
  if (!conta.length) return "sem_conta";
  if (conta.length > 1) return "ambigua";
  return { company, conta: conta[0] };
}

/** Custo snapshot: company.data.custo_seguranca primeiro, fallback
 *  campaign.settings.custo_seguranca — formato
 *  {por_tipo:{roubo:N,...}, padrao:N}. Ausente → null (nunca inventa). */
export function custoIncidenteCentsNaTx(
  tx: Tx, campaignId: string, company: CompanyRow | null, tipo: string,
): number | null {
  const camp = campanhaDataNaTx(tx, campaignId);
  const emp = company ? ((company.data ?? {}) as Record<string, unknown>).custo_seguranca as Record<string, unknown> | undefined : undefined;
  const campCusto = camp.custo_seguranca as Record<string, unknown> | undefined;
  const src = (emp && typeof emp === "object") ? emp : (campCusto ?? {});
  const porTipo = src.por_tipo as Record<string, unknown> | undefined;
  const v = porTipo?.[tipo] ?? src.padrao;
  return typeof v === "number" && v > 0 ? Math.round(v) : null;
}

/** NPC-segurança disponível: employment ATIVO na empresa +
 *  is_npc + cargo guarda|policial + nenhuma incidente ativa
 *  despachada a ele. Determinístico (employment.createdAt, char.id). */
export function npcSegurancaDisponivelNaTx(
  tx: Tx, campaignId: string, segurancaCompanyId: string, excetoIncidenteId?: string,
): typeof characters.$inferSelect | null {
  const rows = tx.select({ character: characters, employmentId: employments.id, empCreated: employments.createdAt })
    .from(employments)
    .innerJoin(characters, eq(characters.id, employments.characterId))
    .where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.companyId, segurancaCompanyId),
      eq(employments.status, "ativo"),
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
      inArray(employments.cargo, [...CARGOS_SEGURANCA]),
    )).all()
    .sort((x, y) => (x.empCreated?.getTime() ?? 0) - (y.empCreated?.getTime() ?? 0) || x.character.id.localeCompare(y.character.id));
  for (const r of rows) {
    const ocupado = tx.select({ id: incidents.id }).from(incidents)
      .where(and(
        eq(incidents.campaignId, campaignId),
        eq(incidents.despachadoParaId, r.character.id),
        inArray(incidents.status, [...STATUS_INCIDENTE_ATIVOS]),
        ...(excetoIncidenteId ? [sql`${incidents.id} != ${excetoIncidenteId}`] : []),
      )).limit(1).all()[0];
    if (!ocupado) return r.character;
  }
  return null;
}

/** Despacha o incidente se houver NPC livre — 'reportado'→'em_atuacao'.
 *  Sem empresa/NPC → false (permanece 'reportado'; próximo tick tenta). */
export function despacharIncidenteNaTx(
  tx: Tx, inc: IncidenteRow, mundoMs: number,
): boolean {
  if (inc.status !== "reportado") return false;
  const op = empresaSegurancaNaTx(tx, inc.campaignId, inc.tipo);
  if (op === "ausente" || op === "ambigua" || op === "sem_conta") return false;
  const npc = npcSegurancaDisponivelNaTx(tx, inc.campaignId, op.company.id, inc.id);
  if (!npc) return false;
  tx.update(incidents).set({
    status: "em_atuacao",
    despachadoParaId: npc.id,
    data: {
      ...((inc.data ?? {}) as Record<string, unknown>),
      despachado_mundo_ms: mundoMs,
      ticks: 0,
      seguranca_company_id: op.company.id,
    },
    updatedAt: new Date(),
  }).where(and(eq(incidents.id, inc.id), eq(incidents.status, "reportado"))).run();
  return true;
}

/** Rateio do custo na resolução — fail-soft idêntico a
 *  ratearCustoEmergenciaNaTx: erário do território do place → conta
 *  do chamador/vítima → empresa absorve; insuficiência marca
 *  cobranca_pendente e o incidente resolve mesmo assim. */
function ratearCustoIncidenteNaTx(tx: Tx, inc: IncidenteRow, actorId: string | null) {
  const custos = custosDe(inc);
  const custoCents = typeof custos.valor_cents === "number" ? custos.valor_cents : null;
  if (!custoCents || custoCents <= 0) return;
  if (custos.rateado_para || custos.cobranca_pendente === true) return;
  const op = empresaSegurancaNaTx(tx, inc.campaignId, inc.tipo);
  if (op === "ausente" || op === "ambigua" || op === "sem_conta") return;
  const place = tx.select({ territoryId: worldPlaces.territoryId })
    .from(worldPlaces).where(eq(worldPlaces.id, inc.placeId)).get();
  let pagadora: ContaRow | null = null;
  let pagadorRotulo = "";
  if (place?.territoryId) {
    const erarios = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, inc.campaignId),
      eq(financialAccounts.type, "tesouraria"),
      eq(financialAccounts.territoryId, place.territoryId),
    )).all();
    if (erarios.length === 1) { pagadora = erarios[0]; pagadorRotulo = "erario"; }
  }
  if (!pagadora && inc.characterId) {
    const conta = contaCorrentePersonagemNaTx(tx, inc.campaignId, inc.characterId);
    if (typeof conta !== "string") { pagadora = conta; pagadorRotulo = "chamador"; }
  }
  if (!pagadora) {
    tx.update(incidents).set({
      custos: { ...custos, rateado_para: "operadora" }, updatedAt: new Date(),
    }).where(eq(incidents.id, inc.id)).run();
    return;
  }
  if (pagadora.balanceCents < custoCents) {
    tx.update(incidents).set({
      custos: { ...custos, cobranca_pendente: true }, updatedAt: new Date(),
    }).where(eq(incidents.id, inc.id)).run();
    return;
  }
  const base = `seguranca:${inc.id}`;
  pernaFolha(tx, pagadora.id, inc.campaignId, {
    kind: "seguranca_incidente", amountCents: -custoCents,
    requestId: `${base}:debito`, counterparty: op.company.id, createdBy: actorId,
  });
  pernaFolha(tx, op.conta.id, inc.campaignId, {
    kind: "seguranca_incidente", amountCents: custoCents,
    requestId: `${base}:credito`, counterparty: pagadora.id, createdBy: actorId,
  });
  tx.update(incidents).set({
    custos: { ...custos, rateado_para: pagadorRotulo }, updatedAt: new Date(),
  }).where(eq(incidents.id, inc.id)).run();
}

/** Incidente grave → legal_case C-J1 automático na resolução:
 *  criminal, autor = vítima/reportador, réu indeterminado (V1 —
 *  investigação é V2). Idempotente via custos.legal_case_id. */
function abrirCasoGraveNaTx(tx: Tx, inc: IncidenteRow, placeTerritoryId: string | null) {
  // Re-lê NaTx: o rateio pode ter acabado de gravar rateado_para —
  // escrever sobre a row stale perderia o merge de custos.
  const fresco = tx.select().from(incidents).where(eq(incidents.id, inc.id)).get() ?? inc;
  const custos = custosDe(fresco);
  if (custos.legal_case_id || fresco.gravidade !== "grave") return;
  const id = crypto.randomUUID();
  const agora = new Date();
  tx.insert(legalCases).values({
    id, campaignId: inc.campaignId,
    territoryId: placeTerritoryId,
    autorCharacterId: inc.characterId,
    reuCharacterId: null, reuCompanyId: null,
    tipo: "criminal", status: "aberto",
    titulo: `Incidente grave — ${inc.tipo}`,
    descricao: inc.descricao ?? null,
    procedureId: inc.procedureId,
    data: { origem: "seguranca_incident", incident_id: inc.id },
    createdAt: agora, updatedAt: agora,
  }).run();
  const caso = tx.select().from(legalCases).where(eq(legalCases.id, id)).get()!;
  registrarEventoCivil(tx, {
    campaignId: inc.campaignId, acao: "justica.acao_aberta",
    entidade: "legal_case" as never, entidadeId: caso.id, antes: null,
    depois: { status: caso.status, tipo: caso.tipo, territoryId: caso.territoryId },
  });
  tx.update(incidents).set({
    custos: { ...custos, legal_case_id: id }, updatedAt: new Date(),
  }).where(eq(incidents.id, inc.id)).run();
}

/** Materialização temporal no hook do relógio (mesma tx — padrão
 *  materializarEmergenciasNaTx): 'reportado' tenta despacho;
 *  'em_atuacao' ticks++ → 'resolvido' + rateio fail-soft + caso
 *  grave automático. Ordem determinística por abertura. */
export function materializarIncidentesNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  emitir?: (evento: { acao: string; incidente: IncidenteRow }) => void,
) {
  const camp = campanhaDataNaTx(tx, campaignId);
  const regras = (camp.regras ?? {}) as Record<string, unknown>;
  const ticksResolucao = typeof regras.seguranca_tempo_resolucao === "number" && regras.seguranca_tempo_resolucao > 0
    ? Math.floor(regras.seguranca_tempo_resolucao) : TICKS_RESOLUCAO_PADRAO;
  const ativos = tx.select().from(incidents)
    .where(and(eq(incidents.campaignId, campaignId), inArray(incidents.status, [...STATUS_INCIDENTE_ATIVOS])))
    .orderBy(incidents.abertoMundoMs, incidents.id).all();
  for (const inc of ativos) {
    if (inc.status === "reportado") {
      if (despacharIncidenteNaTx(tx, inc, mundoMs)) {
        const [upd] = tx.select().from(incidents).where(eq(incidents.id, inc.id)).all();
        emitir?.({ acao: "seguranca.incidente", incidente: upd });
      }
      continue;
    }
    const d = (inc.data ?? {}) as Record<string, unknown>;
    const ticks = (typeof d.ticks === "number" ? d.ticks : 0) + 1;
    if (ticks >= ticksResolucao) {
      const upd = tx.update(incidents).set({
        status: "resolvido", fimMundoMs: mundoMs,
        data: { ...d, ticks }, updatedAt: new Date(),
      }).where(and(eq(incidents.id, inc.id), inArray(incidents.status, ["em_atuacao"]))).returning().all();
      for (const u of upd) {
        const place = tx.select({ territoryId: worldPlaces.territoryId })
          .from(worldPlaces).where(eq(worldPlaces.id, u.placeId)).get();
        ratearCustoIncidenteNaTx(tx, u, null);
        abrirCasoGraveNaTx(tx, u, place?.territoryId ?? null);
        const [final] = tx.select().from(incidents).where(eq(incidents.id, u.id)).all();
        emitir?.({ acao: "seguranca.resolucao", incidente: final });
      }
    } else {
      tx.update(incidents).set({
        status: "em_atuacao",
        data: { ...d, ticks }, updatedAt: new Date(),
      }).where(and(eq(incidents.id, inc.id), eq(incidents.status, "em_atuacao"))).run();
    }
  }
}
