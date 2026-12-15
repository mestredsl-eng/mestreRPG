// C-B1 (#411, contrato TG 7361605249): empréstimos — banco é empresa
// com companies.data.app_banco===true (espelho app_transporte) ou
// override do mestre; mutuário empresa XOR personagem com conta
// type='banco'. Amortização mensal no relógio de mundo: parcela i
// vence em inicio_mundo_ms + (i+1)*30d; charge = amort + juros
// (bp sobre saldo devedor). Inadimplência → 'vencido' + evento civil
// RESTRITO (domínio financeiro privado — nunca 'publica').
import { and, eq } from "drizzle-orm";
import {
  bankLoans, companies, financialAccounts,
} from "../db/schema.js";
import { pernaFolha, type Tx } from "./folha.js";
import { registrarEventoCivil } from "./civil-organs.js";

export const STATUS_EMPRESTIMO = ["ativo", "quitado", "vencido", "perdoado"] as const;
const MES_MUNDO_MS = 30 * 24 * 3600 * 1000;

type LoanRow = typeof bankLoans.$inferSelect;
type DadosLoan = { parcelas_pagas?: number; banco_company_id?: string };

const dadosDe = (l: LoanRow): DadosLoan => (l.dados ?? {}) as DadosLoan;

/** Banco da campanha: empresa com data.app_banco===true (primeira por
 *  created_at — determinístico). Override do mestre via
 *  dados.banco_company_id na concessão. */
export function bancoDaCampanhaNaTx(
  tx: Tx, campaignId: string, preferCompanyId?: string | null,
) {
  if (preferCompanyId) {
    const c = tx.select().from(companies)
      .where(and(eq(companies.id, preferCompanyId), eq(companies.campaignId, campaignId))).get();
    if (c) return c;
  }
  const todas = tx.select().from(companies).where(eq(companies.campaignId, campaignId)).all();
  return todas
    .filter((c) => (c.data as Record<string, unknown> | null)?.app_banco === true)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null;
}

/** Conta do banco para pernas de desembolso/amortização: primeira
 *  conta financeira da empresa bancária. */
export function contaBancoNaTx(tx: Tx, campaignId: string, lenderCompanyId: string) {
  return tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.companyId, lenderCompanyId),
  )).orderBy(financialAccounts.createdAt).all()[0] ?? null;
}

/** Amortização da parcela i (0-based): principal/parcela com resto
 *  na última; juros = bp × saldo devedor ANTES da amortização. */
export function parcelaEmprestimoCents(loan: Pick<LoanRow, "principalCents" | "parcelas" | "jurosBpAoPeriodo">, i: number): number {
  const amortTotal = Math.floor(loan.principalCents / loan.parcelas);
  const amort = i === loan.parcelas - 1 ? loan.principalCents - amortTotal * (loan.parcelas - 1) : amortTotal;
  const saldoAntes = loan.principalCents - amortTotal * i;
  const juros = Math.floor((saldoAntes * loan.jurosBpAoPeriodo) / 10000);
  return amort + juros;
}

/** Vencimento da parcela i: inicio + (i+1) meses de mundo. */
export function vencimentoParcelaMs(loan: Pick<LoanRow, "inicioMundoMs">, i: number): number {
  return loan.inicioMundoMs + (i + 1) * MES_MUNDO_MS;
}

function contaMutuarioNaTx(tx: Tx, loan: LoanRow) {
  return tx.select().from(financialAccounts).where(eq(financialAccounts.id, loan.contaId)).get() ?? null;
}

/** Aplica uma parcela paga: débito mutuário / crédito banco via
 *  pernaFolha; atualiza pago_cents e parcelas_pagas em dados. */
function pagarParcelaNaTx(
  tx: Tx, loan: LoanRow, i: number, lenderContaId: string | null, requestIdBase: string,
): boolean {
  const conta = contaMutuarioNaTx(tx, loan);
  const charge = parcelaEmprestimoCents(loan, i);
  const bancoConta = lenderContaId ? tx.select().from(financialAccounts)
    .where(eq(financialAccounts.id, lenderContaId)).get() : null;
  if (!conta || !bancoConta) return false;
  if (conta.balanceCents < charge) return false;
  pernaFolha(tx, conta.id, loan.campaignId, {
    kind: "emprestimo_parcela", amountCents: -charge,
    requestId: `${requestIdBase}-p${i}-deb`, description: `Parcela ${i + 1}/${loan.parcelas} empréstimo`,
    counterparty: bancoConta.id,
  });
  pernaFolha(tx, bancoConta.id, loan.campaignId, {
    kind: "emprestimo_parcela", amountCents: charge,
    requestId: `${requestIdBase}-p${i}-cred`, description: `Parcela ${i + 1}/${loan.parcelas} empréstimo`,
    counterparty: conta.id,
  });
  const pagas = (dadosDe(loan).parcelas_pagas ?? 0) + 1;
  const quitado = pagas >= loan.parcelas;
  tx.update(bankLoans).set({
    pagoCents: loan.pagoCents + charge,
    status: quitado ? "quitado" : "ativo",
    dados: { ...dadosDe(loan), parcelas_pagas: pagas },
    updatedAt: new Date(),
  }).where(eq(bankLoans.id, loan.id)).run();
  return true;
}

