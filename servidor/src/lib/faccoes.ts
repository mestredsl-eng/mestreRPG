import { and, eq, inArray, or } from "drizzle-orm";
import type { Tx } from "./titularidade.js";
import { characters, factionAccessGrants, factionEvidence, factionKnowledge, factionMembers, factions, memberships } from "../db/schema.js";

export const CHAVE_CONHECIMENTO_EXISTENCIA = "__existencia__";

export interface ReferenciaMembershipAcl {
  membershipId: string;
  campaignId: string;
  userId: string;
}

/** Revalida a membership no snapshot da mesma operação protegida. */
export function membershipAtivaNaTx(tx: Tx, ref: ReferenciaMembershipAcl) {
  const [membership] = tx.select({
    id: memberships.id,
    role: memberships.role,
    status: memberships.status,
  }).from(memberships).where(and(
    eq(memberships.id, ref.membershipId),
    eq(memberships.campaignId, ref.campaignId),
    eq(memberships.userId, ref.userId),
    eq(memberships.status, "ativo"),
  )).limit(1).all();
  return membership ?? null;
}

export function mestreAtivoNaTx(tx: Tx, ref: ReferenciaMembershipAcl): boolean {
  return membershipAtivaNaTx(tx, ref)?.role === "mestre";
}

export interface ContextoVisaoFaccao {
  campaignId: string;
  factionId: string;
  membershipId: string;
  role: "mestre" | "jogador" | "espectador";
  characterId?: string | null;
}

/** ACL fail-closed: filiação, função e autoridade não são concessões. */
export function projetarFaccaoNaTx(tx: Tx, ctx: ContextoVisaoFaccao) {
  const mestre = ctx.role === "mestre";
  const [faccao] = tx.select().from(factions)
    .where(and(eq(factions.id, ctx.factionId), eq(factions.campaignId, ctx.campaignId)))
    .limit(1).all();
  if (!faccao || (!mestre && faccao.status !== "ativa")) return null;

  let minhaFiliacao: typeof factionMembers.$inferSelect | null = null;
  if (!mestre) {
    if (!ctx.characterId) return null;
    const [personagem] = tx.select({ id: characters.id }).from(characters)
      .where(and(
        eq(characters.id, ctx.characterId),
        eq(characters.campaignId, ctx.campaignId),
        eq(characters.membershipId, ctx.membershipId),
        inArray(characters.status, ["aprovada", "reaberta"]),
        eq(characters.isNpc, false),
      )).limit(1).all();
    if (!personagem) return null;

    const [membro] = tx.select().from(factionMembers)
      .where(and(
        eq(factionMembers.campaignId, ctx.campaignId),
        eq(factionMembers.factionId, ctx.factionId),
        eq(factionMembers.characterId, ctx.characterId),
        eq(factionMembers.status, "ativo"),
      )).limit(1).all();
    minhaFiliacao = membro ?? null;
    let grantExistencia = false;
    if (membro) {
      const [grant] = tx.select({ id: factionAccessGrants.id }).from(factionAccessGrants)
        .where(and(
          eq(factionAccessGrants.campaignId, ctx.campaignId),
          eq(factionAccessGrants.factionId, ctx.factionId),
          eq(factionAccessGrants.factionMemberId, membro.id),
          eq(factionAccessGrants.targetType, "existencia"),
          eq(factionAccessGrants.targetId, CHAVE_CONHECIMENTO_EXISTENCIA),
          eq(factionAccessGrants.status, "ativa"),
        )).limit(1).all();
      grantExistencia = !!grant;
    }
    if (faccao.discoveryScope !== "campanha" && !grantExistencia) return null;
  } else if (ctx.characterId) {
    const [membro] = tx.select().from(factionMembers)
      .where(and(
        eq(factionMembers.campaignId, ctx.campaignId),
        eq(factionMembers.factionId, ctx.factionId),
        eq(factionMembers.characterId, ctx.characterId),
      )).limit(1).all();
    minhaFiliacao = membro ?? null;
  }

  const ativos = tx.select().from(factionKnowledge)
    .where(and(
      eq(factionKnowledge.campaignId, ctx.campaignId),
      eq(factionKnowledge.factionId, ctx.factionId),
      eq(factionKnowledge.status, "ativo"),
    )).all();
  let grants = new Set<string>();
  if (!mestre && minhaFiliacao?.status === "ativo") {
    grants = new Set(tx.select({ targetId: factionAccessGrants.targetId })
      .from(factionAccessGrants)
      .where(and(
        eq(factionAccessGrants.campaignId, ctx.campaignId),
        eq(factionAccessGrants.factionId, ctx.factionId),
        eq(factionAccessGrants.factionMemberId, minhaFiliacao.id),
        eq(factionAccessGrants.targetType, "conhecimento"),
        eq(factionAccessGrants.status, "ativa"),
      )).all().map((g) => g.targetId));
  }
  const conhecimentos = mestre ? ativos : ativos.filter((k) =>
    k.accessScope === "campanha" || (k.accessScope === "concedida" && grants.has(k.id)));
  const resultado: Record<string, unknown> = {
    faccao: mestre ? { ...faccao } : {
      id: faccao.id, name: faccao.name, category: faccao.category,
      discoveryScope: faccao.discoveryScope, status: faccao.status,
    },
    minhaFiliacao: minhaFiliacao?.status === "ativo" ? {
      id: minhaFiliacao.id, affiliation: minhaFiliacao.affiliation,
      functionKey: minhaFiliacao.functionKey, authorityKey: minhaFiliacao.authorityKey,
      status: minhaFiliacao.status,
    } : null,
    conhecimentos: conhecimentos.map((k) => ({
      id:k.id, key:k.key, label:k.label, content:k.content, accessScope:k.accessScope,
    })),
  };
  if (mestre) {
    resultado.membros = tx.select({
      id:factionMembers.id, characterId:factionMembers.characterId,
      characterName:characters.name, affiliation:factionMembers.affiliation,
      functionKey:factionMembers.functionKey, authorityKey:factionMembers.authorityKey,
      status:factionMembers.status, createdAt:factionMembers.createdAt, updatedAt:factionMembers.updatedAt,
    }).from(factionMembers).innerJoin(characters, eq(characters.id, factionMembers.characterId))
      .where(and(eq(factionMembers.campaignId,ctx.campaignId),eq(factionMembers.factionId,ctx.factionId))).all();
    resultado.evidencias = tx.select().from(factionEvidence)
      .where(and(eq(factionEvidence.campaignId,ctx.campaignId),eq(factionEvidence.factionId,ctx.factionId))).all();
  }
  return resultado;
}

