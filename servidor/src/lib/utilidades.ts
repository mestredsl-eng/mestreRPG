// I1 (#286, adjudicação 7337524946): geração de fiscalCobrancas
// utility_<tipo> no ciclo do relógio de mundo. Rodada NaTx junto ao
// avanço (mesmo padrão gerarObrigacoesFolhaNaTx). Regras:
// - Só gera para utility com cobranca_ativa=true;
// - O tributo vem SEMPRE de fiscal_tributos existente (data.utilityTipo
//   = tipo ou nome 'utility_<tipo>') — valor nunca hardcoded;
// - Consumidores: properties do território (titular personagem/empresa)
//   e shops vinculadas a world_places do território (empresa dona);
// - Idempotente: requestId determinístico por (utility,consumidor,
//   período) + uniqueIndex fiscal_cobranca_request_idx — replay do
//   avanço não duplica; violação de unique = já existe, segue;
// - Lançamento NÃO gera perna (débito só na arrecadação — T6 fiscal).
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  financialAccounts, fiscalCobrancas, fiscalTributos, properties,
  shops, territoryUtilities, territories, worldPlaces, moneyTransactions,
} from "../db/schema.js";
import { mundoAgoraNaTx } from "./relogio-mundo.js";

export type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

function erarioNaTx(tx: Tx, cid: string, terr: { id: string; nome: string }) {
  const [existente] = tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.territoryId, terr.id)))
    .limit(1).all();
  if (existente) return existente;
  const id = crypto.randomUUID();
  const agora = new Date();
  tx.insert(financialAccounts).values({
    id, characterId: null, shopId: null, companyId: null, territoryId: terr.id,
    campaignId: cid, type: "tesouraria", name: `Erário — ${terr.nome}`,
    currency: "BRL", balanceCents: 0, data: {}, createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(), characterId: null, shopId: null, companyId: null,
    territoryId: terr.id, campaignId: cid, kind: "saldo_inicial",
    amount: 0, currency: "BRL", account: "tesouraria", accountId: id,
    amountCents: 0, balanceBeforeCents: 0, balanceAfterCents: 0,
    description: "Abertura do erário", requestId: `erario:${terr.id}:saldo_inicial`,
    createdAt: agora,
  }).run();
  return tx.select().from(financialAccounts).where(eq(financialAccounts.id, id)).get()!;
}

