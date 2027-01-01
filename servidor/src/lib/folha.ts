// F6d folha privada (#411, contrato TG 7328222078 + errata 7325655028).
// Domínio PRIVADO: zero civil_registry_events; trilha só audit_logs.
// Geração de obrigações dirigida pelo relógio de MUNDO (mundoAgoraNaTx),
// nunca wall-clock/scheduler — lazy nas rotas /folha/* + hook pós-
// avancarTempoNaTx em campanhas.ts. UNIQUE (employment_id,
// period_index) é a trava anti-dupla-execução.
import crypto from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, employments, financialAccounts, moneyTransactions, payrollObligations, payrollSettlements,
} from "../db/schema.js";
import { DIA_MUNDO_MS, mundoAgoraNaTx } from "./relogio-mundo.js";

export type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

type EmploymentRow = typeof employments.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

const PERIODICIDADE_MS: Record<string, number> = {
  semanal: 7 * DIA_MUNDO_MS,
  quinzenal: 15 * DIA_MUNDO_MS,
  mensal: 30 * DIA_MUNDO_MS,
};
const PERIODICIDADE_DIAS: Record<string, number> = { semanal: 7, quinzenal: 15, mensal: 30 };

/** Vínculos geradores de folha: remuneração contratual completa
 *  (salaryCents+periodicidade — isentos nunca geram, coerência F6b). */
function elegiveisNaTx(tx: Tx, cid: string, companyId: string | null): EmploymentRow[] {
  const cond = [
    eq(employments.campaignId, cid),
    sql`${employments.salaryCents} IS NOT NULL`,
    sql`${employments.periodicidade} IS NOT NULL`,
  ];
  if (companyId) cond.push(eq(employments.companyId, companyId));
  return tx.select().from(employments).where(and(...cond)).all();
}

/** Gera as obrigações devidas até `ateMundoMs` (default mundo atual).
 *  INSERT-if-absent por (employment_id, period_index) — replay-safe.
 *  Regras (contrato §2 + D1/D2/D3 `7328222078`):
 *   - ciclo completo gera (period_end <= horizonte);
 *   - desligado: ciclos até o fim + ciclo-fronteira pro-rata (D2);
 *   - vínculo legado sem inicio_mundo_ms âncora no mundo da 1ª geração
 *     e faz backfill único na mesma tx (D1);
 *   - desligado legado sem fim_mundo_ms → vigente até correção manual
 *     (fail-safe adjudicado — gera como ativo);
 *   - só ciclos com period_start >= âncora (D3: sem retroatividade). */
export function gerarObrigacoesFolhaNaTx(tx: Tx, cid: string, companyId: string | null = null, ateMundoMs?: number): number {
  const mundo = ateMundoMs ?? mundoAgoraNaTx(tx, cid);
  let criadas = 0;
  for (const emp of elegiveisNaTx(tx, cid, companyId)) {
    const periodoMs = PERIODICIDADE_MS[emp.periodicidade!];
    const periodoDias = PERIODICIDADE_DIAS[emp.periodicidade!];
    if (!periodoMs || emp.salaryCents == null) continue;

    // D1: âncora mundo — backfill único para vínculos pré-0072.
    let inicioMundo = emp.inicioMundoMs;
    if (inicioMundo == null) {
      inicioMundo = mundo;
      tx.update(employments).set({ inicioMundoMs: mundo, updatedAt: new Date() })
        .where(eq(employments.id, emp.id)).run();
    }
    if (mundo <= inicioMundo) continue;

    // Horizonte: ativo → mundo; desligado com fim_mundo_ms → min(mundo,
    // fim); desligado legado sem fim_mundo_ms → vigente (fail-safe).
    const desligado = emp.status === "desligado";
    const fimMundo = emp.fimMundoMs;
    const horizonte = desligado && fimMundo != null ? Math.min(mundo, fimMundo) : mundo;
    if (horizonte <= inicioMundo) continue;

    // Ciclos com period_start dentro da janela [inicioMundo, horizonte).
    const nInicial = Math.floor((horizonte - inicioMundo) / periodoMs);
    const existentes = new Set(
      tx.select({ p: payrollObligations.periodIndex }).from(payrollObligations)
        .where(eq(payrollObligations.employmentId, emp.id)).all().map((r) => r.p),
    );
    const agora = new Date();
    for (let i = 0; i <= nInicial; i++) {
      const start = inicioMundo + i * periodoMs;
      const end = start + periodoMs;
      // Ciclo ativo: só completo (end <= horizonte).
      // Ciclo de desligamento: fronteira parcial (start < fim < end)
      // gera pro-rata — fimMundo == start = zero dias trabalhados,
      // não é fronteira (P3-2 adjudicação 7329526577).
      const completo = end <= horizonte;
      const fronteira = !completo && desligado && fimMundo != null && start < fimMundo && fimMundo < end;
      if (!completo && !fronteira) continue;
      if (existentes.has(i)) continue;

      let amount = emp.salaryCents;
      if (fronteira && fimMundo != null) {
        // D2 pro-rata: dias de mundo trabalhados no ciclo-fronteira.
        const dias = Math.max(0, Math.floor((fimMundo - start) / DIA_MUNDO_MS) + 1);
        amount = Math.floor((emp.salaryCents * dias) / periodoDias);
      }
      const id = crypto.randomUUID();
      tx.insert(payrollObligations).values({
        id, campaignId: cid, companyId: emp.companyId, employmentId: emp.id,
        characterId: emp.characterId, periodicidade: emp.periodicidade!,
        periodIndex: i, periodStartMundoMs: start, periodEndMundoMs: end,
        amountCents: amount, status: "pendente",
        requestId: `folha:${emp.id}:${i}`, payloadHash: null,
        createdAt: agora, updatedAt: agora,
      }).onConflictDoNothing({ target: [payrollObligations.employmentId, payrollObligations.periodIndex] }).run();
      criadas++;
    }
  }
  return criadas;
}