export interface ContextoListaFaccoes {
  campaignId: string;
  membershipId: string;
  characterId: string;
}

/**
 * Lista somente facções cuja existência é conhecida pelo personagem
 * selecionado. A concessão é por filiação de personagem, não por conta:
 * nunca agrega permissões de outras fichas da mesma membership.
 * Retorna null quando a ficha não pertence à membership/campanha ou
 * não está em estado jogável; uma lista vazia é um personagem válido
 * sem facções descobertas.
 */
export function idsFaccoesVisiveisParaPersonagemNaTx(
  tx: Tx,
  ctx: ContextoListaFaccoes,
): string[] | null {
  const [personagem] = tx.select({ id: characters.id }).from(characters).where(and(
    eq(characters.id, ctx.characterId),
    eq(characters.campaignId, ctx.campaignId),
    eq(characters.membershipId, ctx.membershipId),
    inArray(characters.status, ["aprovada", "reaberta"]),
    eq(characters.isNpc, false),
  )).limit(1).all();
  if (!personagem) return null;

  const membros = tx.select({ id: factionMembers.id })
    .from(factionMembers).where(and(
      eq(factionMembers.campaignId, ctx.campaignId),
      eq(factionMembers.characterId, ctx.characterId),
      eq(factionMembers.status, "ativo"),
    )).all();
  const membroIds = membros.map((membro) => membro.id);
  const concedidas = membroIds.length
    ? tx.select({ factionId: factionAccessGrants.factionId })
      .from(factionAccessGrants).where(and(
        eq(factionAccessGrants.campaignId, ctx.campaignId),
        eq(factionAccessGrants.targetType, "existencia"),
        eq(factionAccessGrants.targetId, CHAVE_CONHECIMENTO_EXISTENCIA),
        eq(factionAccessGrants.status, "ativa"),
        inArray(factionAccessGrants.factionMemberId, membroIds),
      )).all().map((grant) => grant.factionId)
    : [];
  const visiveis = tx.select({ id: factions.id }).from(factions).where(and(
    eq(factions.campaignId, ctx.campaignId),
    eq(factions.status, "ativa"),
    concedidas.length
      ? or(eq(factions.discoveryScope, "campanha"), inArray(factions.id, [...new Set(concedidas)]))!
      : eq(factions.discoveryScope, "campanha"),
  )).all();
  return visiveis.map((faccao) => faccao.id);
}
