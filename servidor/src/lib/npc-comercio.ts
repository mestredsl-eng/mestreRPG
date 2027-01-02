import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import {
  characters, companies, financialAccounts, inventoryEntries, itemTemplates,
  moneyTransactions, shopOffers, shopOrders, shops,
} from "../db/schema.js";
import { lojaAbertaEmMundo, ofertaVencidaEmMundo } from "./estoque-lojas.js";
import type { Tx } from "./titularidade.js";
import { carregarRegrasSincrono } from "./regras.js";
import { avaliarOrcamentoCompraNpc } from "./npc-orcamento.js";

export type NecessidadeCompraNpc = "comer" | "beber";

function objeto(data: unknown): Record<string, unknown> {
  return data !== null && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown> : {};
}

export function ofertaAtendeNecessidadeNpc(data: unknown, necessidade: NecessidadeCompraNpc): boolean {
  return objeto(data).necessidadeNpc === necessidade;
}

/** Chave estável por campanha, NPC, ciclo e necessidade; retries não duplicam compras. */
export function requestIdCompraNpc(
  campaignId: string, characterId: string, mundoMs: number, necessidade: NecessidadeCompraNpc,
): string {
  const digest = crypto.createHash("sha256")
    .update([campaignId, characterId, String(mundoMs), necessidade].join(":"))
    .digest("hex");
  return `npc-buy:${digest.slice(0, 48)}`;
}

function contaCaixaDaLoja(contas: (typeof financialAccounts.$inferSelect)[]) {
  const caixas = contas.filter((c) => objeto(c.data).papel === "caixa");
  if (caixas.length === 1) return caixas[0];
  if (caixas.length > 1) return null;
  return contas.length === 1 && objeto(contas[0].data).papel !== "reserva" ? contas[0] : null;
}

/**
 * Compra autônoma de um item de necessidade crítica.
 *
 * Opt-ins obrigatórios:
 * - shop.data.npcAutonomia=true e shop.data.worldPlaceId=currentPlaceId;
 * - para loja de empresa, companies.data.autonomiaNpc=true;
 * - offer.data.necessidadeNpc exatamente "comer" ou "beber";
 * - conta do NPC com data.npcAutonomia=true.
 *
 * A compra usa a conta do próprio personagem, o caixa da loja, o estoque,
 * o ledger, o recibo e o inventário canônicos, na mesma transação do tick.
 * Saldo/estoque ausente significa não comprar; não cria crédito ou recursos.
 */