/** Perna de ledger da folha — espelha o padrão pernaFiscal (re-leitura
 *  NaTx do saldo + UPDATE fail-loud). territory_id NULL por invariante
 *  NaTx 0071: contas de empresa/personagem não têm territory_id. */
export function pernaFolha(
  tx: Tx, contaId: string, cid: string,
  p: { kind: string; amountCents: number; requestId: string; description?: string | null;
       counterparty?: string | null; createdBy?: string | null },
) {
  const conta = tx.select().from(financialAccounts).where(eq(financialAccounts.id, contaId)).get();
  if (!conta) throw new Error("conta_sumiu");
  const antes = conta.balanceCents;
  const depois = antes + p.amountCents;
  const upd = tx.update(financialAccounts).set({ balanceCents: depois, updatedAt: new Date() })
    .where(eq(financialAccounts.id, conta.id)).run();
  if (upd.changes !== 1) throw new Error("saldo_update_falhou");
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(),
    characterId: conta.characterId, shopId: conta.shopId, companyId: conta.companyId,
    territoryId: conta.territoryId,
    campaignId: cid, kind: p.kind,
    amount: p.amountCents / 100, currency: conta.currency, account: conta.type,
    accountId: conta.id, amountCents: p.amountCents,
    balanceBeforeCents: antes, balanceAfterCents: depois,
    counterparty: p.counterparty ?? null, description: p.description ?? null,
    requestId: p.requestId, createdBy: p.createdBy ?? null, createdAt: new Date(),
  }).run();
  return { antes, depois };
}

/** Conta corrente do personagem — criada on-demand na tx quando o
 *  empregado nunca movimentou (contrato §3.3). Uma por
 *  (campaignId, characterId); saldo inicial 0 SEM perna — conta
 *  zerada tem SUM(legs)==0==balance por construção (mesmo critério
 *  de empresas.ts: perna saldo_inicial só quando saldo ≠ 0). */
