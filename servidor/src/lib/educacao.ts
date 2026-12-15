// C-ED1 (#411, contrato contratos-iii): educação — cursos globais
// (world_place_id NULL = EAD) ou por lugar; matrícula cobra via
// ledger (débito conta corrente do personagem, crédito erário do
// território do lugar / conta da empresa da loja); conclusão no
// hook do relógio em fim_mundo_ms → certificado consultável.
// Presencial = bookings F1 no place (camada de app, fora daqui).
import { and, eq } from "drizzle-orm";
import {
  certificates, characters, courses, enrollments, financialAccounts,
  memberships, shops, territories, worldPlaces,
} from "../db/schema.js";
import { contaCorrentePersonagemNaTx, pernaFolha } from "./folha.js";
import { registrarEventoCivil } from "./civil-organs.js";
import type { Tx } from "./folha.js";

export const STATUS_MATRICULA = ["matriculado", "cursando", "concluido", "evadido"] as const;

type CourseRow = typeof courses.$inferSelect;
type EnrollmentRow = typeof enrollments.$inferSelect;

/** Conta recebedora da mensalidade/matrícula: erário tesouraria do
 *  território do lugar do curso; fallback conta única da empresa da
 *  loja do lugar. Curso global (sem place) → null (matrícula com
 *  custo exige recebedor resolvível). */
export function recebedorCursoNaTx(tx: Tx, cid: string, course: CourseRow):
  { contaId: string; rotulo: string } | null {
  if (!course.worldPlaceId) return null;
  const place = tx.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, course.worldPlaceId), eq(worldPlaces.campaignId, cid))).get();
  if (!place) return null;
  if (place.territoryId) {
    const terr = tx.select().from(territories)
      .where(and(eq(territories.id, place.territoryId), eq(territories.campaignId, cid))).get();
    if (terr) {
      const erario = tx.select().from(financialAccounts).where(and(
        eq(financialAccounts.campaignId, cid),
        eq(financialAccounts.territoryId, terr.id),
        eq(financialAccounts.type, "tesouraria"),
      )).limit(1).get();
      if (erario) return { contaId: erario.id, rotulo: "erario" };
    }
  }
  if (place.shopId) {
    const loja = tx.select().from(shops)
      .where(and(eq(shops.id, place.shopId), eq(shops.campaignId, cid))).get();
    if (loja?.companyId) {
      const contas = tx.select().from(financialAccounts).where(and(
        eq(financialAccounts.campaignId, cid), eq(financialAccounts.companyId, loja.companyId),
      )).all();
      if (contas.length === 1) return { contaId: contas[0].id, rotulo: "empresa" };
    }
  }
  return null;
}

/** Cobra a matrícula via ledger quando custoCents > 0: débito na
 *  conta corrente do personagem (on-demand, padrão F6d) + crédito
 *  no recebedor do curso. Saldo insuficiente / conta ambígua /
 *  recebedor indefinido → códigos de falha fail-closed. */
export function cobrarMatriculaNaTx(
  tx: Tx, cid: string, course: CourseRow, characterId: string, enrollmentId: string,
): "ok" | "sem_saldo" | "conta_ambigua" | "sem_recebedor" {
  const custo = course.custoCents ?? 0;
  if (custo <= 0) return "ok";
  const conta = contaCorrentePersonagemNaTx(tx, cid, characterId);
  if (conta === "conta_ambigua") return "conta_ambigua";
  if (conta.balanceCents < custo) return "sem_saldo";
  const rec = recebedorCursoNaTx(tx, cid, course);
  if (!rec) return "sem_recebedor";
  pernaFolha(tx, conta.id, cid, {
    kind: "educacao_matricula", amountCents: -custo,
    requestId: `matricula:${enrollmentId}:debito`,
    counterparty: rec.contaId,
    description: `Matrícula — ${course.titulo}`,
  });
  pernaFolha(tx, rec.contaId, cid, {
    kind: "educacao_matricula", amountCents: custo,
    requestId: `matricula:${enrollmentId}:credito`,
    counterparty: conta.id,
    description: `Mensalidade — ${course.titulo}`,
  });
  return "ok";
}

/** Conclusão: matriculado→cursando quando inicio chega; cursando→
 *  concluido em fim_mundo_ms → certificado + evento civil +
 *  entrada no diário oficial (C-D1). */
export function materializarCursosNaTx(tx: Tx, campaignId: string, mundoMs: number) {
  const rows = tx.select({ enr: enrollments, curso: courses })
    .from(enrollments).innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(eq(courses.campaignId, campaignId)).all();
  for (const { enr, curso } of rows) {
    if (enr.status === "matriculado" && mundoMs >= enr.inicioMundoMs) {
      tx.update(enrollments).set({ status: "cursando", updatedAt: new Date() })
        .where(and(eq(enrollments.id, enr.id), eq(enrollments.status, "matriculado"))).run();
    }
    const atual = tx.select().from(enrollments).where(eq(enrollments.id, enr.id)).get()!;
    if (atual.status === "cursando" && mundoMs >= atual.fimMundoMs) {
      concluirMatriculaNaTx(tx, atual, curso, mundoMs);
    }
  }
}

function concluirMatriculaNaTx(tx: Tx, enr: EnrollmentRow, curso: CourseRow, mundoMs: number) {
  const upd = tx.update(enrollments).set({ status: "concluido", updatedAt: new Date() })
    .where(and(eq(enrollments.id, enr.id), eq(enrollments.status, "cursando"))).run();
  if (upd.changes !== 1) return;
  const certId = crypto.randomUUID();
  const codigo = `EDU-${certId.slice(0, 8).toUpperCase()}`;
  tx.insert(certificates).values({
    id: certId, characterId: enr.characterId, courseId: enr.courseId,
    codigo, emitidoMundoMs: mundoMs, createdAt: new Date(),
  }).run();
  tx.update(enrollments).set({ certificateId: certId, updatedAt: new Date() })
    .where(eq(enrollments.id, enr.id)).run();
  registrarEventoCivil(tx, {
    campaignId: curso.campaignId, acao: "educacao.conclusao", entidade: "enrollment" as never,
    entidadeId: enr.id, characterId: enr.characterId, antes: null,
    depois: {
      status: "concluido", courseId: enr.courseId, curso: curso.titulo,
      disciplina: curso.disciplina, codigo,
    },
  });
}

/** Personagem elegível à matrícula: existe na campanha e (jogador
 *  com membership ativa OU NPC aprovado). */
export function personagemMatriculavelNaTx(
  tx: Tx, cid: string, characterId: string,
): { ok: boolean; nome?: string } {
  const ch = tx.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid))).get();
  if (!ch) return { ok: false };
  if (ch.isNpc) return ch.status === "aprovada" ? { ok: true, nome: ch.name } : { ok: false };
  if (!ch.membershipId) return { ok: false };
  const mem = tx.select({ status: memberships.status }).from(memberships)
    .where(eq(memberships.id, ch.membershipId)).get();
  return mem?.status === "ativo" ? { ok: true, nome: ch.name } : { ok: false };
}
