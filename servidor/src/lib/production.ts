// B+C (#286, contrato-BC): motor unificado de produção — um primitivo
// insumo→produto para rural/industrial/artesanal. Tudo NaTx:
// consumo de inputs atômico na criação, conclusão SÓ no hook do
// relógio (mesma tx do avanço), cancel em fila reembolsa / em producao
// irreversível (override mestre perde inputs, auditado).
// Executor personagem → inventory_entries; empresa → shop_offers da
// vitrine (shops.companyId); destino congelado na criação do job.
import { and, eq, inArray, lte, lt } from "drizzle-orm";
import {
  companies, inventoryEntries, itemTemplates, productionJobs,
  recipes, shopOffers, shops,
} from "../db/schema.js";
import type { Tx } from "./folha.js";

export type RecipeRow = typeof recipes.$inferSelect;
export type JobRow = typeof productionJobs.$inferSelect;
export type ItemRef = { itemTemplateId: string; qty: number; destino?: string };

function erroStatus(msg: string, status: number): never {
  throw Object.assign(new Error(msg), { status });
}

/** Vitrine da empresa = primeira loja associada (shops.companyId).
 *  Sem vitrine → empresa_sem_vitrine (contrato: empresa produz
 *  consumindo/entregando estoque B2B da sua shop). */
export function vitrineDaEmpresaNaTx(tx: Tx, campaignId: string, empresaId: string) {
  const [loja] = tx.select().from(shops)
    .where(and(eq(shops.campaignId, campaignId), eq(shops.companyId, empresaId)))
    .orderBy(shops.createdAt).limit(1).all();
  return loja ?? null;
}

function templatesNaTx(tx: Tx, campaignId: string, ids: string[]) {
  if (!ids.length) return new Map<string, typeof itemTemplates.$inferSelect>();
  const rows = tx.select().from(itemTemplates)
    .where(and(eq(itemTemplates.campaignId, campaignId), inArray(itemTemplates.id, ids))).all();
  return new Map(rows.map((r) => [r.id, r]));
}

/** Consome `qty` de cada input do executor. Retorna snapshot exato
 *  para reembolso ({itemTemplateId,nome,qty}). Tudo-ou-nada: qualquer
 *  falta → erro antes de qualquer mutação (valida totais primeiro). */
