import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  factionDossierEvents, factionDossiers, factionEvidence, memberships,
} from "../db/schema.js";
import { avaliarConfirmacaoSobrenaturalEXP2 } from "./exp2-evidencias.js";
import type { Tx } from "./titularidade.js";

export interface ContextoDossieEXP2 {
  campaignId: string;
  factionId: string;
  dossierId: string;
  actorMembershipId: string;
}

export function registrarEventoDossieNaTx(
  tx: Tx,
  contexto: ContextoDossieEXP2,
  evento: {
    eventType: string;
    reason: string;
    evidenceId?: string | null;
    previousStatus?: string | null;
    nextStatus?: string | null;
    requestId?: string | null;
    payloadHash?: string | null;
  },
) {
  tx.insert(factionDossierEvents).values({
    id: randomUUID(),
    campaignId: contexto.campaignId,
    factionId: contexto.factionId,
    dossierId: contexto.dossierId,
    evidenceId: evento.evidenceId ?? null,
    eventType: evento.eventType,
    previousStatus: evento.previousStatus ?? null,
    nextStatus: evento.nextStatus ?? null,
    reason: evento.reason,
    actorMembershipId: contexto.actorMembershipId,
    requestId: evento.requestId ?? null,
    payloadHash: evento.payloadHash ?? null,
    createdAt: new Date(),
  }).run();
}

/**
 * Reavalia apenas a confirmação sobrenatural do dossiê, na mesma transação
 * que registra/contesta a evidência. Derivadas herdam a validade de toda a
 * cadeia ancestral; origem ausente nunca conta como fonte independente.
 */
export function reavaliarDossieNaTx(
  tx: Tx,
  contexto: ContextoDossieEXP2,
  motivo: string,
) {
  const [dossie] = tx.select().from(factionDossiers).where(and(
    eq(factionDossiers.id, contexto.dossierId),
    eq(factionDossiers.campaignId, contexto.campaignId),
    eq(factionDossiers.factionId, contexto.factionId),
  )).limit(1).all();
  if (!dossie) return null;

  const evidencias = tx.select().from(factionEvidence).where(and(
    eq(factionEvidence.campaignId, contexto.campaignId),
    eq(factionEvidence.factionId, contexto.factionId),
    eq(factionEvidence.dossierId, contexto.dossierId),
  )).all();
  const porId = new Map(evidencias.map((e) => [e.id, e] as const));

  const estadoDaCadeia = (
    evidencia: typeof factionEvidence.$inferSelect,
    visitados = new Set<string>(),
  ): "validada" | "contestada" | "cadeia_comprometida" => {
    if (evidencia.integrityStatus === "contestada") return "contestada";
    if (evidencia.integrityStatus !== "integra") return "cadeia_comprometida";
    if (evidencia.parentEvidenceId) {
      if (visitados.has(evidencia.id)) return "cadeia_comprometida";
      const caminho = new Set(visitados);
      caminho.add(evidencia.id);
      const pai = porId.get(evidencia.parentEvidenceId);
      if (!pai || estadoDaCadeia(pai, caminho) !== "validada") return "cadeia_comprometida";
    }
    return "validada";
  };

  const mestresAtivos = new Set(tx.select({ id: memberships.id }).from(memberships).where(and(
    eq(memberships.campaignId, contexto.campaignId),
    eq(memberships.role, "mestre"),
    eq(memberships.status, "ativo"),
  )).all().map((m) => m.id));

  const resultado = avaliarConfirmacaoSobrenaturalEXP2(evidencias.map((e) => ({
    id: e.id,
    origemId: e.originId,
    natureza: e.nature as "direta" | "indireta",
    estado: estadoDaCadeia(e),
    adjudicacaoInequivoca: e.adjudicatedByMembershipId &&
      e.adjudicationReason && mestresAtivos.has(e.adjudicatedByMembershipId)
      ? { membershipId: e.adjudicatedByMembershipId, justificativa: e.adjudicationReason }
      : null,
  })));

  const agora = new Date();
  if (resultado.estado === "confirmado" && dossie.status !== "sobrenatural_confirmado") {
    const adjudicada = resultado.fundamento === "evidencia_direta_inequivoca"
      ? evidencias.find((e) => e.nature === "direta" &&
          e.adjudicatedByMembershipId && e.adjudicationReason &&
          mestresAtivos.has(e.adjudicatedByMembershipId))
      : null;
    tx.update(factionDossiers).set({
      status: "sobrenatural_confirmado",
      statusBeforeConfirmation: dossie.status,
      confirmationBasis: resultado.fundamento,
      confirmedByMembershipId: adjudicada?.adjudicatedByMembershipId ?? contexto.actorMembershipId,
      confirmationReason: adjudicada?.adjudicationReason ?? null,
      updatedAt: agora,
    }).where(eq(factionDossiers.id, dossie.id)).run();
    registrarEventoDossieNaTx(tx, contexto, {
      eventType: "confirmacao_concedida",
      previousStatus: dossie.status,
      nextStatus: "sobrenatural_confirmado",
      reason: resultado.fundamento,
    });
  } else if (resultado.estado === "pendente" && dossie.status === "sobrenatural_confirmado") {
    const anterior = dossie.statusBeforeConfirmation ?? "suspeito";
    tx.update(factionDossiers).set({
      status: anterior,
      statusBeforeConfirmation: null,
      confirmationBasis: null,
      confirmedByMembershipId: null,
      confirmationReason: null,
      updatedAt: agora,
    }).where(eq(factionDossiers.id, dossie.id)).run();
    registrarEventoDossieNaTx(tx, contexto, {
      eventType: "confirmacao_retirada",
      previousStatus: "sobrenatural_confirmado",
      nextStatus: anterior,
      reason: motivo || resultado.fundamento,
    });
  } else if (
    resultado.estado === "pendente" &&
    resultado.evidenciasValidas > 0 &&
    dossie.status === "pista"
  ) {
    tx.update(factionDossiers).set({ status: "suspeito", updatedAt: agora })
      .where(eq(factionDossiers.id, dossie.id)).run();
    registrarEventoDossieNaTx(tx, contexto, {
      eventType: "estado_alterado",
      previousStatus: "pista",
      nextStatus: "suspeito",
      reason: "Há evidência válida, mas a confirmação sobrenatural permanece pendente.",
    });
  } else if (
    resultado.estado === "pendente" &&
    resultado.evidenciasValidas === 0 &&
    dossie.status === "suspeito"
  ) {
    tx.update(factionDossiers).set({ status: "pista", updatedAt: agora })
      .where(eq(factionDossiers.id, dossie.id)).run();
    registrarEventoDossieNaTx(tx, contexto, {
      eventType: "estado_alterado",
      previousStatus: "suspeito",
      nextStatus: "pista",
      reason: motivo || "Todas as evidências deixaram de ser válidas.",
    });
  }

  return {
    estado: resultado.estado,
    fundamento: resultado.fundamento,
    fontesIndependentes: resultado.fontesIndependentes,
    evidenciasValidas: resultado.evidenciasValidas,
  };
}
