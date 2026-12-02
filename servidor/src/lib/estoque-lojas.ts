// E1 (#286, contrato TG adjudicado 7337524946): varredura de validade
// de estoque de lojas no avanço do relógio de MUNDO + gate de horário
// comercial. Tempo sempre em ms de mundo — nunca wall-clock.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaignRelogioMundo, shopOffers } from "../db/schema.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { mundoAgoraNaTx, DIA_MUNDO_MS } from "./relogio-mundo.js";

const db = getDb();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Leitura do relógio de mundo fora de tx (gate de horário em rotas
 *  pré-tx): acumulado + segmento vivo corrente — mesma fórmula de
 *  mundoAgoraNaTx (relogio-mundo.ts:5). */
export function mundoAgoraCampanha(cid: string, agoraMs = Date.now()): number {
  const r = db.select().from(campaignRelogioMundo).where(eq(campaignRelogioMundo.campaignId, cid)).get();
  if (!r) return 0;
  const seg = r.vivo && r.segmentoInicioMs != null ? Math.max(0, agoraMs - r.segmentoInicioMs) : 0;
  return r.acumuladoMs + seg;
}

/**
 * Varre ofertas com `data.validade_mundo_ms` vencida no tempo de mundo
 * atual. `data.perda_total` (default true) zera o estoque; false
 * conserva o restante sem repor. Emite `loja.perda_estoque` (público,
 * fail-closed via classificador de eventos civis).
 * Idempotente por construção: oferta zerada não volta a disparar
 * (stockQty=0 + flag data.perda_registrada_mundo_ms).
 */
export function varrerValidadesLojasNaTx(tx: Tx, cid: string): number {
  const mundo = mundoAgoraNaTx(tx, cid);
  const ofertas = tx.select().from(shopOffers)
    .where(and(eq(shopOffers.campaignId, cid), eq(shopOffers.isActive, true))).all();
  let perdas = 0;
  for (const of of ofertas) {
    const d = (of.data ?? {}) as Record<string, unknown>;
    const validade = typeof d.validade_mundo_ms === "number" ? d.validade_mundo_ms : null;
    if (validade == null || validade > mundo) continue;
    if (d.perda_registrada_mundo_ms != null) continue; // já varrida
    const perdaTotal = d.perda_total !== false;
    const novoEstoque = perdaTotal ? 0 : of.stockQty;
    if (of.stockQty !== null) {
      tx.update(shopOffers).set({
        stockQty: novoEstoque,
        data: { ...d, perda_registrada_mundo_ms: mundo },
        updatedAt: new Date(),
      }).where(eq(shopOffers.id, of.id)).run();
    } else {
      tx.update(shopOffers).set({
        data: { ...d, perda_registrada_mundo_ms: mundo },
        updatedAt: new Date(),
      }).where(eq(shopOffers.id, of.id)).run();
    }
    registrarEventoCivil(tx, {
      campaignId: cid, acao: "loja.perda_estoque", entidade: "shop_offer",
      entidadeId: of.id,
      depois: { shopId: of.shopId, offerId: of.id, validadeMundoMs: validade, estoqueAnterior: of.stockQty, perdaTotal },
    });
    perdas++;
  }
  return perdas;
}

/** Minutos do dia-mundo [0,1440) e dia-da-semana [0,6] derivados do
 *  relógio canônico (DIA_MUNDO_MS = 24h — mundo corre em tempo real
 *  enquanto vivo; dia 0 = primeiro dia do ciclo de 7). */
export function minutoDoDiaMundo(mundoMs: number): number {
  return Math.floor(((mundoMs % DIA_MUNDO_MS) / DIA_MUNDO_MS) * 1440);
}
export function diaSemanaMundo(mundoMs: number): number {
  return Math.floor(mundoMs / (7 * DIA_MUNDO_MS)) % 7;
}

export interface JanelaHorario { ini: number; fim: number }

/** Interpreta `shops.data.horario` = { dias_semana?: number[], janelas?: [[ini,fim]...] }.
 *  Formato canônico do contrato: `{dias_semana:[[abertura,fechamento]]}` —
 *  chaves alternativas aceitas por tolerância: janelas como array de pares
 *  ou `horarios` (mesmo shape). Minutos do dia-mundo; janela que cruza
 *  meia-noite (fim<ini) é suportada. Sem horário configurado → sempre aberto. */
export function lojaAbertaEmMundo(data: unknown, mundoMs: number): boolean {
  const h = (data ?? {}) as Record<string, unknown>;
  const horario = (h.horario ?? h.horarios) as Record<string, unknown> | undefined;
  if (!horario || typeof horario !== "object") return true;
  const janelasRaw = horario.janelas ?? horario.dias_semana;
  const diasRaw = horario.dias ?? horario.diasSemana ?? horario.dias_semana_dias;
  if (!Array.isArray(janelasRaw) || janelasRaw.length === 0) return true;
  const dia = diaSemanaMundo(mundoMs);
  const minuto = minutoDoDiaMundo(mundoMs);
  // dias_semana opcional: ausente = todos os dias
  if (Array.isArray(diasRaw) && diasRaw.length > 0 && !diasRaw.includes(dia)) return false;
  for (const j of janelasRaw) {
    if (!Array.isArray(j) || j.length < 2) continue;
    const ini = Number(j[0]); const fim = Number(j[1]);
    if (!Number.isFinite(ini) || !Number.isFinite(fim)) continue;
    if (fim < ini) {
      // cruza meia-noite: [ini,1440) ∪ [0,fim)
      if (minuto >= ini || minuto < fim) return true;
    } else if (minuto >= ini && minuto < fim) return true;
  }
  return false;
}