/** Quitação antecipada: cobra TODAS as parcelas restantes de uma vez
 *  (mesma fórmula determinística). Saldo insuficiente → false. */
export function quitarAntecipadoNaTx(
  tx: Tx, loan: LoanRow, lenderContaId: string | null, requestIdBase: string,
): { ok: boolean; totalCents: number } {
  const pagas = dadosDe(loan).parcelas_pagas ?? 0;
  let total = 0;
  for (let i = pagas; i < loan.parcelas; i++) total += parcelaEmprestimoCents(loan, i);
  if (total <= 0) return { ok: true, totalCents: 0 };
  const conta = contaMutuarioNaTx(tx, loan);
  const bancoConta = lenderContaId ? tx.select().from(financialAccounts)
    .where(eq(financialAccounts.id, lenderContaId)).get() : null;
  if (!conta || !bancoConta || conta.balanceCents < total) return { ok: false, totalCents: total };
  pernaFolha(tx, conta.id, loan.campaignId, {
    kind: "emprestimo_quitacao", amountCents: -total,
    requestId: `${requestIdBase}-quit-deb`, description: "Quitação antecipada de empréstimo",
    counterparty: bancoConta.id,
  });
  pernaFolha(tx, bancoConta.id, loan.campaignId, {
    kind: "emprestimo_quitacao", amountCents: total,
    requestId: `${requestIdBase}-quit-cred`, description: "Quitação antecipada de empréstimo",
    counterparty: conta.id,
  });
  tx.update(bankLoans).set({
    pagoCents: loan.pagoCents + total, status: "quitado",
    dados: { ...dadosDe(loan), parcelas_pagas: loan.parcelas, quitacao: "antecipada" },
    updatedAt: new Date(),
  }).where(eq(bankLoans.id, loan.id)).run();
  return { ok: true, totalCents: total };
}

/** Evento civil do empréstimo — domínio privado: classificador
 *  fail-closed mantém 'restrita' (nunca 'publica'). */
export function eventoEmprestimoNaTx(
  tx: Tx, loan: LoanRow,
  acao: "emprestimo.concedido" | "emprestimo.parcela" | "emprestimo.quitado"
    | "emprestimo.vencido" | "emprestimo.perdoado",
) {
  const atual = tx.select().from(bankLoans).where(eq(bankLoans.id, loan.id)).get() ?? loan;
  registrarEventoCivil(tx, {
    campaignId: atual.campaignId, acao, entidade: "bank_loan" as never,
    entidadeId: atual.id, antes: null,
    depois: {
      status: atual.status, principalCents: atual.principalCents,
      parcelas: atual.parcelas, pagoCents: atual.pagoCents,
      companyId: atual.companyId, characterId: atual.characterId,
    },
  });
}

/** Hook do relógio: para cada empréstimo ativo, cobra as parcelas
 *  vencidas até o horizonte. Falha de saldo → 'vencido' (uma vez) +
 *  evento; sucesso → 'parcela' por parcela e 'quitado' ao final.
 *  `emitir` opcional recebe os eventos para a tx do caller registrar
 *  (padrão materializarEmergenciasNaTx — eventos na mesma tx). */
export function materializarEmprestimosNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  emitir?: (e: { acao: "emprestimo.parcela" | "emprestimo.quitado" | "emprestimo.vencido"; loan: LoanRow }) => void,
) {
  const ativos = tx.select().from(bankLoans).where(and(
    eq(bankLoans.campaignId, campaignId), eq(bankLoans.status, "ativo"),
  )).all();
  for (const loan of ativos) {
    const lender = loan.lenderCompanyId ? contaBancoNaTx(tx, campaignId, loan.lenderCompanyId) : null;
    const lenderContaId = lender?.id ?? null;
    let atual = loan;
    for (;;) {
      const pagas = dadosDe(atual).parcelas_pagas ?? 0;
      if (pagas >= atual.parcelas) break;
      if (vencimentoParcelaMs(atual, pagas) > mundoMs) break;
      const antes = atual;
      const ok = pagarParcelaNaTx(tx, atual, pagas, lenderContaId, atual.id);
      if (!ok) {
        tx.update(bankLoans).set({ status: "vencido", updatedAt: new Date() })
          .where(and(eq(bankLoans.id, atual.id), eq(bankLoans.status, "ativo"))).run();
        const vencido = tx.select().from(bankLoans).where(eq(bankLoans.id, atual.id)).get()!;
        emitir?.({ acao: "emprestimo.vencido", loan: vencido });
        break;
      }
      atual = tx.select().from(bankLoans).where(eq(bankLoans.id, antes.id)).get()!;
      emitir?.({ acao: "emprestimo.parcela", loan: atual });
      if (atual.status === "quitado") { emitir?.({ acao: "emprestimo.quitado", loan: atual }); break; }
    }
  }
}

