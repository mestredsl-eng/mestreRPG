// C-DC1 (#411, contrato contratos-iii): defesa civil + fundo de
// emergência — desastres por território com ciclo manual do mestre
// (V1: sem gatilho automático/cron); resposta em massa reusa
// emergency_calls tipo 'desastre' (dedupe por requestId determinístico);
// verbas/doações movimentam financial_accounts 'fundo_emergencia'
// do território (UNIQUE parcial — padrão tesouraria 0071); custo do
// desastre rateado na encerramento: fundo→erário (ou erário→fundo
// sem fundo), fail-soft. Tudo NaTx; dinheiro via pernaFolha.
import { and, eq, inArray } from "drizzle-orm";
import {
  disasters, emergencyCalls, financialAccounts, moneyTransactions,
  territories, worldPlaces,
} from "../db/schema.js";
import { pernaFolha, type Tx } from "./folha.js";
import { registrarEventoCivil } from "./civil-organs.js";

export const TIPOS_DESASTRE = ["enchente", "incendio_floresta", "colapso", "outro"] as const;
export const INTENSIDADES_DESASTRE = ["leve", "moderada", "grave", "extrema"] as const;
export const STATUS_DESASTRE_ATIVOS = ["monitoramento", "ativo", "contido"] as const;

type DisasterRow = typeof disasters.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

/** Transição válida do desastre (V1 manual): monitoramento→ativo→
 *  contido→encerrado + encerrado terminal. Devolve status ou null. */
export function proximaTransicaoDesastre(atual: string, verbo: string): string | null {
  const mapa: Record<string, Record<string, string>> = {
    monitoramento: { ativar: "ativo", encerrar: "encerrado" },
    ativo: { conter: "contido", encerrar: "encerrado" },
    contido: { encerrar: "encerrado" },
  };
  return mapa[atual]?.[verbo] ?? null;
}

/** Conta do fundo de emergência do território — criada on-demand na
 *  tx quando o fundo ainda não existe (mesmo padrão erarioNaTx:
 *  conta zerada + perna saldo_inicial amount 0). UNIQUE parcial
 *  fin_accounts_fundo_unico fecha duplicata. */
export function fundoEmergenciaNaTx(
  tx: Tx, cid: string, territoryId: string,
): ContaRow {
  const existente = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, cid),
    eq(financialAccounts.territoryId, territoryId),
    eq(financialAccounts.type, "fundo_emergencia"),
  )).get();
  if (existente) return existente;
  const terr = tx.select().from(territories)
    .where(and(eq(territories.id, territoryId), eq(territories.campaignId, cid))).get();
  const id = crypto.randomUUID();
  const agora = new Date();
  tx.insert(financialAccounts).values({
    id, characterId: null, shopId: null, companyId: null, territoryId,
    campaignId: cid, type: "fundo_emergencia",
    name: `Fundo de Emergência — ${terr?.nome ?? territoryId}`,
    currency: "BRL", balanceCents: 0, data: {}, createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(), characterId: null, shopId: null, companyId: null,
    territoryId, campaignId: cid, kind: "saldo_inicial",
    amount: 0, currency: "BRL", account: "fundo_emergencia", accountId: id,
    amountCents: 0, balanceBeforeCents: 0, balanceAfterCents: 0,
    description: "Abertura do fundo de emergência", requestId: `fundo:${territoryId}:saldo_inicial`,
    createdAt: agora,
  }).run();
  return tx.select().from(financialAccounts).where(eq(financialAccounts.id, id)).get()!;
}

/** Erário tesouraria do território — mesma disciplina do fundo:
 *  cria on-demand quando ausente (socorro nunca fica sem conta). */