export function consumirInputsNaTx(
  tx: Tx, campaignId: string,
  executorType: string, executorId: string,
  inputs: ItemRef[],
): { itemTemplateId: string; nome: string; qty: number }[] {
  if (!inputs.length) return [];
  const tplIds = [...new Set(inputs.map((i) => i.itemTemplateId))];
  const tpls = templatesNaTx(tx, campaignId, tplIds);
  for (const i of inputs) {
    const tpl = tpls.get(i.itemTemplateId);
    if (!tpl || !tpl.isActive) erroStatus("input_template_inexistente", 404);
    if (!Number.isInteger(i.qty) || i.qty <= 0) erroStatus("input_invalido", 400);
  }
  const snapshot: { itemTemplateId: string; nome: string; qty: number }[] = [];

  if (executorType === "personagem") {
    // inventário do personagem — casa por data.itemTemplateId OU nome
    // do template (entradas legadas sem vínculo explícito).
    const entries = tx.select().from(inventoryEntries)
      .where(eq(inventoryEntries.characterId, executorId)).all();
    const saldo = new Map<string, number>();
    for (const e of entries) {
      const d = (e.data ?? {}) as Record<string, unknown>;
      const tplId = typeof d.itemTemplateId === "string" ? d.itemTemplateId : null;
      for (const i of inputs) {
        const tpl = tpls.get(i.itemTemplateId)!;
        if ((tplId && tplId === i.itemTemplateId) || e.name === tpl.name) {
          saldo.set(i.itemTemplateId, (saldo.get(i.itemTemplateId) ?? 0) + e.quantity);
        }
      }
    }
    for (const i of inputs) {
      if ((saldo.get(i.itemTemplateId) ?? 0) < i.qty) erroStatus("insumo_insuficiente", 422);
    }
    // débito: esgota entradas na ordem até cobrir cada input
    for (const i of inputs) {
      const tpl = tpls.get(i.itemTemplateId)!;
      let falta = i.qty;
      const alvo = entries
        .filter((e) => {
          const d = (e.data ?? {}) as Record<string, unknown>;
          return (typeof d.itemTemplateId === "string" && d.itemTemplateId === i.itemTemplateId) || e.name === tpl.name;
        })
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      for (const e of alvo) {
        if (falta <= 0) break;
        const tira = Math.min(e.quantity, falta);
        const rest = e.quantity - tira;
        if (rest <= 0) {
          tx.delete(inventoryEntries).where(eq(inventoryEntries.id, e.id)).run();
        } else {
          tx.update(inventoryEntries).set({ quantity: rest, updatedAt: new Date() })
            .where(eq(inventoryEntries.id, e.id)).run();
        }
        falta -= tira;
      }
      snapshot.push({ itemTemplateId: i.itemTemplateId, nome: tpl.name, qty: i.qty });
    }
    return snapshot;
  }

  if (executorType === "empresa") {
    const loja = vitrineDaEmpresaNaTx(tx, campaignId, executorId);
    if (!loja) erroStatus("empresa_sem_vitrine", 400);
    const offers = tx.select().from(shopOffers)
      .where(and(eq(shopOffers.shopId, loja.id), eq(shopOffers.campaignId, campaignId),
        eq(shopOffers.isActive, true))).all();
    for (const i of inputs) {
      // estoque finito somado das ofertas do template; NULL = ilimitado
      let disponivel = 0;
      let ilimitado = false;
      for (const o of offers) {
        if (o.itemTemplateId !== i.itemTemplateId) continue;
        if (o.stockQty == null) { ilimitado = true; break; }
        disponivel += o.stockQty;
      }
      if (!ilimitado && disponivel < i.qty) erroStatus("insumo_insuficiente", 422);
    }
    for (const i of inputs) {
      const tpl = tpls.get(i.itemTemplateId)!;
      let falta = i.qty;
      const alvo = offers
        .filter((o) => o.itemTemplateId === i.itemTemplateId && o.stockQty != null)
        .sort((a, b) => (a.stockQty ?? 0) - (b.stockQty ?? 0));
      // se todas ilimitadas, não há o que decrementar — snapshot basta
      const temFinito = alvo.length > 0;
      const temIlimitado = offers.some((o) => o.itemTemplateId === i.itemTemplateId && o.stockQty == null);
      if (temIlimitado && !temFinito) {
        snapshot.push({ itemTemplateId: i.itemTemplateId, nome: tpl.name, qty: i.qty });
        continue;
      }
      for (const o of alvo) {
        if (falta <= 0) break;
        const tira = Math.min(o.stockQty ?? 0, falta);
        if (tira <= 0) continue;
        tx.update(shopOffers).set({ stockQty: (o.stockQty ?? 0) - tira, updatedAt: new Date() })
          .where(eq(shopOffers.id, o.id)).run();
        falta -= tira;
      }
      // restante coberto por oferta ilimitada (não decrementa)
      snapshot.push({ itemTemplateId: i.itemTemplateId, nome: tpl.name, qty: i.qty });
    }
    return snapshot;
  }

  erroStatus("executor_invalido", 400);
}

/** Reembolsa inputs consumidos (cancel em fila). Simétrico ao
 *  consumo: personagem → inventory_entries (recria se necessário);
 *  empresa → incrementa stockQty da oferta do template na vitrine. */