export function comprarNecessidadeNpcNaTx(
  tx: Tx,
  campaignId: string,
  characterId: string,
  mundoMs: number,
  necessidade: NecessidadeCompraNpc,
  urgencia = 0,
): boolean {
  const [npc] = tx.select({
    id: characters.id, data: characters.data, currentPlaceId: characters.currentPlaceId,
    status: characters.status, isNpc: characters.isNpc,
  }).from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId)))
    .limit(1).all();
  if (!npc || !npc.isNpc || !["aprovada", "reaberta"].includes(npc.status) || !npc.currentPlaceId) return false;

  const requestId = requestIdCompraNpc(campaignId, characterId, mundoMs, necessidade);
  const fingerprint = crypto.createHash("sha256")
    .update(JSON.stringify({ op: "npc_compra_necessidade_v1", campaignId, characterId, necessidade, mundoMs }))
    .digest("hex");
  const [pedidoAnterior] = tx.select().from(shopOrders).where(and(
    eq(shopOrders.campaignId, campaignId),
    eq(shopOrders.actorKind, "npc"),
    eq(shopOrders.actorId, characterId),
    eq(shopOrders.direction, "compra"),
    eq(shopOrders.requestId, requestId),
  )).limit(1).all();
  if (pedidoAnterior) {
    return objeto(pedidoAnterior.data).fingerprint === fingerprint;
  }

  const contasNpc = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.characterId, characterId),
  )).all().filter((c) => objeto(c.data).npcAutonomia === true && c.type !== "cartao_credito");
  // Ambiguidade de titularidade/conta fecha a operação em vez de escolher saldo arbitrariamente.
  if (contasNpc.length !== 1) return false;
  const contaNpc = contasNpc[0];

  const lojas = tx.select().from(shops).where(and(
    eq(shops.campaignId, campaignId), eq(shops.isOpen, true),
  )).all().filter((loja) => {
    const data = objeto(loja.data);
    return data.npcAutonomia === true && data.worldPlaceId === npc.currentPlaceId
      && lojaAbertaEmMundo(loja.data, mundoMs);
  }).sort((a, b) => a.id.localeCompare(b.id));

  for (const loja of lojas) {
    if (loja.companyId) {
      const [empresa] = tx.select({ data: companies.data, status: companies.status }).from(companies)
        .where(and(eq(companies.id, loja.companyId), eq(companies.campaignId, campaignId)))
        .limit(1).all();
      if (!empresa || empresa.status !== "ativo" || objeto(empresa.data).autonomiaNpc !== true) continue;
    }

    const contasLoja = tx.select().from(financialAccounts)
      .where(and(eq(financialAccounts.shopId, loja.id), eq(financialAccounts.campaignId, campaignId))).all();
    const caixa = contaCaixaDaLoja(contasLoja);
    if (!caixa || caixa.currency !== contaNpc.currency) continue;

    const ofertas = tx.select().from(shopOffers).where(and(
      eq(shopOffers.shopId, loja.id),
      eq(shopOffers.campaignId, campaignId),
      eq(shopOffers.isActive, true),
    )).orderBy(asc(shopOffers.priceCents), asc(shopOffers.id)).all()
      .filter((oferta) => ofertaAtendeNecessidadeNpc(oferta.data, necessidade)
        && oferta.priceCents > 0 && Number.isSafeInteger(oferta.priceCents)
        && (oferta.stockQty === null || oferta.stockQty > 0)
        && !ofertaVencidaEmMundo(oferta.data, mundoMs)
        && (!oferta.currency || oferta.currency === contaNpc.currency));

    for (const oferta of ofertas) {
      if (caixa.currency !== oferta.currency && oferta.currency) continue;
      const dadosContaNpc = objeto(contaNpc.data);
      const reservaMinimaCents = Number.isSafeInteger(dadosContaNpc.reservaMinimaCents) ? Number(dadosContaNpc.reservaMinimaCents) : 0;
      const limiteCompraCents = Number.isSafeInteger(dadosContaNpc.limiteCompraCents) ? Number(dadosContaNpc.limiteCompraCents) : null;
      const orcamento = avaliarOrcamentoCompraNpc({ saldoCents: contaNpc.balanceCents, precoCents: oferta.priceCents, reservaMinimaCents, limiteCompraCents, urgencia, permitirUsoReservaEmergencial: dadosContaNpc.permitirUsoReservaEmergencial === true });
      if (!orcamento.permitida) continue;
      const regrasFinanceiras = carregarRegrasSincrono(tx, campaignId);
      const casasDecimaisBrutas = regrasFinanceiras?.config?.financeiro?.casasDecimais;
      const casasDecimais = Number.isInteger(casasDecimaisBrutas)
          && Number(casasDecimaisBrutas) >= 0 && Number(casasDecimaisBrutas) <= 6
        ? Number(casasDecimaisBrutas) : 2;
      const agora = new Date();
      const orderId = crypto.randomUUID();
      const txOut = crypto.randomUUID();
      const txIn = crypto.randomUUID();
      const novoSaldoNpc = orcamento.saldoAposCents;
      const novoSaldoCaixa = caixa.balanceCents + oferta.priceCents;
      if (!Number.isSafeInteger(novoSaldoCaixa)) continue;
      const baixa = oferta.stockQty === null ? null : tx.update(shopOffers)
        .set({ stockQty: oferta.stockQty - 1, updatedAt: agora })
        .where(and(eq(shopOffers.id, oferta.id), eq(shopOffers.stockQty, oferta.stockQty))).run();
      if (baixa && baixa.changes !== 1) continue;

      const saida = tx.update(financialAccounts).set({ balanceCents: novoSaldoNpc, updatedAt: agora })
        .where(and(eq(financialAccounts.id, contaNpc.id), eq(financialAccounts.balanceCents, contaNpc.balanceCents))).run();
      if (saida.changes !== 1) throw new Error("npc_conta_alterada_concorrente");
      const entrada = tx.update(financialAccounts).set({ balanceCents: novoSaldoCaixa, updatedAt: agora })
        .where(and(eq(financialAccounts.id, caixa.id), eq(financialAccounts.balanceCents, caixa.balanceCents))).run();
      if (entrada.changes !== 1) throw new Error("caixa_loja_alterado_concorrente");

      tx.insert(moneyTransactions).values({
        id: txOut, characterId, shopId: loja.id, campaignId, kind: "compra",
        amount: -(oferta.priceCents / 10 ** casasDecimais), currency: contaNpc.currency,
        account: contaNpc.type, accountId: contaNpc.id, amountCents: -oferta.priceCents,
        balanceBeforeCents: contaNpc.balanceCents, balanceAfterCents: novoSaldoNpc,
        counterparty: `Loja: ${loja.name}`, description: `Compra autônoma NPC: ${oferta.name}`,
        requestId: `${requestId}:out`, createdBy: null, createdAt: agora,
      }).run();
      tx.insert(moneyTransactions).values({
        id: txIn, shopId: loja.id, campaignId, kind: "venda",
        amount: oferta.priceCents / 10 ** casasDecimais, currency: caixa.currency,
        account: caixa.type, accountId: caixa.id, amountCents: oferta.priceCents,
        balanceBeforeCents: caixa.balanceCents, balanceAfterCents: novoSaldoCaixa,
        counterparty: `NPC: ${npc.id}`, description: `Venda para NPC: ${oferta.name}`,
        requestId: `${requestId}:in`, createdBy: null, createdAt: agora,
      }).run();

      let itemData: Record<string, unknown> = {};
      if (oferta.itemTemplateId) {
        const [template] = tx.select().from(itemTemplates).where(and(
          eq(itemTemplates.id, oferta.itemTemplateId),
          eq(itemTemplates.campaignId, campaignId),
          eq(itemTemplates.isActive, true),
        )).limit(1).all();
        if (!template) throw new Error("npc_oferta_template_indisponivel");
        itemData = { ...objeto(template.data), templateId: template.id };
      }
      tx.insert(inventoryEntries).values({
        id: crypto.randomUUID(), characterId, name: oferta.name, quantity: 1,
        description: oferta.description ?? null, category: oferta.category ?? null,
        location: null, condition: null, weight: null,
        data: {
          ...itemData,
          aquisicao: {
            formato: "unitario-v1", origem: "loja", shopId: loja.id, offerId: oferta.id,
            orderId, requestId, unitCents: oferta.priceCents,
            totalCents: oferta.priceCents, qtdOriginal: 1,
          },
        },
        createdAt: agora, updatedAt: agora,
      }).run();

      tx.insert(shopOrders).values({
        id: orderId, campaignId, shopId: loja.id, requestId,
        createdBy: null, actorKind: "npc", actorId: characterId, direction: "compra",
        buyerCharacterId: characterId, buyerCompanyId: null,
        items: [{ offerId: oferta.id, name: oferta.name, qty: 1, unitCents: oferta.priceCents }],
        totalCents: oferta.priceCents, currency: contaNpc.currency,
        status: "concluido", moneyTransactionIds: [txOut, txIn],
        data: { fingerprint, origem: "necessidade_autonoma", necessidade, mundoMs, orcamento: { motivo: orcamento.motivo, saldoAntesCents: contaNpc.balanceCents, saldoDepoisCents: novoSaldoNpc, reservaMinimaCents: orcamento.reservaMinimaCents } },
        createdAt: agora,
      }).run();
      return true;
    }
  }
  return false;
}