export function erarioTerritorioNaTx(
  tx: Tx, cid: string, territoryId: string,
): ContaRow {
  const existente = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, cid),
    eq(financialAccounts.territoryId, territoryId),
    eq(financialAccounts.type, "tesouraria"),
  )).get();
  if (existente) return existente;
  const terr = tx.select().from(territories)
    .where(and(eq(territories.id, territoryId), eq(territories.campaignId, cid))).get();
  const id = crypto.randomUUID();
  const agora = new Date();
  tx.insert(financialAccounts).values({
    id, characterId: null, shopId: null, companyId: null, territoryId,
    campaignId: cid, type: "tesouraria",
    name: `Erário — ${terr?.nome ?? territoryId}`,
    currency: "BRL", balanceCents: 0, data: {}, createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(), characterId: null, shopId: null, companyId: null,
    territoryId, campaignId: cid, kind: "saldo_inicial",
    amount: 0, currency: "BRL", account: "tesouraria", accountId: id,
    amountCents: 0, balanceBeforeCents: 0, balanceAfterCents: 0,
    description: "Abertura do erário", requestId: `erario:${territoryId}:saldo_inicial`,
    createdAt: agora,
  }).run();
  return tx.select().from(financialAccounts).where(eq(financialAccounts.id, id)).get()!;
}

/** Rateio do custo do desastre na encerramento (manual ou relógio):
 *  custoCents>0 e ainda não rateado → fundo paga o erário quando
 *  existe e tem saldo; sem fundo → erário paga o fundo (criado
 *  on-demand); sem saldo suficiente em ambos → data.custo_pendente
 *  (fail-soft — encerramento nunca aborta). Idempotente por
 *  data.custo_rateado. */
export function ratearCustoDesastreNaTx(
  tx: Tx, d: DisasterRow, actorId: string | null,
) {
  const dados = { ...((d.data ?? {}) as Record<string, unknown>) };
  if (dados.custo_rateado === true || dados.custo_pendente === true) return;
  const custo = d.custoCents;
  if (!custo || custo <= 0) return;
  const fundo = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, d.campaignId),
    eq(financialAccounts.territoryId, d.territoryId),
    eq(financialAccounts.type, "fundo_emergencia"),
  )).get() ?? null;
  const erario = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, d.campaignId),
    eq(financialAccounts.territoryId, d.territoryId),
    eq(financialAccounts.type, "tesouraria"),
  )).get() ?? null;
  const base = `desastre:${d.id}`;
  if (fundo && fundo.balanceCents >= custo) {
    const er = erario ?? erarioTerritorioNaTx(tx, d.campaignId, d.territoryId);
    pernaFolha(tx, fundo.id, d.campaignId, {
      kind: "defesa_desastre", amountCents: -custo,
      requestId: `${base}:debito`, counterparty: er.id, createdBy: actorId,
    });
    pernaFolha(tx, er.id, d.campaignId, {
      kind: "defesa_desastre", amountCents: custo,
      requestId: `${base}:credito`, counterparty: fundo.id, createdBy: actorId,
    });
    dados.custo_rateado = true;
    dados.custo_rateado_para = "fundo";
  } else if (erario && erario.balanceCents >= custo) {
    const fu = fundo ?? fundoEmergenciaNaTx(tx, d.campaignId, d.territoryId);
    pernaFolha(tx, erario.id, d.campaignId, {
      kind: "defesa_desastre", amountCents: -custo,
      requestId: `${base}:debito`, counterparty: fu.id, createdBy: actorId,
    });
    pernaFolha(tx, fu.id, d.campaignId, {
      kind: "defesa_desastre", amountCents: custo,
      requestId: `${base}:credito`, counterparty: erario.id, createdBy: actorId,
    });
    dados.custo_rateado = true;
    dados.custo_rateado_para = "erario";
  } else {
    dados.custo_pendente = true;
  }
  tx.update(disasters).set({ data: dados, updatedAt: new Date() })
    .where(eq(disasters.id, d.id)).run();
}