export function reembolsarInputsNaTx(
  tx: Tx, campaignId: string,
  executorType: string, executorId: string,
  snapshot: { itemTemplateId: string; nome: string; qty: number }[],
) {
  if (!snapshot?.length) return;
  if (executorType === "personagem") {
    for (const s of snapshot) {
      const [existente] = tx.select().from(inventoryEntries)
        .where(and(eq(inventoryEntries.characterId, executorId),
          eq(inventoryEntries.name, s.nome))).limit(1).all();
      if (existente) {
        const d = (existente.data ?? {}) as Record<string, unknown>;
        const tplId = typeof d.itemTemplateId === "string" ? d.itemTemplateId : s.itemTemplateId;
        tx.update(inventoryEntries).set({
          quantity: existente.quantity + s.qty,
          data: { ...d, itemTemplateId: tplId },
          updatedAt: new Date(),
        }).where(eq(inventoryEntries.id, existente.id)).run();
      } else {
        tx.insert(inventoryEntries).values({
          id: crypto.randomUUID(), characterId: executorId, name: s.nome,
          quantity: s.qty, data: { itemTemplateId: s.itemTemplateId },
          createdAt: new Date(), updatedAt: new Date(),
        }).run();
      }
    }
    return;
  }
  if (executorType === "empresa") {
    const loja = vitrineDaEmpresaNaTx(tx, campaignId, executorId);
    if (!loja) return; // sem vitrine não há onde devolver — perda auditada
    for (const s of snapshot) {
      const [oferta] = tx.select().from(shopOffers)
        .where(and(eq(shopOffers.shopId, loja.id), eq(shopOffers.campaignId, campaignId),
          eq(shopOffers.itemTemplateId, s.itemTemplateId), eq(shopOffers.isActive, true)))
        .orderBy(shopOffers.createdAt).limit(1).all();
      if (oferta) {
        // stockQty NULL = ilimitado — reembolso não altera
        if (oferta.stockQty != null) {
          tx.update(shopOffers).set({ stockQty: oferta.stockQty + s.qty, updatedAt: new Date() })
            .where(eq(shopOffers.id, oferta.id)).run();
        }
      } else {
        // Oferta criada pelo SISTEMA (reembolso de insumo): nasce
        // INATIVA — nunca priceCents:0 exposta na vitrine pública
        // (INTER P1 #476). O gestor precifica/ativa depois.
        tx.insert(shopOffers).values({
          id: crypto.randomUUID(), shopId: loja.id, campaignId,
          itemTemplateId: s.itemTemplateId, name: s.nome, priceCents: 0,
          stockQty: s.qty, isActive: false,
          data: { origem: "producao_reembolso" },
          createdAt: new Date(), updatedAt: new Date(),
        }).run();
      }
    }
  }
}

/** Entrega outputs no destino congelado do job. quantidade pode ser
 *  reduzida pelo skill check (rendimento_faixa.min) — skill_result já
 *  resolvido na criação; aqui aplicamos o multiplicador gravado. */
export function entregarOutputsNaTx(
  tx: Tx, campaignId: string,
  job: JobRow, outputs: ItemRef[], multiplicador: number,
) {
  if (multiplicador <= 0) return;
  const entrega = outputs.map((o) => ({
    ...o, qty: Math.max(1, Math.round(o.qty * multiplicador)),
  }));
  const tplIds = [...new Set(entrega.map((o) => o.itemTemplateId))];
  const tpls = templatesNaTx(tx, campaignId, tplIds);

  if (job.executorType === "personagem") {
    for (const o of entrega) {
      const tpl = tpls.get(o.itemTemplateId);
      const nome = tpl?.name ?? o.itemTemplateId;
      const [existente] = tx.select().from(inventoryEntries)
        .where(and(eq(inventoryEntries.characterId, job.executorId), eq(inventoryEntries.name, nome)))
        .limit(1).all();
      if (existente) {
        const d = (existente.data ?? {}) as Record<string, unknown>;
        tx.update(inventoryEntries).set({
          quantity: existente.quantity + o.qty,
          data: { ...d, itemTemplateId: o.itemTemplateId },
          updatedAt: new Date(),
        }).where(eq(inventoryEntries.id, existente.id)).run();
      } else {
        tx.insert(inventoryEntries).values({
          id: crypto.randomUUID(), characterId: job.executorId, name: nome,
          quantity: o.qty, data: { itemTemplateId: o.itemTemplateId },
          createdAt: new Date(), updatedAt: new Date(),
        }).run();
      }
    }
    return;
  }
  if (job.executorType === "empresa") {
    const loja = vitrineDaEmpresaNaTx(tx, campaignId, job.executorId);
    if (!loja) return; // destino congelado era a vitrine — se sumiu, perda auditada
    for (const o of entrega) {
      const tpl = tpls.get(o.itemTemplateId);
      const [oferta] = tx.select().from(shopOffers)
        .where(and(eq(shopOffers.shopId, loja.id), eq(shopOffers.campaignId, campaignId),
          eq(shopOffers.itemTemplateId, o.itemTemplateId), eq(shopOffers.isActive, true)))
        .orderBy(shopOffers.createdAt).limit(1).all();
      if (oferta) {
        // NULL = ilimitado: entrega não altera estoque (já cobre)
        if (oferta.stockQty != null) {
          tx.update(shopOffers).set({ stockQty: oferta.stockQty + o.qty, updatedAt: new Date() })
            .where(eq(shopOffers.id, oferta.id)).run();
        }
      } else {
        // Oferta criada pelo SISTEMA (output de produção): nasce
        // INATIVA — nunca priceCents:0 exposta na vitrine pública
        // (INTER P1 #476). O gestor precifica/ativa depois.
        tx.insert(shopOffers).values({
          id: crypto.randomUUID(), shopId: loja.id, campaignId,
          itemTemplateId: o.itemTemplateId, name: tpl?.name ?? o.itemTemplateId,
          priceCents: 0, stockQty: o.qty, isActive: false,
          data: { origem: "producao_output" },
          createdAt: new Date(), updatedAt: new Date(),
        }).run();
      }
    }
  }
}

