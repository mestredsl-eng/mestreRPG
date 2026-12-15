// C-L2 (#411, contrato TG 7361605249): licenciamento empresa↔órgão.
// V1 = registro + publicação; materialização temporal marca
// aprovada→vencida quando validade_mundo_ms passa (hook do relógio,
// mesmo padrão materializarEmergenciasNaTx). Taxa de licença é
// fail-soft: sem conta pagadora/recebedora → flag taxa_pendente em
// dados, a licença aprova mesmo assim (nunca aborta a decisão).
import { and, eq, sql } from "drizzle-orm";
import {
  companyLicenses, companies, financialAccounts, publicOrgans, worldPlaces,
} from "../db/schema.js";
import { pernaFolha, type Tx } from "./folha.js";
import { entradaDiarioNaTx, issueDoDiaNaTx, leiVigenteNaTx } from "./legislacao.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { mundoAgoraNaTx } from "./relogio-mundo.js";

export const STATUS_LICENCA = ["pedida", "aprovada", "negada", "vencida", "revogada"] as const;

type LicenseRow = typeof companyLicenses.$inferSelect;

/** Órgão emissor: aceita world_places.id OU public_organs.id (ref
 *  fraca polimórfica do contrato). Retorna { tipo, territoryId }. */
export function organLicencaNaTx(
  tx: Tx, campaignId: string, organId: string,
): { tipo: "world_place" | "public_organ"; territoryId: string | null } | null {
  const wp = tx.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, organId), eq(worldPlaces.campaignId, campaignId))).get();
  if (wp) return { tipo: "world_place", territoryId: wp.territoryId };
  const po = tx.select().from(publicOrgans)
    .where(and(eq(publicOrgans.id, organId), eq(publicOrgans.campaignId, campaignId))).get();
  if (po) return { tipo: "public_organ", territoryId: po.territoryId };
  return null;
}

/** Conta pagadora da empresa: primeira conta financeira da empresa
 *  (ordem estável por created_at); ambiguidade não bloqueia V1 —
 *  taxa é best-effort e marcada taxa_pendente quando falha. */
function contaEmpresaNaTx(tx: Tx, campaignId: string, companyId: string) {
  return tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.companyId, companyId),
  )).orderBy(financialAccounts.createdAt).all()[0] ?? null;
}

/** Conta recebedora da taxa: tesouraria do território do órgão
 *  (mesmo critério do erário C-J1). Órgão sem território → null. */
function contaRecebedoraNaTx(tx: Tx, campaignId: string, territoryId: string | null) {
  if (!territoryId) return null;
  return tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.territoryId, territoryId),
    eq(financialAccounts.type, "tesouraria"),
  )).all()[0] ?? null;
}

/** Cobrança da taxa de licença — fail-soft por contrato: devolve
 *  { ok } e nunca lança por saldo/conta ausente; quando falha grava
 *  flag taxa_pendente em dados para cobrança futura (V2). */
export function cobrarTaxaLicencaNaTx(
  tx: Tx, lic: LicenseRow, payerId: string, requestId: string,
): { ok: boolean; motivo?: string } {
  if (!lic.taxaCents || lic.taxaCents <= 0) return { ok: true };
  const pagadora = contaEmpresaNaTx(tx, lic.campaignId, lic.companyId);
  if (!pagadora) return { ok: false, motivo: "empresa_sem_conta" };
  const orgao = lic.organId ? organLicencaNaTx(tx, lic.campaignId, lic.organId) : null;
  const recebedora = contaRecebedoraNaTx(tx, lic.campaignId, orgao?.territoryId ?? null);
  if (!recebedora) return { ok: false, motivo: "orgao_sem_conta" };
  if (pagadora.balanceCents < lic.taxaCents) return { ok: false, motivo: "saldo_insuficiente" };
  const desc = `Taxa de licença ${lic.tipoLicenca}${lic.numero ? ` nº ${lic.numero}` : ""}`;
  pernaFolha(tx, pagadora.id, lic.campaignId, {
    kind: "licenca_taxa", amountCents: -lic.taxaCents,
    requestId: `${requestId}-pagadora`, description: desc,
    counterparty: recebedora.id,
  });
  pernaFolha(tx, recebedora.id, lic.campaignId, {
    kind: "licenca_taxa", amountCents: lic.taxaCents,
    requestId: `${requestId}-recebedora`, description: desc,
    counterparty: pagadora.id,
  });
  return { ok: true };
}