export function contaCorrentePersonagemNaTx(tx: Tx, cid: string, characterId: string, moeda = "BRL"): ContaRow | "conta_ambigua" {
  const [personagem] = tx.select({ isNpc: characters.isNpc }).from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid))).limit(1).all();
  const ehNpc = personagem?.isNpc === true;
  const contas = tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.characterId, characterId)))
    .orderBy(financialAccounts.createdAt).all();
  // P3-1 (adjudicação 7329526577): seleção determinística, fail-closed
  // só na ambiguidade real — personagem com pix+poupança é legítimo.
  // Preferência type='pix' (transacional): 1 pix → usa; >1 pix →
  // ambígua. 0 pix → 1 conta total usa, >1 → ambígua. 0 contas →
  // cria a conta corrente ('banco') on-demand — NUNCA 'pix', senão a
  // conta interna entraria na contagem de pix e tornaria permanente
  // a ambiguidade de quem tem 1 pix manual + conta da folha.
  //
  // Conta usada pela folha de NPC recebe opt-in de despesas autônomas.
  // Um false gravado explicitamente pelo Mestre é respeitado; contas de
  // jogadores nunca recebem esse atributo por efeito colateral da folha.
  const habilitarDespesasNpc = (conta: ContaRow): ContaRow => {
    if (!ehNpc) return conta;
    const dados = conta.data !== null && typeof conta.data === "object" && !Array.isArray(conta.data)
      ? conta.data as Record<string, unknown> : {};
    if (dados.npcAutonomia === true || dados.npcAutonomia === false) return conta;
    const novosDados = { ...dados, npcAutonomia: true };
    tx.update(financialAccounts).set({ data: novosDados, updatedAt: new Date() })
      .where(eq(financialAccounts.id, conta.id)).run();
    return { ...conta, data: novosDados };
  };
  const pix = contas.filter((c) => c.type === "pix");
  if (pix.length === 1) return habilitarDespesasNpc(pix[0]!);
  if (pix.length > 1) return "conta_ambigua";
  if (contas.length === 1) return habilitarDespesasNpc(contas[0]!);
  if (contas.length > 1) return "conta_ambigua";
  const id = crypto.randomUUID();
  const agora = new Date();
  tx.insert(financialAccounts).values({
    id, characterId, shopId: null, companyId: null, territoryId: null,
    campaignId: cid, type: "banco", name: "Conta corrente", currency: moeda,
    balanceCents: 0, data: ehNpc ? { npcAutonomia: true } : {}, createdAt: agora, updatedAt: agora,
  }).run();
  return tx.select().from(financialAccounts).where(eq(financialAccounts.id, id)).get()!;
}

/** Conta única de débito da empresa — contrato §3.2 "a conta da
 *  empresa" (singular). 0 → sem_conta; >1 → ambígua fail-closed
 *  (escolha multi-conta fica para fatia futura — nunca adivinha). */
export function contaDebitoEmpresaNaTx(tx: Tx, cid: string, companyId: string): ContaRow | "sem_conta" | "ambigua" {
  const contas = tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.companyId, companyId)))
    .all();
  if (contas.length === 0) return "sem_conta";
  if (contas.length > 1) return "ambigua";
  return contas[0];
}