/** Hook do relógio (mesma tx do avanço — padrão folha/bookings):
 *  fila→producao quando iniciado_mundo_ms atinge; producao→concluido
 *  quando concluido_mundo_ms passa → entrega outputs + evento civil
 *  producao.concluida. Idempotente por construção (transição única). */
export function materializarProductionNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  registrarEvento: (e: {
    campaignId: string; atorId?: string | null; acao: "producao.concluida";
    entidade: "production_job"; entidadeId: string; depois?: unknown;
  }) => void,
) {
  // fila → producao quando a janela de produção inicia
  tx.update(productionJobs).set({ status: "producao", updatedAt: new Date() })
    .where(and(eq(productionJobs.campaignId, campaignId),
      eq(productionJobs.status, "fila"),
      lte(productionJobs.iniciadoMundoMs, mundoMs))).run();
  // producao → concluido quando o prazo vence; entrega outputs na
  // mesma tx. job.concluido nunca reprocessa (predicado de status).
  const prontos = tx.select().from(productionJobs)
    .where(and(eq(productionJobs.campaignId, campaignId),
      eq(productionJobs.status, "producao"),
      lt(productionJobs.concluidoMundoMs, mundoMs))).all();
  for (const job of prontos) {
    const rec = tx.select().from(recipes).where(eq(recipes.id, job.recipeId)).get();
    if (!rec) continue; // receita sumiu — integridade garante, fail-safe
    const outputs = (rec.outputs ?? []) as ItemRef[];
    const mult = multiplicadorResolvidoNaTx(tx, job);
    entregarOutputsNaTx(tx, campaignId, job, outputs, mult);
    tx.update(productionJobs).set({ status: "concluido", updatedAt: new Date() })
      .where(eq(productionJobs.id, job.id)).run();
    registrarEvento({
      campaignId, acao: "producao.concluida",
      entidade: "production_job", entidadeId: job.id,
      depois: { recipeId: job.recipeId, executorType: job.executorType,
        executorId: job.executorId, multiplicador: mult },
    });
  }
}

/** Multiplicador de output congelado na criação: rendimento_faixa
 *  {min,max} (fração 0..1, default 1..1) rolado no início; falha de
 *  skill → min (contrato: default conservador = output mínimo).
 *  Gravado em skillResult.multiplicador — conclusão só lê. */
export function multiplicadorResolvidoNaTx(_tx: Tx, job: JobRow): number {
  const sr = job.skillResult as Record<string, unknown> | null;
  if (sr && typeof sr.multiplicador === "number") return sr.multiplicador;
  return 1;
}