/** Publica a licença no diário oficial do dia (C-D1): entrada
 *  tipo='outro' ref company_license. Issue publicada nunca recebe
 *  escrita — issueDoDiaNaTx só retorna rascunho. */
export function publicarLicencaNoDiarioNaTx(
  tx: Tx, lic: LicenseRow, mundoMs: number,
) {
  const issue = issueDoDiaNaTx(tx, lic.campaignId, mundoMs);
  const empresa = tx.select().from(companies)
    .where(eq(companies.id, lic.companyId)).get();
  entradaDiarioNaTx(tx, lic.campaignId, issue, {
    tipo: "outro", refTipo: "company_license", refId: lic.id,
    titulo: `Licença ${lic.tipoLicenca}${lic.numero ? ` nº ${lic.numero}` : ""} — ${empresa?.name ?? lic.companyId}`,
    resumo: lic.motivo ?? null,
    dados: { status: lic.status, tipo_licenca: lic.tipoLicenca, taxa_cents: lic.taxaCents },
  });
}

/** Evento civil público da licença (allowlist licenca.*). */
export function eventoLicencaNaTx(
  tx: Tx, lic: LicenseRow, acao: "licenca.pedida" | "licenca.aprovada" | "licenca.negada" | "licenca.revogada",
) {
  registrarEventoCivil(tx, {
    campaignId: lic.campaignId, acao, entidade: "company_license" as never,
    entidadeId: lic.id, antes: null,
    depois: {
      status: lic.status, tipoLicenca: lic.tipoLicenca, numero: lic.numero,
      companyId: lic.companyId, organId: lic.organId,
    },
  });
}

/** C-L2b (#411, contrato fechamento 7365202040): gate de operação
 *  por licença. `leiVigenteNaTx(tipo='licenca_exigencia')` liga o
 *  gate no território — sem lei vigente o gate é INERTE (licença
 *  continua registro). Com lei: exige company_licenses 'aprovada'
 *  com tipo_licenca = tipoAtividade e validade_mundo_ms nula ou
 *  futura; status 'vencida' (materializado pelo hook do relógio)
 *  conta como ausente. licenca_vencida = houve aprovação que expirou;
 *  licenca_exigida = nunca houve aprovação vigente. O bloqueio é
 *  auditado pela rota ('licenca.gate_bloqueio' em audit_logs —
 *  operação interna, nunca timeline pública). */
export function empresaOperaNaTx(
  tx: Tx, campaignId: string, companyId: string, tipoAtividade: string,
  territorioId?: string | null,
): { ok: boolean; erro?: "licenca_exigida" | "licenca_vencida" } {
  const mundo = mundoAgoraNaTx(tx, campaignId);
  const lei = leiVigenteNaTx(tx, campaignId, territorioId ?? null, "licenca_exigencia", mundo);
  if (!lei) return { ok: true };
  const rows = tx.select().from(companyLicenses).where(and(
    eq(companyLicenses.campaignId, campaignId),
    eq(companyLicenses.companyId, companyId),
    eq(companyLicenses.tipoLicenca, tipoAtividade),
  )).all();
  const vigente = rows.some((l) =>
    l.status === "aprovada" &&
    (l.validadeMundoMs == null || l.validadeMundoMs > mundo));
  if (vigente) return { ok: true };
  const teveAprovada = rows.some((l) =>
    l.status === "vencida" ||
    (l.status === "aprovada" && l.validadeMundoMs != null && l.validadeMundoMs <= mundo));
  return { ok: false, erro: teveAprovada ? "licenca_vencida" : "licenca_exigida" };
}

/** Hook do relógio: aprovada com validade vencida → 'vencida'.
 *  Fail-soft por construção (update condicional); sem evento civil
 *  — vencimento é derivado, não ato. */
export function materializarLicencasNaTx(tx: Tx, campaignId: string, mundoMs: number) {
  tx.update(companyLicenses).set({ status: "vencida", updatedAt: new Date() })
    .where(and(
      eq(companyLicenses.campaignId, campaignId),
      eq(companyLicenses.status, "aprovada"),
      sql`(${companyLicenses.validadeMundoMs} IS NOT NULL AND ${companyLicenses.validadeMundoMs} <= ${mundoMs})`,
    )).run();
}