/** Resposta em massa: emergency_calls tipo 'desastre' para cada
 *  affected_place (ou todos os lugares do território quando a lista
 *  está vazia). Dedupe por requestId determinístico
 *  `desastre:{id}:call:{placeId}` — UNIQUE parcial de
 *  emergency_calls torna a operação idempotente. Chamada existente
 *  ativa no place não é duplicada (verificação prévia). Retorna o
 *  número de chamadas efetivamente criadas. */
export function respostaDesastreNaTx(
  tx: Tx, d: DisasterRow, mundoMs: number,
): { criadas: number; puladas: number } {
  const afetados = ((d.affectedPlaces ?? []) as Array<{ place_id?: string; placeId?: string }>)
    .map((a) => a.place_id ?? a.placeId).filter((x): x is string => !!x);
  const places = afetados.length
    ? tx.select().from(worldPlaces).where(and(
        eq(worldPlaces.campaignId, d.campaignId), inArray(worldPlaces.id, afetados),
      )).all()
    : tx.select().from(worldPlaces).where(and(
        eq(worldPlaces.campaignId, d.campaignId), eq(worldPlaces.territoryId, d.territoryId),
      )).all();
  const agora = new Date();
  let criadas = 0, puladas = 0;
  for (const p of places.filter((x) => !x.arquivado)) {
    const requestId = `desastre:${d.id}:call:${p.id}`;
    const existente = tx.select({ id: emergencyCalls.id }).from(emergencyCalls)
      .where(and(eq(emergencyCalls.campaignId, d.campaignId), eq(emergencyCalls.requestId, requestId))).get();
    if (existente) { puladas++; continue; }
    const ativa = tx.select({ id: emergencyCalls.id }).from(emergencyCalls)
      .where(and(
        eq(emergencyCalls.campaignId, d.campaignId),
        eq(emergencyCalls.placeId, p.id),
        inArray(emergencyCalls.status, ["aberto", "despachado", "em_campo"]),
      )).get();
    if (ativa) { puladas++; continue; }
    tx.insert(emergencyCalls).values({
      id: crypto.randomUUID(), campaignId: d.campaignId,
      placeId: p.id, characterId: null,
      tipo: "desastre", status: "aberto",
      custoCents: null, cobrarCidadao: false,
      descricao: `Desastre ${d.tipo} — resposta civil`,
      abertoMundoMs: mundoMs,
      requestId, payloadHash: null,
      data: { desastre_id: d.id },
      createdAt: agora, updatedAt: agora,
    }).run();
    criadas++;
  }
  if (criadas) {
    const dados = { ...((d.data ?? {}) as Record<string, unknown>) };
    dados.chamadas_gerados = ((dados.chamadas_gerados as number | undefined) ?? 0) + criadas;
    tx.update(disasters).set({ data: dados, updatedAt: new Date() })
      .where(eq(disasters.id, d.id)).run();
  }
  return { criadas, puladas };
}

/** Hook do relógio: desastre ativo/contido/monitoramento com
 *  fim_mundo_ms vencido → 'encerrado' + rateio de custo. V1 não tem
 *  gatilho de criação automático (só mestre/emergência manual). */
export function materializarDesastresNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  emitir?: (evento: { acao: string; desastre: DisasterRow }) => void,
) {
  const vencidos = tx.select().from(disasters).where(and(
    eq(disasters.campaignId, campaignId),
    inArray(disasters.status, [...STATUS_DESASTRE_ATIVOS]),
  )).all().filter((d) => d.fimMundoMs != null && mundoMs >= d.fimMundoMs);
  for (const d of vencidos) {
    const upd = tx.update(disasters).set({
      status: "encerrado", updatedAt: new Date(),
    }).where(and(eq(disasters.id, d.id), inArray(disasters.status, [...STATUS_DESASTRE_ATIVOS]))).returning().all();
    for (const u of upd) {
      ratearCustoDesastreNaTx(tx, u, null);
      const [final] = tx.select().from(disasters).where(eq(disasters.id, u.id)).all();
      emitir?.({ acao: "defesa.incidente", desastre: final });
    }
  }
}
