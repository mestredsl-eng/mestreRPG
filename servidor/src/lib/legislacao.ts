// C-L1+C-D1 (#411, contrato TG 7361605249): legislação vigente por
// território/empresa e diário oficial imutável. leiVigenteNaTx é a
// consulta canônica dos gates futuros (funcionamento, zoneamento,
// licenciamento). Tudo NaTx; numero_seq via MAX+1.
import { and, eq, isNull, or, sql } from "drizzle-orm";
import {
  gazetteEntries, gazetteIssues, laws,
} from "../db/schema.js";
import type { Tx } from "./folha.js";

// C-L2b (#411, contrato fechamento 7365202040): 'licenca_exigencia'
// é tipo de lei que LIGA o gate de operação por licença
// (empresaOperaNaTx) — mapeia território→atividades reguladas.
export const TIPOS_LEI = ["lei", "decreto", "portaria", "resolucao", "licenca_exigencia"] as const;
export const TIPOS_ENTRADA = ["lei", "edital", "licitacao", "nomeacao", "retificacao", "outro"] as const;

const DIA_MUNDO_MS = 24 * 3600 * 1000;

type LawRow = typeof laws.$inferSelect;
type IssueRow = typeof gazetteIssues.$inferSelect;

/** Consulta canônica (contrato C-L1): lei vigente mais específica —
 *  territory_id do lugar > NULL (campanha); company_id NULL (geral)
 *  antes de restrita; empate → vigente_de mais recente. Vigência
 *  começa em vigente_de_mundo_ms; revogada nunca retorna. */
export function leiVigenteNaTx(
  tx: Tx, campaignId: string, territorioId: string | null,
  tipo?: string, mundoMs?: number, companyId?: string | null,
): LawRow | null {
  const rows = tx.select().from(laws).where(and(
    eq(laws.campaignId, campaignId),
    eq(laws.status, "vigente"),
    sql`(${laws.vigenteDeMundoMs} <= ${mundoMs ?? Number.MAX_SAFE_INTEGER})`,
    ...(tipo ? [eq(laws.tipo, tipo)] : []),
    or(isNull(laws.territoryId), territorioId ? eq(laws.territoryId, territorioId) : sql`0`),
    or(isNull(laws.companyId), companyId ? eq(laws.companyId, companyId) : sql`0`),
  )).all()
    .sort((a, b) => {
      const escopo = (l: LawRow) => (l.territoryId ? 1 : 0);
      if (escopo(a) !== escopo(b)) return escopo(b) - escopo(a);
      // company NULL (geral) precede restrita — contrato C-L1.
      const comp = (l: LawRow) => (l.companyId ? 1 : 0);
      if (comp(a) !== comp(b)) return comp(a) - comp(b);
      return (b.vigenteDeMundoMs - a.vigenteDeMundoMs) || b.createdAt.getTime() - a.createdAt.getTime();
    });
  return rows[0] ?? null;
}

/** Issue rascunho do dia de mundo — agrupa entradas do mesmo dia;
 *  se já publicado, cria issue novo (immutabilidade). numero_seq =
 *  MAX+1 NaTx (mesma tx → sem corrida). */
export function issueDoDiaNaTx(tx: Tx, campaignId: string, dataMundoMs: number): IssueRow {
  const dia = Math.floor(dataMundoMs / DIA_MUNDO_MS) * DIA_MUNDO_MS;
  const existente = tx.select().from(gazetteIssues).where(and(
    eq(gazetteIssues.campaignId, campaignId),
    eq(gazetteIssues.dataMundoMs, dia),
    eq(gazetteIssues.status, "rascunho"),
  )).all()[0];
  if (existente) return existente;
  const max = tx.select({ m: sql<number>`COALESCE(MAX(${gazetteIssues.numeroSeq}),0)` })
    .from(gazetteIssues).where(eq(gazetteIssues.campaignId, campaignId)).get();
  const id = crypto.randomUUID();
  const agora = new Date();
  tx.insert(gazetteIssues).values({
    id, campaignId, numeroSeq: (max?.m ?? 0) + 1, dataMundoMs: dia,
    status: "rascunho", createdAt: agora, updatedAt: agora,
  }).run();
  return tx.select().from(gazetteIssues).where(eq(gazetteIssues.id, id)).get()!;
}

/** Entrada no diário — só em issue rascunho (publicada é imutável;
 *  retificação usa tipo='retificacao' apontando a entrada anterior). */
export function entradaDiarioNaTx(
  tx: Tx, campaignId: string, issue: IssueRow,
  e: { tipo: string; refTipo?: string | null; refId?: string | null; titulo: string; resumo?: string | null; dados?: Record<string, unknown> },
) {
  if (issue.status !== "rascunho") throw Object.assign(new Error("issue_publicada"), { status: 409 });
  const id = crypto.randomUUID();
  tx.insert(gazetteEntries).values({
    id, campaignId, issueId: issue.id,
    tipo: e.tipo, refTipo: e.refTipo ?? null, refId: e.refId ?? null,
    titulo: e.titulo, resumo: e.resumo ?? null,
    dados: e.dados ?? {}, createdAt: new Date(),
  }).run();
  return id;
}

/** Publica a issue: congela (status→publicado + publicada_em) —
 *  idempotente por status; retorna a issue ou null se já publicada. */
export function publicarIssueNaTx(tx: Tx, issue: IssueRow, mundoMs: number): IssueRow | null {
  const upd = tx.update(gazetteIssues).set({
    status: "publicado", publicadaEmMundoMs: mundoMs, updatedAt: new Date(),
  }).where(and(eq(gazetteIssues.id, issue.id), eq(gazetteIssues.status, "rascunho"))).returning().all();
  return upd[0] ?? null;
}

/** Lei revogada permanece no histórico — só muda status. */
export function revogarLeiNaTx(tx: Tx, lei: LawRow) {
  return tx.update(laws).set({ status: "revogada", updatedAt: new Date() })
    .where(and(eq(laws.id, lei.id), eq(laws.status, "vigente"))).returning().all()[0] ?? null;
}