export function gerarCobrancasUtilidadesNaTx(tx: Tx, cid: string) {
  const utils = tx.select().from(territoryUtilities)
    .where(and(eq(territoryUtilities.campaignId, cid), eq(territoryUtilities.cobrancaAtiva, true)))
    .all();
  if (!utils.length) return;
  const tributos = tx.select().from(fiscalTributos)
    .where(and(eq(fiscalTributos.campaignId, cid), eq(fiscalTributos.status, "ativo"))).all();
  const places = tx.select({ id: worldPlaces.id, territoryId: worldPlaces.territoryId, shopId: worldPlaces.shopId })
    .from(worldPlaces).where(eq(worldPlaces.campaignId, cid)).all();
  const props = tx.select().from(properties)
    .where(and(eq(properties.campaignId, cid))).all();
  const lojas = tx.select({ id: shops.id, companyId: shops.companyId })
    .from(shops).where(eq(shops.campaignId, cid)).all();
  const lojaPorId = new Map(lojas.map((l) => [l.id, l]));
  const agora = new Date();

  for (const u of utils) {
    // tributo utility_<tipo> do MESMO território — data.utilityTipo ou
    // nome convencional; sem tributo configurado → sem cobrança.
    const trib = tributos.find((t) =>
      t.territoryId === u.territoryId && t.status === "ativo" &&
      (((t.data ?? {}) as Record<string, unknown>).utilityTipo === u.tipo ||
       t.nome === `utility_${u.tipo}`));
    if (!trib) continue;
    const [terr] = tx.select({ id: territories.id, nome: territories.nome }).from(territories)
      .where(eq(territories.id, u.territoryId)).limit(1).all();
    if (!terr) continue;

    // consumidores do território (dedup por kind+id)
    const consumidores = new Map<string, { kind: string; id: string }>();
    for (const p of props) {
      if (p.territoryId !== u.territoryId) continue;
      if (p.characterId) consumidores.set(`personagem:${p.characterId}`, { kind: "personagem", id: p.characterId });
      else if (p.companyId) consumidores.set(`empresa:${p.companyId}`, { kind: "empresa", id: p.companyId });
    }
    for (const pl of places) {
      if (pl.territoryId !== u.territoryId || !pl.shopId) continue;
      const loja = lojaPorId.get(pl.shopId);
      if (loja?.companyId) consumidores.set(`empresa:${loja.companyId}`, { kind: "empresa", id: loja.companyId });
    }
    if (!consumidores.size) continue;

    const erario = erarioNaTx(tx, cid, terr);
    for (const cons of consumidores.values()) {
      const contas = cons.kind === "personagem"
        ? tx.select().from(financialAccounts)
            .where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.characterId, cons.id))).all()
        : tx.select().from(financialAccounts)
            .where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.companyId, cons.id))).all();
      if (!contas.length) continue; // sem conta → não há quem cobrar
      // TG 7349073722 P2: conta pagadora NUNCA é contas[0] arbitrário.
      // Mesmo contrato do lançamento manual (fiscal.ts): contaId
      // explícito em trib.data.contaPagadoraId validada contra as
      // contas do consumidor, OU conta única; ambíguas → fail-closed
      // (pula o ciclo — o relógio não tem request para 409).
      const contaPagadoraId = ((trib.data ?? {}) as Record<string, unknown>).contaPagadoraId;
      let pagador;
      if (typeof contaPagadoraId === "string" && contaPagadoraId) {
        pagador = contas.find((c) => c.id === contaPagadoraId);
        if (!pagador) continue; // conta configurada não pertence ao consumidor
      } else if (contas.length === 1) {
        pagador = contas[0];
      } else {
        continue; // ambígua sem contaId → não gera (fail-closed)
      }
      let valorCents: number;
      if (trib.formaCalculo === "valor") {
        valorCents = trib.valorCents ?? 0;
      } else {
        const base = contas.reduce((s, c) => s + c.balanceCents, 0);
        valorCents = Math.round(Math.max(0, base) * (trib.aliquotaBp ?? 0) / 10000);
      }
      if (valorCents <= 0) continue;
      // I1 ruling (FILHO I1-7): tributo 'anual' ⇒ periodo_ano derivado
      // do relógio de mundo NaTx — 1 + floor(mundoAgora / 365d).
      // trib.periodoAno do cadastro nunca é copiado; 'unico' ⇒ NULL.
      const ANO_MUNDO_MS = 365 * 24 * 60 * 60 * 1000;
      const periodo = trib.periodicidade === "anual"
        ? 1 + Math.floor(mundoAgoraNaTx(tx, cid) / ANO_MUNDO_MS)
        : null;
      const requestId = `util:${u.id}:${cons.kind}:${cons.id}:${periodo ?? "sempre"}`;
      const [dup] = tx.select({ id: fiscalCobrancas.id }).from(fiscalCobrancas)
        .where(and(eq(fiscalCobrancas.campaignId, cid), eq(fiscalCobrancas.requestId, requestId)))
        .limit(1).all();
      if (dup) continue;
      try {
        tx.insert(fiscalCobrancas).values({
          id: crypto.randomUUID(), campaignId: cid, tributoId: trib.id,
          territoryId: u.territoryId, contribuinteKind: cons.kind, contribuinteId: cons.id,
          periodoAno: periodo, valorCents, status: "pendente",
          erarioAccountId: erario.id, pagadorAccountId: pagador.id,
          requestId, payloadHash: null, venceMundoMs: null, pagoMundoMs: null,
          createdAt: agora, updatedAt: agora,
        }).run();
      } catch (e) {
        // unique de request/domínio = já gerada neste ciclo — segue.
        if (!String((e as Error).message).includes("UNIQUE")) throw e;
      }
    }
  }
}