/** Liquidação de folha vencida no tempo lógico, com limite por campanha. */
export function liquidarFolhasAutonomasNaTx(
  tx: Tx, cid: string, mundoMs: number, limite = 200,
): { obrigacoesPagas: number; lotesPagos: number; pendentesSemCaixa: number } {
  const resultado = { obrigacoesPagas: 0, lotesPagos: 0, pendentesSemCaixa: 0 };

  // Folha autônoma só pode movimentar caixa de empresa que o Mestre
  // marcou explicitamente como operada por NPC. Empresas humanas mantêm
  // o fluxo manual existente, mesmo que tenham obrigações vencidas.
  const empresasAutonomas = tx.select({ id: companies.id, data: companies.data })
    .from(companies).where(and(
      eq(companies.campaignId, cid), eq(companies.status, "ativo"),
    )).all().filter((empresa) => {
      const dados = empresa.data !== null && typeof empresa.data === "object" && !Array.isArray(empresa.data)
        ? empresa.data as Record<string, unknown> : {};
      return dados.autonomiaNpc === true;
    }).map((empresa) => empresa.id);
  if (empresasAutonomas.length === 0) return resultado;
  for (const companyId of empresasAutonomas) {
    try { gerarObrigacoesFolhaNaTx(tx, cid, companyId, mundoMs); } catch { /* outra empresa não bloqueia a campanha */ }
  }

  const pendentes = tx.select({ obrigacao: payrollObligations })
    .from(payrollObligations)
    .innerJoin(characters, and(
      eq(characters.id, payrollObligations.characterId),
      eq(characters.campaignId, cid),
      eq(characters.isNpc, true),
    ))
    .where(and(
      eq(payrollObligations.campaignId, cid),
      eq(payrollObligations.status, "pendente"),
      inArray(payrollObligations.companyId, empresasAutonomas),
    )).orderBy(payrollObligations.periodEndMundoMs, payrollObligations.id)
    .limit(Math.max(1, Math.min(200, Math.floor(limite)))).all();
  const porEmpresa = new Map<string, (typeof pendentes)[number]["obrigacao"][]>();
  for (const linha of pendentes) {
    const obrigacao = linha.obrigacao;
    const lista = porEmpresa.get(obrigacao.companyId) ?? [];
    lista.push(obrigacao); porEmpresa.set(obrigacao.companyId, lista);
  }

  let indice = 0;
  for (const [companyId, obrigacoes] of porEmpresa) {
    const sp = `folha_auto_${indice++}`;
    tx.run(sql.raw(`SAVEPOINT ${sp}`));
    try {
      const debito = contaDebitoEmpresaNaTx(tx, cid, companyId);
      if (debito === "sem_conta" || debito === "ambigua") {
        resultado.pendentesSemCaixa += obrigacoes.length;
        tx.run(sql.raw(`RELEASE SAVEPOINT ${sp}`)); continue;
      }
      const total = obrigacoes.reduce((s, o) => s + o.amountCents, 0);
      if (!Number.isSafeInteger(total) || total < 0 || debito.balanceCents < total) {
        resultado.pendentesSemCaixa += obrigacoes.length;
        tx.run(sql.raw(`RELEASE SAVEPOINT ${sp}`)); continue;
      }
      const creditos = obrigacoes.map((o) => {
        const conta = contaCorrentePersonagemNaTx(tx, cid, o.characterId, debito.currency);
        if (conta === "conta_ambigua" || conta.currency !== debito.currency) throw new Error("conta_ou_moeda_invalida");
        return { obrigacao: o, conta };
      });
      const ids = obrigacoes.map((o) => o.id).sort();
      const payloadHash = crypto.createHash("sha256").update(JSON.stringify({ companyId, ids })).digest("hex");
      const requestId = `folha:auto:${payloadHash.slice(0, 32)}`;
      const existente = tx.select().from(payrollSettlements).where(and(
        eq(payrollSettlements.campaignId, cid),
        eq(payrollSettlements.companyId, companyId),
        eq(payrollSettlements.requestId, requestId),
      )).limit(1).get();
      if (existente) { tx.run(sql.raw(`RELEASE SAVEPOINT ${sp}`)); continue; }

      const settlementId = crypto.randomUUID(), agora = new Date();
      tx.insert(payrollSettlements).values({
        id: settlementId, campaignId: cid, companyId, requestId, payloadHash,
        totalCents: total, obrigacaoIds: ids, paidAtMundoMs: mundoMs,
        createdBy: null, createdAt: agora,
      }).run();
      for (const { obrigacao, conta } of creditos) {
        pernaFolha(tx, debito.id, cid, {
          kind: "folha", amountCents: -obrigacao.amountCents,
          requestId: `${obrigacao.id}:folha:debito`, counterparty: `Folha ${companyId}`,
        });
        pernaFolha(tx, conta.id, cid, {
          kind: "folha", amountCents: obrigacao.amountCents,
          requestId: `${obrigacao.id}:folha:credito`,
          counterparty: `Folha ${companyId}`,
          description: `Folha ${obrigacao.periodicidade} ciclo ${obrigacao.periodIndex}`,
        });
        tx.update(payrollObligations).set({
          status: "paga", paidAtMundoMs: mundoMs, settlementId, updatedAt: agora,
        }).where(and(eq(payrollObligations.id, obrigacao.id), eq(payrollObligations.status, "pendente"))).run();
      }
      tx.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: null, campaignId: cid, guildId: null,
        action: "folha.pagar",
        detail: { companyId, settlementId, requestId, totalCents: total, obrigacoes: obrigacoes.length, mundoMs, origem: "npc_autonomia" },
        createdAt: agora,
      }).run();
      resultado.obrigacoesPagas += obrigacoes.length; resultado.lotesPagos++;
      tx.run(sql.raw(`RELEASE SAVEPOINT ${sp}`));
    } catch {
      tx.run(sql.raw(`ROLLBACK TO SAVEPOINT ${sp}`));
      tx.run(sql.raw(`RELEASE SAVEPOINT ${sp}`));
      resultado.pendentesSemCaixa += obrigacoes.length;
    }
  }
  return resultado;
}
