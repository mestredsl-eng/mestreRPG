// Comércio 1.1.0 (Issue #286): lojas, ofertas, checkout LOJA-A/LOJA-B.
// Titularidade real: caixa da loja vive em financial_accounts/money_transactions
// com shop_id (character_id NULL) — nunca NPC/personagem fictício.
// Tudo atômico em db.transaction + idempotente por requestId/fingerprint.
import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, type Db } from "../db/index.js";
import {
  campaigns, characters, companies, companyManagers, financialAccounts, moneyTransactions, placeTypes,
  shopManagers, shopOffers, shopOrders, shops, memberships, inventoryEntries, equipmentEntries, itemTemplates, employments,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, getMembership } from "../lib/permissoes.js";
import { carregarRegras } from "../lib/regras.js";
import { gateInternetDoPersonagem } from "../lib/gate-internet.js";
import { emitirCampanha, emitirComercioInternet } from "../lib/io.js";
import { audit } from "../lib/audit.js";
import { lojaAbertaEmMundo, mundoAgoraCampanha, ofertaVencidaEmMundo } from "../lib/estoque-lojas.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";

const db = getDb();
// Dois mounts: gestão de lojas sob /api/campaigns/:campaignId/comercio e
// checkout/histórico sob /api/characters/:characterId/comercio.
export const comercioLojasRouter = Router({ mergeParams: true });
export const comercioPersonagemRouter = Router({ mergeParams: true });
comercioLojasRouter.use(requireAuth);
comercioPersonagemRouter.use(requireAuth);

// ---------- helpers ----------

async function gateInternet(p: typeof characters.$inferSelect) {
  return gateInternetDoPersonagem(p);
}

/** Acesso de personagem para rotas /characters/:characterId (mesma regra do patrimônio).
 *  Hotfix #356: papel espectador é negado por padrão — só a vitrine pública
 *  (/lojas GET) opta por manter a leitura via `permitirEspectador`. */
async function acessoPersonagem(req: Request, opcoes?: { permitirEspectador?: boolean }) {
  const [p] = await db.select().from(characters).where(eq(characters.id, req.params.characterId)).limit(1);
  if (!p) return { erro: 404 as const };
  const membership = await getMembership(p.campaignId, req.usuario!.id);
  const ehMestre = membership?.role === "mestre";
  const [membroDono] = await db.select().from(memberships).where(eq(memberships.id, p.membershipId)).limit(1);
  const ehDono = membroDono?.userId === req.usuario!.id;
  if (!membership || membership.status !== "ativo" || (!ehMestre && !ehDono)) return { erro: 403 as const };
  if (membership.role === "espectador" && !opcoes?.permitirEspectador) return { erro: 403 as const };
  if (p.status === "arquivado") return { erro: 409 as const, detalhe: "personagem_arquivado" };
  return { personagem: p, membership, ehMestre, ehDono };
}

/** Variante de acessoPersonagem para rotas sem :characterId nos params
 *  (vitrine da campanha recebe o personagem por ?personagem=). Garante
 *  também que o personagem pertence à campanha da rota. */
async function acessoPersonagemId(req: Request, campaignId: string, characterId: string, opcoes?: { permitirEspectador?: boolean }) {
  const [p] = await db.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).limit(1);
  if (!p) return { erro: 404 as const };
  const membership = await getMembership(campaignId, req.usuario!.id);
  const ehMestre = membership?.role === "mestre";
  const [membroDono] = await db.select().from(memberships).where(eq(memberships.id, p.membershipId)).limit(1);
  const ehDono = membroDono?.userId === req.usuario!.id;
  if (!membership || membership.status !== "ativo" || (!ehMestre && !ehDono)) return { erro: 403 as const };
  if (membership.role === "espectador" && !opcoes?.permitirEspectador) return { erro: 403 as const };
  if (p.status === "arquivado") return { erro: 409 as const, detalhe: "personagem_arquivado" };
  return { personagem: p, membership, ehMestre, ehDono };
}

/** Responde erro de acesso padronizado (compartilhado pelas leituras gated). */
function responderAcesso(res: Response, acesso: { erro?: number }) {
  const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
  res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
}

/** Loja pertence à campanha e o usuário é mestre da campanha ou gestor da loja.
 *  Semântica de papel (revisão #329 item 6): `shop_managers.role` aceita
 *  gestor|proprietario, mas NESTA fatia ambos têm permissões IDÊNTICAS de
 *  gestão — o campo existe para evolução futura (ex.: proprietações
 *  futuras), não para diferenciação de acesso atual. */
async function acessoLoja(req: Request, shopId: string) {
  const campaignId = req.params.campaignId as string;
  const [loja] = await db.select().from(shops).where(and(eq(shops.id, shopId), eq(shops.campaignId, campaignId))).limit(1);
  if (!loja) return { erro: 404 as const };
  const membership = await getMembership(campaignId, req.usuario!.id);
  if (!membership || membership.status !== "ativo") return { erro: 403 as const };
  if (membership.role === "mestre") return { loja, membership, gestor: true };
  const [gm] = await db.select().from(shopManagers).where(and(eq(shopManagers.shopId, shopId), eq(shopManagers.membershipId, membership.id))).limit(1);
  if (!gm) return { erro: 403 as const };
  return { loja, membership, gestor: true, papel: gm.role };
}

/** Conta de caixa da loja: marcada data.papel==="caixa" ou única conta
 *  SEM papel explícito (legado). papel:"reserva" nunca vira caixa —
 *  correção 7148991534: ausência de papel ≠ "reserva". */
function contaCaixaDaLoja(contas: (typeof financialAccounts.$inferSelect)[]) {
  const papel = (c: typeof financialAccounts.$inferSelect) =>
    (c.data as Record<string, unknown> | null)?.papel;
  const caixa = contas.find((c) => papel(c) === "caixa");
  if (caixa) return caixa;
  return contas.length === 1 && papel(contas[0]) !== "reserva" ? contas[0] : null;
}

const fingerprint = (payload: unknown) =>
  createHash("sha256").update(JSON.stringify(payload)).digest("hex");

class ErroComercio extends Error {
  constructor(public status: number, public codigo: string, public detalhes?: unknown) { super(codigo); }
}

/** Colisão UNIQUE em shop_orders(campaign_id,created_by,direction,request_id): duas requisições
 *  simultâneas com o mesmo requestId passam juntas pelo pré-check e uma
 *  perde na inserção dentro da transação. O rollback já aconteceu — relê
 *  o vencedor: fingerprint igual → replay; divergente → 409. Nunca 500. */
function ehColisaoPedido(e: unknown): boolean {
  const err = e as { message?: string } | null;
  // Não basta SQLITE_CONSTRAINT_UNIQUE: outras tabelas também podem
  // violar UNIQUE durante a transação. Só a chave idempotente de pedido
  // (campaign_id, created_by, direction, request_id) pode ser tratada como replay.
  return /UNIQUE constraint failed: shop_orders\.campaign_id,\s*shop_orders\.created_by,\s*shop_orders\.direction,\s*shop_orders\.request_id/.test(err?.message ?? "");
}

/** Resolve a colisão relendo o pedido vencedor NO MESMO ESCOPO
 *  (campanha+ator+direção+requestId — matriz #289). Retorna true se respondeu. */
async function resolverColisaoPedido(
  res: Response, campaignId: string, userId: string, direction: string, requestId: string, fp: string,
): Promise<boolean> {
  const [vencedor] = await db.select().from(shopOrders)
    .where(and(
      eq(shopOrders.campaignId, campaignId),
      eq(shopOrders.createdBy, userId),
      eq(shopOrders.direction, direction),
      eq(shopOrders.requestId, requestId),
    )).limit(1);
  const fpVencedor = (vencedor?.data as Record<string, unknown> | undefined)?.fingerprint;
  if (vencedor && fpVencedor === fp) {
    res.json({ id: vencedor.id, replay: true });
    return true;
  }
  res.status(409).json({ erro: "request_id_divergente" });
  return true;
}

function emitirPatrimonio(campaignId: string, characterId: string) {
  emitirCampanha(campaignId, "patrimonio:atualizado", { characterId });
}

// ---------- gestão de lojas (mestre ou gestor da loja) ----------

const lojaSchema = z.object({
  name: z.string().min(1).max(120),
  category: z.string().max(60).optional(),
  location: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
  // A1 (#286): tipo canônico do catálogo global place_types; category
  // texto permanece intocado (zero migração legada).
  placeTypeId: z.number().int().positive().nullish(),
  // E1 (#286): horário comercial em tempo de mundo — persistido em
  // shops.data.horario; formato canônico {dias_semana?: number[],
  // janelas?: [[inicioMin,fimMin]]} (minutos do dia-mundo, janela
  // pode cruzar meia-noite). Shape validado pelo parser na leitura.
  horario: z.record(z.string(), z.unknown()).nullable().optional(),
  // J1 (#286): modo de atendimento por NPC — persistido em
  // shops.data.atendimento_npc; default 'desabilitado' (opt-in).
  atendimentoNpc: z.enum(["habilitado", "somente_sem_jogador", "desabilitado"]).nullable().optional(),
});

/** place_type_id existe no catálogo global (ativo ou inativo — A1 §3). */
async function validarPlaceTypeLoja(placeTypeId: number | null | undefined): Promise<boolean> {
  if (placeTypeId == null) return true;
  const row = await db.select({ id: placeTypes.id }).from(placeTypes).where(eq(placeTypes.id, placeTypeId)).get();
  return !!row;
}

/** GET /api/campaigns/:campaignId/comercio/lojas?personagem=<id> — vitrine.
 *  Leitura da Internet do PERSONAGEM (bloqueio de aceite 7147784264): exige
 *  personagem autorizado da campanha + gate Internet revalidado a cada
 *  chamada. Somente /elegibilidade permanece aberto (informa o motivo). */
function inteiroQuery(raw: unknown, padrao: number, maximo: number): number | null {
  if (raw === undefined) return padrao;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 && n <= maximo ? n : null;
}

/** Lista lojas sem transferir a coleção inteira de ofertas. */
comercioLojasRouter.get("/lojas", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const campaignId = req.params.campaignId as string;
  const personagemId = typeof req.query.personagem === "string" ? req.query.personagem : null;
  if (!personagemId) { res.status(400).json({ erro: "personagem_obrigatorio" }); return; }
  const acesso = await acessoPersonagemId(req, campaignId, personagemId, { permitirEspectador: true });
  if ("erro" in acesso) { responderAcesso(res, acesso); return; }
  const gate = await gateInternet(acesso.personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  // A entrada na Internet consulta somente lojas e permissões. Nenhuma
  // leitura/agregação de shop_offers ocorre até a vitrine ser aberta.
  const limite = inteiroQuery(req.query.limite, 20, 50);
  const offset = inteiroQuery(req.query.offset, 0, 100000);
  if (limite === null || limite < 1 || offset === null) {
    res.status(400).json({ erro: "paginacao_invalida", limiteMaximo: 50 });
    return;
  }

  // A entrada na Internet consulta somente lojas e permissões. Nenhuma
  // leitura/agregação de shop_offers ocorre até a vitrine ser aberta.
  const ehMestre = acesso.membership.role === "mestre";
  const [lista, contagem] = await Promise.all([
    db.select().from(shops).where(eq(shops.campaignId, campaignId))
      .orderBy(asc(shops.name), asc(shops.id)).limit(limite).offset(offset),
    db.select({ total: sql<number>`count(*)` }).from(shops).where(eq(shops.campaignId, campaignId)),
  ]);
  // A consulta de gestores fica restrita à página atual. Jogadores consultam
  // somente seus próprios vínculos; apenas o mestre recebe os gestores da página.
  const gestores = lista.length === 0 ? [] : await db.select().from(shopManagers)
    .where(ehMestre
      ? and(
        eq(shopManagers.campaignId, campaignId),
        inArray(shopManagers.shopId, lista.map((loja) => loja.id)),
      )
      : and(
        eq(shopManagers.campaignId, campaignId),
        inArray(shopManagers.shopId, lista.map((loja) => loja.id)),
        eq(shopManagers.membershipId, acesso.membership.id),
      )).all();
  const total = contagem?.[0]?.total ?? 0;
  res.json({
    lojas: lista.map((l) => {
      const gestoresLoja = gestores.filter((g) => g.shopId === l.id);
      const podeGerenciar = ehMestre || gestoresLoja.some((g) => g.membershipId === acesso.membership.id);
      return {
        ...l,
        podeGerenciar,
        ...(ehMestre ? { gestores: gestoresLoja.map((g) => ({ id: g.id, membershipId: g.membershipId, role: g.role })) } : {}),
        ofertas: [],
      };
    }),
    paginacao: {
      total,
      limite,
      offset,
      temMais: offset + lista.length < total,
    },
  });
});

/** Consulta uma loja específica sem varrer novamente a lista paginada. */
comercioLojasRouter.get("/lojas/:shopId", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const campaignId = req.params.campaignId as string;
  const shopId = req.params.shopId as string;
  const personagemId = typeof req.query.personagem === "string" ? req.query.personagem : null;
  if (!personagemId) { res.status(400).json({ erro: "personagem_obrigatorio" }); return; }
  const acesso = await acessoPersonagemId(req, campaignId, personagemId, { permitirEspectador: true });
  if ("erro" in acesso) { responderAcesso(res, acesso); return; }
  const gate = await gateInternet(acesso.personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  const [loja] = await db.select().from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.campaignId, campaignId))).limit(1);
  if (!loja) { res.status(404).json({ erro: "Loja não encontrada" }); return; }

  const ehMestre = acesso.membership.role === "mestre";
  const gestores = ehMestre
    ? await db.select().from(shopManagers)
      .where(and(eq(shopManagers.campaignId, campaignId), eq(shopManagers.shopId, shopId))).all()
    : [];
  const vinculo = ehMestre ? null : (await db.select({ id: shopManagers.id }).from(shopManagers)
    .where(and(
      eq(shopManagers.campaignId, campaignId),
      eq(shopManagers.shopId, shopId),
      eq(shopManagers.membershipId, acesso.membership.id),
    )).limit(1))[0];
  const podeGerenciar = ehMestre || !!vinculo;
  res.json({
    loja: {
      ...loja,
      podeGerenciar,
      ...(ehMestre ? { gestores: gestores.map((g) => ({ id: g.id, membershipId: g.membershipId, role: g.role })) } : {}),
      ofertas: [],
    },
  });
});

/** Vitrine/gestão sob demanda: filtra e pagina no SQLite antes de transferir. */
comercioLojasRouter.get("/lojas/:shopId/ofertas", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const campaignId = req.params.campaignId as string;
  const shopId = req.params.shopId as string;
  const personagemId = typeof req.query.personagem === "string" ? req.query.personagem : null;
  if (!personagemId) { res.status(400).json({ erro: "personagem_obrigatorio" }); return; }
  const acesso = await acessoPersonagemId(req, campaignId, personagemId, { permitirEspectador: true });
  if ("erro" in acesso) { responderAcesso(res, acesso); return; }
  const gate = await gateInternet(acesso.personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  const [loja] = await db.select({ id: shops.id }).from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.campaignId, campaignId))).limit(1);
  if (!loja) { res.status(404).json({ erro: "Loja não encontrada" }); return; }

  const [vinculo] = await db.select({ id: shopManagers.id }).from(shopManagers)
    .where(and(
      eq(shopManagers.shopId, shopId),
      eq(shopManagers.campaignId, campaignId),
      eq(shopManagers.membershipId, acesso.membership.id),
    )).limit(1);
  const podeGerenciar = acesso.membership.role === "mestre" || !!vinculo;
  const incluirInativas = req.query.incluirInativas === "1" && podeGerenciar;
  const limite = inteiroQuery(req.query.limite, 20, 50);
  const offset = inteiroQuery(req.query.offset, 0, 100000);
  if (limite === null || limite < 1 || offset === null) {
    res.status(400).json({ erro: "paginacao_invalida", limiteMaximo: 50 });
    return;
  }

  const mundo = mundoAgoraCampanha(campaignId);
  // Deve reproduzir ofertaVencidaEmMundo: só um valor JSON numérico é
  // uma validade. Strings, booleanos, null e chaves ausentes são legado
  // não tipado e não podem ser convertidos implicitamente pelo SQLite.
  const ofertaAindaVigente = sql`CASE
    WHEN json_type(${shopOffers.data}, '$.validade_mundo_ms') IN ('integer', 'real')
      THEN CAST(json_extract(${shopOffers.data}, '$.validade_mundo_ms') AS REAL) > ${mundo}
    ELSE 1
  END`;
  const filtros = [
    eq(shopOffers.campaignId, campaignId),
    eq(shopOffers.shopId, shopId),
    ...(!incluirInativas ? [eq(shopOffers.isActive, true)] : []),
    ...(!podeGerenciar ? [ofertaAindaVigente] : []),
  ];
  const categoria = typeof req.query.categoria === "string" ? req.query.categoria.trim() : "";
  if (categoria === "__sem_categoria__") {
    filtros.push(sql`trim(coalesce(${shopOffers.category}, '')) = ''`);
  } else if (categoria) {
    filtros.push(sql`trim(coalesce(${shopOffers.category}, '')) = ${categoria}`);
  }
  const where = and(...filtros);
  const [contagem] = await db.select({ total: sql<number>`count(*)` })
    .from(shopOffers).where(where).all();
  const ofertas = await db.select().from(shopOffers).where(where)
    .orderBy(desc(shopOffers.createdAt), desc(shopOffers.id))
    .limit(limite).offset(offset).all();

  const filtrosCategorias = [
    eq(shopOffers.campaignId, campaignId),
    eq(shopOffers.shopId, shopId),
    ...(!incluirInativas ? [eq(shopOffers.isActive, true)] : []),
    ...(!podeGerenciar ? [ofertaAindaVigente] : []),
  ];
  const categorias = await db.select({ categoria: shopOffers.category }).from(shopOffers)
    .where(and(...filtrosCategorias)).groupBy(shopOffers.category).all();

  res.json({
    ofertas: ofertas.map((o) => ({
      ...o,
      emEstoque: o.stockQty === null || o.stockQty > 0,
      expirada: ofertaVencidaEmMundo(o.data, mundo),
    })),
    categorias: [...new Set(categorias.map((c) => c.categoria?.trim()).filter((c): c is string => !!c))],
    paginacao: {
      total: contagem?.total ?? 0,
      limite,
      offset,
      temMais: offset + ofertas.length < (contagem?.total ?? 0),
    },
  });
});

comercioLojasRouter.post("/lojas", requirePapel("mestre"), async (req, res) => {
  const b = lojaSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const { horario, atendimentoNpc, ...campos } = b.data;
  if (!(await validarPlaceTypeLoja(campos.placeTypeId))) { res.status(400).json({ erro: "placeTypeId_invalido" }); return; }
  const id = crypto.randomUUID();
  const agora = new Date();
  const dataLoja: Record<string, unknown> = {};
  if (horario) dataLoja.horario = horario;
  if (atendimentoNpc) dataLoja.atendimento_npc = atendimentoNpc;
  await db.insert(shops).values({
    id, campaignId: req.params.campaignId, ...campos, createdAt: agora, updatedAt: agora,
    data: dataLoja,
  });
  await audit(req, "comercio.loja.criada", { shopId: id, name: b.data.name });
  emitirComercioInternet(req.params.campaignId as string, { shopId: id });
  res.status(201).json({ id });
});

comercioLojasRouter.patch("/lojas/:shopId", requirePapel("mestre", "jogador"), async (req, res) => {
  const acesso = await acessoLoja(req, req.params.shopId);
  if ("erro" in acesso) { res.status(acesso.erro ?? 403).json({ erro: "Loja não encontrada ou sem permissão" }); return; }
  const b = lojaSchema.partial().extend({ isOpen: z.boolean().optional() }).safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  if (b.data.placeTypeId !== undefined && !(await validarPlaceTypeLoja(b.data.placeTypeId))) {
    res.status(400).json({ erro: "placeTypeId_invalido" }); return;
  }
  const { horario, atendimentoNpc, ...campos } = b.data;
  const set: Record<string, unknown> = { ...campos, updatedAt: new Date() };
  if (horario !== undefined || atendimentoNpc !== undefined) {
    // E1/J1: merge raso em data.* — null remove a chave (volta ao
    // default); objeto/valor substitui a configuração inteira.
    const [atual] = await db.select({ data: shops.data }).from(shops).where(eq(shops.id, req.params.shopId)).limit(1);
    const dataAtual = { ...((atual?.data ?? {}) as Record<string, unknown>) };
    if (horario === null) delete dataAtual.horario; else if (horario !== undefined) dataAtual.horario = horario;
    if (atendimentoNpc === null) delete dataAtual.atendimento_npc; else if (atendimentoNpc !== undefined) dataAtual.atendimento_npc = atendimentoNpc;
    set.data = dataAtual;
  }
  await db.update(shops).set(set).where(eq(shops.id, req.params.shopId));
  await audit(req, "comercio.loja.atualizada", { shopId: req.params.shopId });
  emitirComercioInternet(req.params.campaignId as string, { shopId: req.params.shopId });
  res.json({ ok: true });
});

/** POST /lojas/:shopId/gestores — mestre vincula membership como gestor. */
comercioLojasRouter.post("/lojas/:shopId/gestores", requirePapel("mestre"), async (req, res) => {
  const [loja] = await db.select().from(shops).where(and(eq(shops.id, req.params.shopId), eq(shops.campaignId, req.params.campaignId as string))).limit(1);
  if (!loja) { res.status(404).json({ erro: "Loja não encontrada" }); return; }
  const b = z.object({ membershipId: z.string().min(1), role: z.enum(["gestor", "proprietario"]).default("gestor") }).safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const [m] = await db.select().from(memberships).where(and(eq(memberships.id, b.data.membershipId), eq(memberships.campaignId, loja.campaignId))).limit(1);
  if (!m || m.status !== "ativo") { res.status(404).json({ erro: "Membership não encontrada" }); return; }
  const id = crypto.randomUUID();
  try {
    await db.insert(shopManagers).values({ id, shopId: loja.id, campaignId: loja.campaignId, membershipId: m.id, role: b.data.role, createdAt: new Date() }).run();
  } catch {
    res.status(409).json({ erro: "Gestor já vinculado" }); return;
  }
  await audit(req, "comercio.gestor.vinculado", { shopId: loja.id, membershipId: m.id, role: b.data.role });
  res.status(201).json({ id });
});

comercioLojasRouter.delete("/lojas/:shopId/gestores/:managerId", requirePapel("mestre"), async (req, res) => {
  const [loja] = await db.select().from(shops).where(and(eq(shops.id, req.params.shopId), eq(shops.campaignId, req.params.campaignId as string))).limit(1);
  if (!loja) { res.status(404).json({ erro: "Loja não encontrada" }); return; }
  const r = await db.delete(shopManagers).where(and(eq(shopManagers.id, req.params.managerId), eq(shopManagers.shopId, loja.id))).run();
  if (!r.changes) { res.status(404).json({ erro: "Gestor não encontrado" }); return; }
  await audit(req, "comercio.gestor.removido", { shopId: loja.id, managerId: req.params.managerId });
  res.json({ ok: true });
});

const contaLojaSchema = z.object({
  type: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  balanceReais: z.number().finite().optional(),
  currency: z.string().max(10).optional(),
  papel: z.enum(["caixa", "reserva"]).default("caixa"),
});

/** POST /lojas/:shopId/contas — cria conta financeira DO ESTABELECIMENTO
 *  (character_id NULL, shop_id preenchido). Caixa privado: só gestores. */
comercioLojasRouter.post("/lojas/:shopId/contas", requirePapel("mestre", "jogador"), async (req, res) => {
  const acesso = await acessoLoja(req, req.params.shopId);
  if ("erro" in acesso) { res.status(acesso.erro ?? 403).json({ erro: "Loja não encontrada ou sem permissão" }); return; }
  const b = contaLojaSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  if (b.data.papel === "caixa") {
    const existentes = await db.select({ id: financialAccounts.id, data: financialAccounts.data })
      .from(financialAccounts).where(eq(financialAccounts.shopId, acesso.loja.id));
    if (existentes.some((c) => (c.data as Record<string, unknown>)?.papel === "caixa")) {
      res.status(409).json({ erro: "caixa_ja_existe" }); return;
    }
  }
  const regras = await carregarRegras(req.params.campaignId as string);
  const cfg = regras.config.financeiro;
  const casas = cfg.casasDecimais;
  const saldoInicial = Math.round((b.data.balanceReais ?? 0) * 10 ** casas);
  const moeda = b.data.currency ?? cfg.moedaPrincipal;
  if (!cfg.moedas.some((m) => m.codigo === moeda) && moeda !== cfg.moedaPrincipal) {
    res.status(400).json({ erro: `Moeda "${moeda}" não configurada na campanha` }); return;
  }
  // Paridade com patrimonium.ts: conta com saldo positivo exige
  // jogadorCompraVenda para não-mestre; mestre é isento (bloqueio
  // 7148991024 — gestor-jogador não pode contornar a política).
  const ehMestre = acesso.membership?.role === "mestre";
  if (!ehMestre && saldoInicial > 0 && !cfg.jogadorCompraVenda) {
    res.status(403).json({ erro: "Criar conta com saldo positivo exige permissão de compra/venda nesta campanha" }); return;
  }
  // Piso de saldo inicial: mesma regra das contas de personagem.
  const pisoInicial = cfg.permitirSaldoNegativo ? -Infinity : 0;
  if (saldoInicial < pisoInicial) {
    res.status(400).json({ erro: "Saldo inicial negativo não permitido nesta campanha" }); return;
  }
  const id = crypto.randomUUID();
  const agora = new Date();
  // Conta + lançamento saldo_inicial na MESMA transação (titular =
  // estabelecimento: character_id NULL + shop_id). Saldo zero não gera
  // lançamento — mesmo contrato de patrimonium.ts.
  db.transaction((tx) => {
    tx.insert(financialAccounts).values({
      id, characterId: null, shopId: acesso.loja.id, campaignId: req.params.campaignId as string,
      type: b.data.type, name: b.data.name, currency: moeda,
      balanceCents: saldoInicial,
      data: { papel: b.data.papel }, createdAt: agora, updatedAt: agora,
    }).run();
    if (saldoInicial !== 0) {
      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), shopId: acesso.loja.id, campaignId: req.params.campaignId as string,
        kind: "saldo_inicial", amount: saldoInicial / 10 ** casas, currency: moeda,
        account: b.data.type, accountId: id, amountCents: saldoInicial,
        balanceBeforeCents: 0, balanceAfterCents: saldoInicial,
        description: "Saldo inicial", createdBy: req.usuario!.id, createdAt: agora,
      }).run();
    }
  });
  await audit(req, "comercio.conta.criada", { shopId: acesso.loja.id, accountId: id });
  res.status(201).json({ id });
});

/** GET /lojas/:shopId/contas — caixa privado: gestores da loja ou mestre. */
comercioLojasRouter.get("/lojas/:shopId/contas", requirePapel("mestre", "jogador"), async (req, res) => {
  const acesso = await acessoLoja(req, req.params.shopId);
  if ("erro" in acesso) { res.status(acesso.erro ?? 403).json({ erro: "Loja não encontrada ou sem permissão" }); return; }
  const lista = await db.select().from(financialAccounts).where(eq(financialAccounts.shopId, acesso.loja.id));
  res.json({ contas: lista });
});

const ofertaSchema = z.object({
  name: z.string().min(1).max(160),
  category: z.string().trim().max(60).nullable().optional(),
  description: z.string().max(2000).optional(),
  priceCents: z.number().int().positive(),
  currency: z.string().max(10).optional(),
  stockQty: z.number().int().nonnegative().nullable().optional(),
  itemTemplateId: z.string().min(1).optional(),
  // E1 (#286): metadados da oferta — validade_mundo_ms (ms de mundo),
  // perda_total (default true) e demais chaves livres do domínio.
  data: z.record(z.string(), z.unknown()).optional(),
});

comercioLojasRouter.post("/lojas/:shopId/ofertas", requirePapel("mestre", "jogador"), async (req, res) => {
  const acesso = await acessoLoja(req, req.params.shopId);
  if ("erro" in acesso) { res.status(acesso.erro ?? 403).json({ erro: "Loja não encontrada ou sem permissão" }); return; }
  const b = ofertaSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  let category = b.data.category ?? null;
  if (b.data.itemTemplateId) {
    const [tpl] = await db.select({
      id: itemTemplates.id, campaignId: itemTemplates.campaignId, category: itemTemplates.category,
    }).from(itemTemplates).where(eq(itemTemplates.id, b.data.itemTemplateId)).limit(1);
    if (!tpl || tpl.campaignId !== req.params.campaignId) { res.status(400).json({ erro: "Template inexistente nesta campanha" }); return; }
    if (category === null) category = tpl.category;
  }
  const id = crypto.randomUUID();
  const agora = new Date();
  await db.insert(shopOffers).values({
    id, shopId: req.params.shopId, campaignId: req.params.campaignId as string,
    ...b.data, category, createdAt: agora, updatedAt: agora,
  });
  await audit(req, "comercio.oferta.criada", { shopId: req.params.shopId, offerId: id });
  emitirComercioInternet(req.params.campaignId as string, { shopId: req.params.shopId });
  res.status(201).json({ id });
});

comercioLojasRouter.patch("/lojas/:shopId/ofertas/:offerId", requirePapel("mestre", "jogador"), async (req, res) => {
  const acesso = await acessoLoja(req, req.params.shopId);
  if ("erro" in acesso) { res.status(acesso.erro ?? 403).json({ erro: "Loja não encontrada ou sem permissão" }); return; }
  const b = ofertaSchema.partial().extend({ isActive: z.boolean().optional() }).safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const [of] = await db.select().from(shopOffers).where(and(
    eq(shopOffers.id, req.params.offerId),
    eq(shopOffers.shopId, req.params.shopId),
    eq(shopOffers.campaignId, req.params.campaignId as string),
  )).limit(1);
  if (!of) { res.status(404).json({ erro: "Oferta não encontrada" }); return; }
  // O vínculo do Acervo precisa pertencer à campanha da loja também no PATCH.
  // Sem esta validação um gestor poderia anexar template de outra campanha.
  let categoryPatch = b.data.category;
  if (b.data.itemTemplateId !== undefined) {
    const [tpl] = await db.select({
      id: itemTemplates.id, campaignId: itemTemplates.campaignId, category: itemTemplates.category,
    }).from(itemTemplates).where(eq(itemTemplates.id, b.data.itemTemplateId)).limit(1);
    if (!tpl || tpl.campaignId !== req.params.campaignId) {
      res.status(400).json({ erro: "Template inexistente nesta campanha" }); return;
    }
    if (categoryPatch === undefined) categoryPatch = tpl.category;
  }
  const { data: dataPatch, ...camposOferta } = b.data;
  const setOferta: Record<string, unknown> = {
    ...camposOferta,
    ...(categoryPatch !== undefined ? { category: categoryPatch } : {}),
    updatedAt: new Date(),
  };
  if (dataPatch !== undefined) {
    // E1: data do PATCH substitui o mapa, preservando a marca de
    // sistema gravada pela varredura (perdido_em_mundo_ms) —
    // validade_mundo_ms/perda_total são campos do domínio e o PATCH
    // pode sobrescrevê-los livremente.
    const sistema = (of.data as Record<string, unknown> ?? {});
    const preservado = sistema.perdido_em_mundo_ms !== undefined
      ? { perdido_em_mundo_ms: sistema.perdido_em_mundo_ms } : {};
    setOferta.data = { ...preservado, ...dataPatch };
  }
  await db.update(shopOffers).set(setOferta).where(eq(shopOffers.id, of.id));
  emitirComercioInternet(req.params.campaignId as string, { shopId: req.params.shopId });
  res.json({ ok: true });
});

// ---------- checkout do comprador (LOJA-A) e venda para a loja (LOJA-B) ----------

const itemCompraSchema = z.object({
  offerId: z.string().min(1),
  qty: z.number().int().positive().max(999),
  expectedUnitCents: z.number().int().nonnegative().optional(),
});

/** E1 (#286, contrato TG 7337524946): gate de horário comercial em
 *  tempo de mundo. `isOpen=false` é veto absoluto (checado antes);
 *  `shops.data.horario` só pode ser furado por membro mestre com
 *  forcarMestre+motivo — a exceção vira evento civil público
 *  (loja.horario_excecao) na mesma resposta do checkout. */
function gateHorarioComercial(
  res: Response, loja: typeof shops.$inferSelect, campaignId: string,
  ehMestre: boolean, userId: string, forcarMestre: boolean | undefined, motivo: string | undefined,
): boolean {
  if (lojaAbertaEmMundo(loja.data, mundoAgoraCampanha(campaignId))) return true;
  const justificativa = motivo?.trim();
  if (!ehMestre || forcarMestre !== true || !justificativa) {
    res.status(409).json({ erro: "loja_fora_horario" });
    return false;
  }
  const mundoMs = mundoAgoraCampanha(campaignId);
  db.transaction((tx) => registrarEventoCivil(tx, {
    campaignId, atorId: userId, acao: "comercio.horario_excecao",
    entidade: "shop", entidadeId: loja.id,
    depois: { motivo: justificativa, mundoMs },
  }));
  return true;
}

const comprarSchema = z.object({
  shopId: z.string().min(1),
  accountId: z.string().min(1), // conta do comprador que paga
  items: z.array(itemCompraSchema).min(1).max(50),
  requestId: z.string().min(8).max(120),
  // E1: exceção de horário — só mestre, motivo obrigatório.
  forcarMestre: z.boolean().optional(),
  motivo: z.string().max(500).optional(),
  // J1: escolha do comprador — 'npc' exige loja com atendimento_npc
  // habilitado; atendente resolvido deterministicamente NaTx.
  attendantKind: z.enum(["jogador", "npc"]).optional(),
});

/** POST /api/characters/:characterId/comercio/comprar — LOJA-A.
 *  Efeitos atômicos: débito comprador + crédito caixa loja + baixa estoque +
 *  entrega no inventário + recibo shop_orders + 2 money_transactions. */
comercioPersonagemRouter.post("/comprar", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) {
    const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
    res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
    return;
  }
  const { personagem, ehMestre } = acesso;
  const campaignId = personagem.campaignId;
  const b = comprarSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }

  // Replay idempotente é resolvido antes do gate mutável; acesso ao
  // personagem já foi validado acima e continua obrigatório.
  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

comercioPersonagemRouter.post("/comprar", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) {
    const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
    res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
    return;
  }
  const { personagem, ehMestre } = acesso;
  const campaignId = personagem.campaignId;
  const b = comprarSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }

  // Gate Internet — validado antes de qualquer efeito
  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

comercioPersonagemRouter.post("/comprar", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) {
    const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
    res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
    return;
  }
  const { personagem, ehMestre } = acesso;
  const campaignId = personagem.campaignId;
  const b = comprarSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }

  // Gate Internet — validado antes de qualquer efeito
  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  const fp = fingerprint({ op: "comprar", buyer: personagem.id, shopId: b.data.shopId, accountId: b.data.accountId, items: b.data.items, attendantKind: b.data.attendantKind ?? null });
  // Escopo idempotente aceito (#289): campanha + ator + direção + requestId.
  const userId = req.usuario!.id;
  const pedidoExistente = await db.select().from(shopOrders)
    .where(and(
      eq(shopOrders.campaignId, campaignId),
      eq(shopOrders.createdBy, userId),
      eq(shopOrders.direction, "compra"),
      eq(shopOrders.requestId, b.data.requestId),
    )).limit(1);
  if (pedidoExistente[0]) {
    const fpAnt = (pedidoExistente[0].data as Record<string, unknown>)?.fingerprint;
    if (fpAnt === fp) { res.json({ id: pedidoExistente[0].id, replay: true }); return; }
    res.status(409).json({ erro: "request_id_divergente" });
    return;
  }

  // Gate Internet — exigido apenas para operações novas.
  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  const [loja] = await db.select().from(shops).where(and(eq(shops.id, b.data.shopId), eq(shops.campaignId, campaignId))).limit(1);
  if (!loja) { res.status(404).json({ erro: "Loja não encontrada" }); return; }
  if (!loja.isOpen) { res.status(409).json({ erro: "loja_fechada" }); return; }
  if (!gateHorarioComercial(res, loja, campaignId, ehMestre, req.usuario!.id, b.data.forcarMestre, b.data.motivo)) return;

  const regras = await carregarRegras(campaignId);
  const agora = new Date();
  const orderId = crypto.randomUUID();
  const txIds: string[] = [];
  const itensEntregues: { offerId: string; name: string; qty: number; unitCents: number }[] = [];
  let totalCents = 0;

  try {
    db.transaction((tx) => {
      // conta do comprador (re-lê dentro da tx)
      const [contaComprador] = tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.id, b.data.accountId), eq(financialAccounts.characterId, personagem.id), eq(financialAccounts.campaignId, campaignId))).limit(1).all();
      if (!contaComprador) throw new ErroComercio(404, "conta_nao_encontrada");

      // caixa da loja
      const contasLoja = tx.select().from(financialAccounts).where(eq(financialAccounts.shopId, loja.id)).all();
      const caixa = contaCaixaDaLoja(contasLoja);
      if (!caixa) throw new ErroComercio(409, "loja_sem_caixa");

      // valida ofertas/estoque/preço e baixa estoque
      const linhas: { oferta: typeof shopOffers.$inferSelect; qty: number }[] = [];
      for (const item of b.data.items) {
        const [of] = tx.select().from(shopOffers)
          .where(and(
            eq(shopOffers.id, item.offerId),
            eq(shopOffers.shopId, loja.id),
            eq(shopOffers.campaignId, campaignId),
            eq(shopOffers.isActive, true),
          )).limit(1).all();
        if (!of) throw new ErroComercio(409, "oferta_indisponivel", { offerId: item.offerId });
        // E1-a TOCTOU: validade revalidada dentro da tx — oferta que
        // venceu entre a leitura da vitrine e o pedido não vende.
        if (ofertaVencidaEmMundo(of.data, mundoAgoraNaTx(tx, campaignId))) {
          throw new ErroComercio(409, "oferta_expirada", { offerId: of.id });
        }
        if (item.expectedUnitCents !== undefined && item.expectedUnitCents !== of.priceCents) {
          throw new ErroComercio(409, "preco_divergente", { offerId: of.id, precoAtualCents: of.priceCents });
        }
        if (of.stockQty !== null) {
          if (of.stockQty < item.qty) throw new ErroComercio(409, "estoque_insuficiente", { offerId: of.id });
          const upd = tx.update(shopOffers).set({ stockQty: of.stockQty - item.qty, updatedAt: agora })
            .where(and(eq(shopOffers.id, of.id), eq(shopOffers.stockQty, of.stockQty))).run();
          // changes===1 garantido pela leitura+escrita na mesma tx síncrona
          if ((upd as { changes?: number }).changes !== 1) throw new ErroComercio(409, "estoque_insuficiente", { offerId: of.id });
        }
        if (of.currency && of.currency !== contaComprador.currency) {
          throw new ErroComercio(409, "moeda_divergente", { offerId: of.id, oferta: of.currency, conta: contaComprador.currency });
        }
        linhas.push({ oferta: of, qty: item.qty });
        totalCents += of.priceCents * item.qty;
      }

      // J1-b: resolução do atendente NPC — DENTRO da tx (TOCTOU:
      // employment pode ser desligado entre a leitura e o commit).
      // loja.data.atendimento_npc: desabilitado (default) rejeita;
      // habilitado|somente_sem_jogador resolve o employment NPC ativo
      // mais antigo da empresa dona da loja (membershipId NULL).
      let attendantKind: string | null = b.data.attendantKind ?? null;
      let attendantEmploymentId: string | null = null;
      if (attendantKind === "npc") {
        const modo = ((loja.data ?? {}) as Record<string, unknown>).atendimento_npc;
        if (modo !== "habilitado" && modo !== "somente_sem_jogador") {
          throw new ErroComercio(400, "atendente_npc_desabilitado");
        }
        if (!loja.companyId) throw new ErroComercio(409, "sem_atendente_npc");
        const [npc] = tx.select().from(employments)
          .where(and(
            eq(employments.companyId, loja.companyId),
            eq(employments.campaignId, campaignId),
            eq(employments.status, "ativo"),
            isNull(employments.membershipId),
            isNull(employments.fim),
          )).orderBy(asc(employments.inicio)).limit(1).all();
        if (!npc) throw new ErroComercio(409, "sem_atendente_npc");
        attendantEmploymentId = npc.id;
      }

      // moeda: conta do comprador deve bater com a moeda da oferta/caixa
      const moedas = new Set([contaComprador.currency, caixa.currency]);
      if (moedas.size > 1) throw new ErroComercio(409, "moedas_divergentes");

      // saldo do comprador
      const novoComprador = contaComprador.balanceCents - totalCents;
      const piso = regras.config.financeiro.permitirSaldoNegativo ? -Infinity
        : -(contaComprador.type === "cartao_credito" ? (contaComprador.creditLimitCents ?? 0) : 0);
      if (novoComprador < piso) throw new ErroComercio(422, "saldo_insuficiente");
      const novoCaixa = caixa.balanceCents + totalCents;

      const casas = regras.config.financeiro.casasDecimais;
      const txOut = crypto.randomUUID(); const txIn = crypto.randomUUID();
      txIds.push(txOut, txIn);
      // pernas do ledger incluem o escopo (requestId+direção+ator) — o
      // UNIQUE de money_transactions é (campaign_id, request_id) e não
      // pode colidir entre atores/direções independentes (#289).
      const escopoTx = `${b.data.requestId}:compra:${userId}`;
      tx.insert(moneyTransactions).values({
        id: txOut, characterId: personagem.id, shopId: loja.id, campaignId,
        kind: "compra", amount: -(totalCents / 10 ** casas), currency: contaComprador.currency,
        account: contaComprador.type, accountId: contaComprador.id, amountCents: -totalCents,
        balanceBeforeCents: contaComprador.balanceCents, balanceAfterCents: novoComprador,
        counterparty: `Loja: ${loja.name}`, description: `Compra na loja ${loja.name}`,
        requestId: `${escopoTx}:out`, createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.insert(moneyTransactions).values({
        id: txIn, shopId: loja.id, campaignId, kind: "venda",
        amount: totalCents / 10 ** casas, currency: caixa.currency,
        account: caixa.type, accountId: caixa.id, amountCents: totalCents,
        balanceBeforeCents: caixa.balanceCents, balanceAfterCents: novoCaixa,
        counterparty: `Personagem: ${personagem.name}`, description: `Venda na loja ${loja.name}`,
        requestId: `${escopoTx}:in`, createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: novoComprador, updatedAt: agora }).where(eq(financialAccounts.id, contaComprador.id)).run();
      tx.update(financialAccounts).set({ balanceCents: novoCaixa, updatedAt: agora }).where(eq(financialAccounts.id, caixa.id)).run();

      // entrega: uma inventory_entry por linha
      for (const { oferta, qty } of linhas) {
        let dataItem: Record<string, unknown> = {};
        if (oferta.itemTemplateId) {
          // Defesa em profundidade: referências legadas/inconsistentes também
          // não podem importar dados do Acervo de outra campanha.
          const [tpl] = tx.select().from(itemTemplates)
            .where(and(eq(itemTemplates.id, oferta.itemTemplateId), eq(itemTemplates.campaignId, campaignId)))
            .limit(1).all();
          if (!tpl) throw new ErroComercio(409, "template_indisponivel", { offerId: oferta.id });
          dataItem = { ...(tpl.data as Record<string, unknown> ?? {}), templateId: oferta.itemTemplateId };
        }
        dataItem = {
          ...dataItem,
          aquisicao: { formato: "unitario-v1", origem: "loja", shopId: loja.id, offerId: oferta.id, orderId, requestId: b.data.requestId, unitCents: oferta.priceCents, totalCents: oferta.priceCents * qty, qtdOriginal: qty },
        };
        const itemId = crypto.randomUUID();
        tx.insert(inventoryEntries).values({
          id: itemId, characterId: personagem.id, name: oferta.name, quantity: qty,
          description: oferta.description ?? null, category: oferta.category ?? null, location: null,
          condition: null, weight: null, data: dataItem, createdAt: agora, updatedAt: agora,
        }).run();
        itensEntregues.push({ offerId: oferta.id, name: oferta.name, qty, unitCents: oferta.priceCents });
      }

      tx.insert(shopOrders).values({
        id: orderId, campaignId, shopId: loja.id, requestId: b.data.requestId,
        createdBy: userId, direction: "compra",
        buyerCharacterId: personagem.id, attendantKind, attendantEmploymentId,
        items: itensEntregues, totalCents, currency: contaComprador.currency,
        status: "concluido", moneyTransactionIds: txIds,
        data: { fingerprint: fp, direction: "compra" }, createdAt: agora,
      }).run();
      if (attendantKind === "npc" && attendantEmploymentId) {
        registrarEventoCivil(tx, {
          campaignId, acao: "comercio.pedido_atendido_npc",
          entidade: "shop_order", entidadeId: orderId,
          depois: { shopId: loja.id, attendantEmploymentId, totalCents },
        });
      }
    });
  } catch (e) {
    if (e instanceof ErroComercio) { res.status(e.status).json({ erro: e.codigo, detalhes: e.detalhes }); return; }
    if (ehColisaoPedido(e) && await resolverColisaoPedido(res, campaignId, userId, "compra", b.data.requestId, fp)) return;
    throw e;
  }

  await audit(req, "comercio.compra", { shopId: loja.id, orderId, totalCents, itens: itensEntregues.length });
  emitirPatrimonio(campaignId, personagem.id);
  emitirComercioInternet(campaignId, { shopId: loja.id, orderId });
  res.status(201).json({ id: orderId, totalCents, itens: itensEntregues });
});

type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Efeito 4 da matriz LB1 (#289): o item vendido entra no estoque
 *  comercial da loja NA MESMA transação do pagamento/baixa — qualquer
 *  falha reverte caixa, vendedor, inventário, ledger, estoque e recibo.
 *
 *  Vínculo item→estoque ( shop_offers É o estoque comercial ):
 *  - item com data.templateId → casa oferta da loja por item_template_id
 *    (chave canônica do catálogo/Acervo);
 *  - sem templateId → casa por name dentro da loja (única chave estável;
 *    o nome é o que a vitrine exibe — documentado, não é fuzzy match).
 *  Match → stockQty += qty (NULL = ilimitado permanece). Sem match →
 *  cria oferta INATIVA com priceCents = custo pago e proveniência em
 *  data (orderId/origem/unitCostCents): o gestor revisa, define o preço
 *  de revenda e ativa para a vitrine — evita listar a custo sem decisão. */
function creditarEstoqueLoja(
  tx: DbTx,
  loja: typeof shops.$inferSelect,
  campaignId: string,
  item: { name: string; description: string | null; category: string | null; templateId?: string },
  qty: number,
  unitCents: number,
  orderId: string,
  currency: string,
  agora: Date,
) {
  const tpl = item.templateId ?? null;
  const [template] = tpl
    ? tx.select({ category: itemTemplates.category }).from(itemTemplates)
      .where(and(eq(itemTemplates.id, tpl), eq(itemTemplates.campaignId, campaignId))).limit(1).all()
    : [];
  const category = template?.category ?? item.category ?? null;
  const [existente] = tpl
    ? tx.select().from(shopOffers)
      .where(and(
        eq(shopOffers.shopId, loja.id),
        eq(shopOffers.campaignId, campaignId),
        eq(shopOffers.itemTemplateId, tpl),
      )).limit(1).all()
    : tx.select().from(shopOffers)
      .where(and(
        eq(shopOffers.shopId, loja.id),
        eq(shopOffers.campaignId, campaignId),
        isNull(shopOffers.itemTemplateId),
        eq(shopOffers.name, item.name),
      )).limit(1).all();
  if (existente) {
    if (existente.stockQty !== null || (!existente.category && category)) {
      tx.update(shopOffers).set({
        ...(existente.stockQty !== null ? { stockQty: existente.stockQty + qty } : {}),
        ...(!existente.category && category ? { category } : {}),
        updatedAt: agora,
      }).where(eq(shopOffers.id, existente.id)).run();
    }
    return;
  }
  tx.insert(shopOffers).values({
    id: crypto.randomUUID(), shopId: loja.id, campaignId,
    name: item.name, category, description: item.description ?? undefined,
    priceCents: Math.round(unitCents), currency, stockQty: qty,
    itemTemplateId: tpl ?? undefined, isActive: false,
    data: { origem: "revenda_loja", orderId, unitCostCents: unitCents },
    createdAt: agora, updatedAt: agora,
  }).run();
}

const compraEmpresaSchema = z.object({
  companyId: z.string().min(1),
  destinoShopId: z.string().min(1), // loja da empresa compradora que recebe o estoque
  accountId: z.string().min(1),    // conta corrente da empresa que paga
  items: z.array(itemCompraSchema).min(1).max(50),
  requestId: z.string().min(8).max(120),
  forcarMestre: z.boolean().optional(),
  motivo: z.string().max(500).optional(),
});

/** POST /lojas/:shopId/comprar-empresa — E1-b (#286, contrato
 *  7337358843): compra institucional B2B. A loja do path é a VENDEDORA;
 *  o estoque entra nas ofertas da `destinoShopId` (loja da empresa
 *  compradora) casadas por `itemTemplateId` — item sem oferta de
 *  destino correspondente → 400 item_sem_oferta_destino. Pagamento:
 *  débito da conta da empresa + crédito no caixa vendedora, ledger
 *  padrão. XOR buyer garantido pelo CHECK shop_order_buyer_xor (0075). */
comercioLojasRouter.post("/lojas/:shopId/comprar-empresa", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = req.params.campaignId as string;
  const userId = req.usuario!.id;
  const b = compraEmpresaSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }

  const membership = await getMembership(campaignId, userId);
  if (!membership || membership.status !== "ativo") { res.status(403).json({ erro: "Sem acesso" }); return; }
  const ehMestre = membership.role === "mestre";

  const [empresa] = await db.select().from(companies)
    .where(and(eq(companies.id, b.data.companyId), eq(companies.campaignId, campaignId))).limit(1);
  if (!empresa) { res.status(404).json({ erro: "Empresa não encontrada" }); return; }
  if (!ehMestre) {
    const [gm] = await db.select({ id: companyManagers.id }).from(companyManagers)
      .where(and(eq(companyManagers.companyId, empresa.id), eq(companyManagers.membershipId, membership.id))).limit(1);
    if (!gm) { res.status(403).json({ erro: "Sem vínculo de gestor nesta empresa" }); return; }
  }

  // Idempotência é consultada antes de revalidar o estado mutável das lojas.
  // Um retry de operação já concluída continua sendo replay mesmo que uma
  // loja tenha fechado ou que a configuração de destino tenha mudado depois.
  const fp = fingerprint({
    op: "compra_para_empresa",
    companyId: b.data.companyId,
    destinoShopId: b.data.destinoShopId,
    shopId: req.params.shopId,
    accountId: b.data.accountId,
    items: b.data.items,
  });
  const pedidoExistente = await db.select().from(shopOrders)
    .where(and(
      eq(shopOrders.campaignId, campaignId),
      eq(shopOrders.createdBy, userId),
      eq(shopOrders.direction, "compra_para_empresa"),
      eq(shopOrders.requestId, b.data.requestId),
    )).limit(1);
  if (pedidoExistente[0]) {
    const fpAnt = (pedidoExistente[0].data as Record<string, unknown>)?.fingerprint;
    if (fpAnt === fp) { res.json({ id: pedidoExistente[0].id, replay: true }); return; }
    res.status(409).json({ erro: "request_id_divergente" });
    return;
  }

  const [loja] = await db.select().from(shops)
    .where(and(eq(shops.id, req.params.shopId), eq(shops.campaignId, campaignId))).limit(1);
  if (!loja) { res.status(404).json({ erro: "Loja não encontrada" }); return; }
  if (!loja.isOpen) { res.status(409).json({ erro: "loja_fechada" }); return; }
  if (!gateHorarioComercial(res, loja, campaignId, ehMestre, userId, b.data.forcarMestre, b.data.motivo)) return;

  const [destino] = await db.select().from(shops)
    .where(and(eq(shops.id, b.data.destinoShopId), eq(shops.campaignId, campaignId))).limit(1);
  if (!destino || destino.companyId !== empresa.id) { res.status(400).json({ erro: "destino_invalido" }); return; }
  // A origem e o destino não podem ser a mesma loja: nesse caso a oferta
  // seria decrementada e, usando o estoque lido antes da baixa, incrementada
  // de volta acima do saldo original (ou seja, a operação criaria estoque).
  if (destino.id === loja.id) { res.status(400).json({ erro: "destino_igual_origem" }); return; }

  const regras = await carregarRegras(campaignId);
  const agora = new Date();
  const orderId = crypto.randomUUID();
  const txIds: string[] = [];
  const itensEntregues: { offerId: string; name: string; qty: number; unitCents: number; destinoOfferId: string }[] = [];
  let totalCents = 0;

  try {
    db.transaction((tx) => {
      const [contaEmpresa] = tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.id, b.data.accountId), eq(financialAccounts.companyId, empresa.id), eq(financialAccounts.campaignId, campaignId))).limit(1).all();
      if (!contaEmpresa) throw new ErroComercio(404, "conta_nao_encontrada");

      const contasLoja = tx.select().from(financialAccounts).where(eq(financialAccounts.shopId, loja.id)).all();
      const caixa = contaCaixaDaLoja(contasLoja);
      if (!caixa) throw new ErroComercio(409, "loja_sem_caixa");

      const linhas: { oferta: typeof shopOffers.$inferSelect; destinoOferta: typeof shopOffers.$inferSelect; qty: number }[] = [];
      for (const item of b.data.items) {
        const [of] = tx.select().from(shopOffers)
          .where(and(eq(shopOffers.id, item.offerId), eq(shopOffers.shopId, loja.id),
            eq(shopOffers.campaignId, campaignId), eq(shopOffers.isActive, true))).limit(1).all();
        if (!of) throw new ErroComercio(409, "oferta_indisponivel", { offerId: item.offerId });
        if (ofertaVencidaEmMundo(of.data, mundoAgoraNaTx(tx, campaignId))) {
          throw new ErroComercio(409, "oferta_expirada", { offerId: of.id });
        }
        if (item.expectedUnitCents !== undefined && item.expectedUnitCents !== of.priceCents) {
          throw new ErroComercio(409, "preco_divergente", { offerId: of.id, precoAtualCents: of.priceCents });
        }
        // E1-b: destino precisa de oferta ativa com o MESMO itemTemplateId.
        // P2 TG (coordenação A–K): oferta de destino VENCIDA não pode
        // receber estoque — filtra por validade_mundo_ms como a origem.
        if (!of.itemTemplateId) throw new ErroComercio(400, "item_sem_oferta_destino", { offerId: of.id });
        const mundoTx = mundoAgoraNaTx(tx, campaignId);
        const candidatas = tx.select().from(shopOffers)
          .where(and(eq(shopOffers.shopId, destino.id), eq(shopOffers.campaignId, campaignId),
            eq(shopOffers.itemTemplateId, of.itemTemplateId), eq(shopOffers.isActive, true)))
          .orderBy(shopOffers.createdAt).all()
          .filter((c) => !ofertaVencidaEmMundo(c.data, mundoTx));
        const ofDestino = candidatas[0];
        if (!ofDestino) throw new ErroComercio(400, "item_sem_oferta_destino", { offerId: of.id, itemTemplateId: of.itemTemplateId });
        if (of.stockQty !== null) {
          if (of.stockQty < item.qty) throw new ErroComercio(409, "estoque_insuficiente", { offerId: of.id });
          const upd = tx.update(shopOffers).set({ stockQty: of.stockQty - item.qty, updatedAt: agora })
            .where(and(eq(shopOffers.id, of.id), eq(shopOffers.stockQty, of.stockQty))).run();
          if ((upd as { changes?: number }).changes !== 1) throw new ErroComercio(409, "estoque_insuficiente", { offerId: of.id });
        }
        // Incrementa estoque destino (NULL = ilimitado — nada a somar).
        if (ofDestino.stockQty !== null) {
          tx.update(shopOffers).set({ stockQty: ofDestino.stockQty + item.qty, updatedAt: agora })
            .where(eq(shopOffers.id, ofDestino.id)).run();
        }
        if (of.currency && of.currency !== contaEmpresa.currency) {
          throw new ErroComercio(409, "moeda_divergente", { offerId: of.id, oferta: of.currency, conta: contaEmpresa.currency });
        }
        linhas.push({ oferta: of, destinoOferta: ofDestino, qty: item.qty });
        totalCents += of.priceCents * item.qty;
      }

      const moedas = new Set([contaEmpresa.currency, caixa.currency]);
      if (moedas.size > 1) throw new ErroComercio(409, "moedas_divergentes");
      const novoEmpresa = contaEmpresa.balanceCents - totalCents;
      const piso = regras.config.financeiro.permitirSaldoNegativo ? -Infinity
        : -(contaEmpresa.type === "cartao_credito" ? (contaEmpresa.creditLimitCents ?? 0) : 0);
      if (novoEmpresa < piso) throw new ErroComercio(422, "saldo_insuficiente");
      const novoCaixa = caixa.balanceCents + totalCents;

      const casas = regras.config.financeiro.casasDecimais;
      const txOut = crypto.randomUUID(); const txIn = crypto.randomUUID();
      txIds.push(txOut, txIn);
      const escopoTx = `${b.data.requestId}:compra_empresa:${userId}`;
      tx.insert(moneyTransactions).values({
        id: txOut, companyId: empresa.id, shopId: loja.id, campaignId,
        kind: "compra", amount: -(totalCents / 10 ** casas), currency: contaEmpresa.currency,
        account: contaEmpresa.type, accountId: contaEmpresa.id, amountCents: -totalCents,
        balanceBeforeCents: contaEmpresa.balanceCents, balanceAfterCents: novoEmpresa,
        counterparty: `Loja: ${loja.name}`, description: `Compra institucional na loja ${loja.name} (${empresa.name})`,
        requestId: `${escopoTx}:out`, createdBy: userId, createdAt: agora,
      }).run();
      tx.insert(moneyTransactions).values({
        id: txIn, shopId: loja.id, campaignId, kind: "venda",
        amount: totalCents / 10 ** casas, currency: caixa.currency,
        account: caixa.type, accountId: caixa.id, amountCents: totalCents,
        balanceBeforeCents: caixa.balanceCents, balanceAfterCents: novoCaixa,
        counterparty: `Empresa: ${empresa.name}`, description: `Venda institucional loja ${loja.name} → ${empresa.name}`,
        requestId: `${escopoTx}:in`, createdBy: userId, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: novoEmpresa, updatedAt: agora }).where(eq(financialAccounts.id, contaEmpresa.id)).run();
      tx.update(financialAccounts).set({ balanceCents: novoCaixa, updatedAt: agora }).where(eq(financialAccounts.id, caixa.id)).run();

      for (const { oferta, destinoOferta, qty } of linhas) {
        itensEntregues.push({ offerId: oferta.id, name: oferta.name, qty, unitCents: oferta.priceCents, destinoOfferId: destinoOferta.id });
      }
      tx.insert(shopOrders).values({
        id: orderId, campaignId, shopId: loja.id, requestId: b.data.requestId,
        createdBy: userId, direction: "compra_para_empresa",
        buyerCharacterId: null, buyerCompanyId: empresa.id,
        items: itensEntregues, totalCents, currency: contaEmpresa.currency,
        status: "concluido", moneyTransactionIds: txIds,
        data: { fingerprint: fp, direction: "compra_para_empresa", destinoShopId: destino.id }, createdAt: agora,
      }).run();
    });
  } catch (e) {
    if (e instanceof ErroComercio) { res.status(e.status).json({ erro: e.codigo, detalhes: e.detalhes }); return; }
    if (ehColisaoPedido(e) && await resolverColisaoPedido(res, campaignId, userId, "compra_para_empresa", b.data.requestId, fp)) return;
    throw e;
  }

  res.status(201).json({ id: orderId, totalCents, itens: itensEntregues });
});

const venderSchema = z.object({
  shopId: z.string().min(1),
  inventoryEntryId: z.string().min(1),
  qty: z.number().positive().max(999),
  accountId: z.string().min(1), // conta do vendedor que recebe
  expectedUnitCents: z.number().int().nonnegative().optional(),
  requestId: z.string().min(8).max(120),
  // E1: exceção de horário — só mestre, motivo obrigatório.
  forcarMestre: z.boolean().optional(),
  motivo: z.string().max(500).optional(),
});

/** POST /api/characters/:characterId/comercio/vender — LOJA-B: personagem vende
 *  item do inventário à loja. Cinco efeitos atômicos: débito caixa loja,
 *  crédito vendedor, baixa do item, 2 money_transactions, recibo. */
comercioPersonagemRouter.post("/vender", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) {
    const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
    res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
    return;
  }
  const { personagem, ehMestre } = acesso;
  const campaignId = personagem.campaignId;
  const b = venderSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }

  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

comercioPersonagemRouter.post("/vender", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) {
    const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
    res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
    return;
  }
  const { personagem, ehMestre } = acesso;
  const campaignId = personagem.campaignId;
  const b = venderSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }

  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

comercioPersonagemRouter.post("/vender", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) {
    const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
    res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
    return;
  }
  const { personagem, ehMestre } = acesso;
  const campaignId = personagem.campaignId;
  const b = venderSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }

  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  const fp = fingerprint({ op: "vender", seller: personagem.id, shopId: b.data.shopId, accountId: b.data.accountId, item: b.data.inventoryEntryId, qty: b.data.qty });
  const userId = req.usuario!.id;
  const pedidoExistente = await db.select().from(shopOrders)
    .where(and(
      eq(shopOrders.campaignId, campaignId),
      eq(shopOrders.createdBy, userId),
      eq(shopOrders.direction, "venda_para_loja"),
      eq(shopOrders.requestId, b.data.requestId),
    )).limit(1);
  if (pedidoExistente[0]) {
    const fpAnt = (pedidoExistente[0].data as Record<string, unknown>)?.fingerprint;
    if (fpAnt === fp) { res.json({ id: pedidoExistente[0].id, replay: true }); return; }
    res.status(409).json({ erro: "request_id_divergente" });
    return;
  }

  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  const [loja] = await db.select().from(shops).where(and(eq(shops.id, b.data.shopId), eq(shops.campaignId, campaignId))).limit(1);
  if (!loja) { res.status(404).json({ erro: "Loja não encontrada" }); return; }
  if (!loja.isOpen) { res.status(409).json({ erro: "loja_fechada" }); return; }
  if (!gateHorarioComercial(res, loja, campaignId, ehMestre, req.usuario!.id, b.data.forcarMestre, b.data.motivo)) return;

  const regras = await carregarRegras(campaignId);
  const agora = new Date();
  const orderId = crypto.randomUUID();
  const txIds: string[] = [];
  let totalCents = 0;
  let nomeItem = "";

  try {
    db.transaction((tx) => {
      const [item] = tx.select().from(inventoryEntries)
        .where(and(eq(inventoryEntries.id, b.data.inventoryEntryId), eq(inventoryEntries.characterId, personagem.id))).limit(1).all();
      if (!item) {
        // L1 (#336/7156867952): a linha some quando a quantidade zera —
        // o perdedor de uma corrida precisa distinguir "nunca existiu"
        // (404) de "existia no início da venda e foi consumido por uma
        // venda concluída" (409). O recibo vencedor grava
        // items[].inventoryEntryId — consulta dentro da mesma tx.
        const pedidos = tx.select({ items: shopOrders.items }).from(shopOrders)
          .where(and(
            eq(shopOrders.campaignId, campaignId),
            eq(shopOrders.direction, "venda_para_loja"),
            eq(shopOrders.status, "concluido"),
            eq(shopOrders.buyerCharacterId, personagem.id),
          )).all();
        const consumido = pedidos.some((p) => Array.isArray(p.items)
          && p.items.some((it) => (it as { inventoryEntryId?: unknown })?.inventoryEntryId === b.data.inventoryEntryId));
        if (consumido) throw new ErroComercio(409, "item_indisponivel");
        throw new ErroComercio(404, "item_nao_encontrado");
      }
      // item equipado/vinculado a equipamento não pode ser vendido
      const dadosItem = (item.data ?? {}) as Record<string, unknown>;
      if (dadosItem.equipped === true) throw new ErroComercio(409, "item_equipado");
      const equipVinculado = tx.select({ id: equipmentEntries.id }).from(equipmentEntries)
        .where(and(
          eq(equipmentEntries.characterId, personagem.id),
          sql`json_extract(${equipmentEntries.data}, '$.inventoryEntryId') = ${item.id}`,
        )).all();
      if (equipVinculado.length) throw new ErroComercio(409, "item_equipado");
      if (item.quantity < b.data.qty) throw new ErroComercio(409, "quantidade_insuficiente");

      // preço unitário AUTORITATIVO: somente aquisicao.unitCents (gravado
      // pelo servidor na compra). valueCents é semântica ambígua (pode ser
      // total do stack) — não serve de unitário para qty>1 (revisão #329).
      const aquisicao = dadosItem.aquisicao as Record<string, unknown> | undefined;
      const valorUnit = typeof aquisicao?.unitCents === "number" ? aquisicao.unitCents : null;
      if (valorUnit === null) throw new ErroComercio(422, "item_sem_valor");
      if (b.data.expectedUnitCents !== undefined && b.data.expectedUnitCents !== valorUnit) {
        throw new ErroComercio(409, "preco_divergente", { precoAtualCents: valorUnit });
      }
      // O template do item de inventário também deve pertencer à campanha.
      // Não permitir que dados persistidos/client-controlled criem estoque
      // comercial ligado ao Acervo de outra campanha.
      const templateId = typeof dadosItem.templateId === "string" ? dadosItem.templateId : null;
      if (templateId) {
        const [tpl] = tx.select({ id: itemTemplates.id }).from(itemTemplates)
          .where(and(eq(itemTemplates.id, templateId), eq(itemTemplates.campaignId, campaignId)))
          .limit(1).all();
        if (!tpl) throw new ErroComercio(409, "template_indisponivel");
      }
      totalCents = Math.round(valorUnit * b.data.qty);
      nomeItem = item.name;

      // contas
      const [contaVendedor] = tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.id, b.data.accountId), eq(financialAccounts.characterId, personagem.id), eq(financialAccounts.campaignId, campaignId))).limit(1).all();
      if (!contaVendedor) throw new ErroComercio(404, "conta_nao_encontrada");
      const contasLoja = tx.select().from(financialAccounts).where(eq(financialAccounts.shopId, loja.id)).all();
      const caixa = contaCaixaDaLoja(contasLoja);
      if (!caixa) throw new ErroComercio(409, "loja_sem_caixa");
      const moedas = new Set([contaVendedor.currency, caixa.currency]);
      if (moedas.size > 1) throw new ErroComercio(409, "moedas_divergentes");

      // saldo do caixa da loja (pode ficar negativo só se config permitir)
      const novoCaixa = caixa.balanceCents - totalCents;
      const pisoCaixa = regras.config.financeiro.permitirSaldoNegativo ? -Infinity : 0;
      if (novoCaixa < pisoCaixa) throw new ErroComercio(422, "caixa_insuficiente");
      const novoVendedor = contaVendedor.balanceCents + totalCents;

      const casas = regras.config.financeiro.casasDecimais;
      const txOut = crypto.randomUUID(); const txIn = crypto.randomUUID();
      txIds.push(txOut, txIn);
      const escopoTx = `${b.data.requestId}:venda_para_loja:${userId}`;
      // perna da loja: sai dinheiro (compra para revenda)
      tx.insert(moneyTransactions).values({
        id: txOut, shopId: loja.id, campaignId, kind: "compra",
        amount: -totalCents / 10 ** casas, currency: caixa.currency,
        account: caixa.type, accountId: caixa.id, amountCents: -totalCents,
        balanceBeforeCents: caixa.balanceCents, balanceAfterCents: novoCaixa,
        counterparty: `Personagem: ${personagem.name}`, description: `Compra de ${item.name} na loja`,
        requestId: `${escopoTx}:out`, createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      // perna do vendedor: entra dinheiro (venda)
      tx.insert(moneyTransactions).values({
        id: txIn, characterId: personagem.id, shopId: loja.id, campaignId, kind: "venda",
        amount: totalCents / 10 ** casas, currency: contaVendedor.currency,
        account: contaVendedor.type, accountId: contaVendedor.id, amountCents: totalCents,
        balanceBeforeCents: contaVendedor.balanceCents, balanceAfterCents: novoVendedor,
        counterparty: `Loja: ${loja.name}`, description: `Venda de ${item.name} para ${loja.name}`,
        requestId: `${escopoTx}:in`, createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: novoCaixa, updatedAt: agora }).where(eq(financialAccounts.id, caixa.id)).run();
      tx.update(financialAccounts).set({ balanceCents: novoVendedor, updatedAt: agora }).where(eq(financialAccounts.id, contaVendedor.id)).run();

      // baixa do item: reduz quantidade; zera → remove a linha
      const novaQtd = item.quantity - b.data.qty;
      if (novaQtd <= 1e-9) {
        tx.delete(inventoryEntries).where(eq(inventoryEntries.id, item.id)).run();
      } else {
        tx.update(inventoryEntries).set({ quantity: novaQtd, updatedAt: agora }).where(eq(inventoryEntries.id, item.id)).run();
      }

      // efeito 4 LB1: entrada no estoque comercial da loja (mesma tx)
      creditarEstoqueLoja(tx, loja, campaignId,
        {
          name: item.name, description: item.description, category: item.category,
          templateId: templateId ?? undefined,
        },
        b.data.qty, valorUnit, orderId, contaVendedor.currency, agora);

      tx.insert(shopOrders).values({
        id: orderId, campaignId, shopId: loja.id, requestId: b.data.requestId,
        createdBy: userId, direction: "venda_para_loja",
        buyerCharacterId: personagem.id, items: [{ inventoryEntryId: item.id, name: nomeItem, qty: b.data.qty, unitCents: valorUnit }],
        totalCents, currency: contaVendedor.currency, status: "concluido", moneyTransactionIds: txIds,
        data: { fingerprint: fp, direction: "venda_para_loja" }, createdAt: agora,
      }).run();
    });
  } catch (e) {
    if (e instanceof ErroComercio) { res.status(e.status).json({ erro: e.codigo, detalhes: e.detalhes }); return; }
    if (ehColisaoPedido(e) && await resolverColisaoPedido(res, campaignId, userId, "venda_para_loja", b.data.requestId, fp)) return;
    throw e;
  }

  await audit(req, "comercio.venda_loja", { shopId: loja.id, orderId, totalCents, item: nomeItem });
  emitirPatrimonio(campaignId, personagem.id);
  emitirComercioInternet(campaignId, { shopId: loja.id, orderId });
  res.status(201).json({ id: orderId, totalCents });
});

/** GET /elegibilidade — veredito do servidor para a UI do módulo Internet.
 *  Mesma função fail-closed usada nas mutações; nunca decide por nome. */
comercioPersonagemRouter.get("/elegibilidade", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) {
    const st = acesso.erro === 404 ? 404 : acesso.erro === 409 ? 409 : 403;
    res.status(st).json({ erro: st === 404 ? "Personagem não encontrado" : st === 409 ? "Personagem arquivado" : "Sem acesso" });
    return;
  }
  const gate = await gateInternet(acesso.personagem);
  res.json({ elegivel: gate.elegivel, motivos: gate.motivos });
});

/** GET /api/characters/:characterId/comercio/pedidos — histórico paginado.
 *  `buyerCharacterId` é sobrecarregado: em LOJA-B guarda o VENDEDOR (a loja
 *  é a compradora). A resposta expõe `direcao` (compra|venda_para_loja)
 *  derivada dos dados canônicos e aplica o filtro no SQL (#329).
 *
 *  A coluna `direction` é canônica: a migration 0037 fez backfill de
 *  data.direction em todo pedido legado e os fluxos de compra/venda gravam
 *  coluna e JSON juntos. Por isso listagem e filtro podem usar a coluna
 *  (e o índice dedicado) sem perder a direção de pedidos históricos. */
/** GET /pedidos/:orderId — leitura pontual para montar o recibo sem
 *  baixar o histórico inteiro do personagem. */
comercioPersonagemRouter.get("/pedidos/:orderId", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) { responderAcesso(res, acesso); return; }
  const { personagem } = acesso;
  const gate = await gateInternet(personagem);
  if (!gate.elegivel) {
    res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos });
    return;
  }
  const [pedido] = await db.select().from(shopOrders).where(and(
    eq(shopOrders.id, req.params.orderId),
    eq(shopOrders.campaignId, personagem.campaignId),
    eq(shopOrders.buyerCharacterId, personagem.id),
  )).limit(1);
  if (!pedido) { res.status(404).json({ erro: "pedido_nao_encontrado" }); return; }
  res.json({
    id: pedido.id,
    pedido: {
      ...pedido,
      // A coluna direction é a fonte canônica (backfill 0037); data.direction
      // fica só como fallback defensivo para linhas importadas fora do fluxo.
      direcao: pedido.direction ?? (pedido.data as Record<string, unknown>)?.direction ?? "compra",
    },
  });
});

comercioPersonagemRouter.get("/pedidos", async (req, res) => {
  const acesso = await acessoPersonagem(req);
  if ("erro" in acesso) { responderAcesso(res, acesso); return; }
  const { personagem } = acesso;
  // histórico é leitura da Internet: mesmo gate fail-closed das mutações
  const gate = await gateInternet(personagem);
  if (!gate.elegivel) { res.status(403).json({ erro: "internet_indisponivel", motivos: gate.motivos }); return; }

  const direcaoRaw = req.query.direcao;
  const limiteRaw = req.query.limite;
  const offsetRaw = req.query.offset;
  const filtro = typeof direcaoRaw === "string" ? direcaoRaw : null;
  const paginado = limiteRaw !== undefined || offsetRaw !== undefined;
  const limite = paginado ? (limiteRaw === undefined ? 30 : Number(limiteRaw)) : undefined;
  const offset = paginado ? (offsetRaw === undefined ? 0 : Number(offsetRaw)) : undefined;
  if ((direcaoRaw !== undefined && (typeof direcaoRaw !== "string" || (filtro !== "compra" && filtro !== "venda_para_loja")))
    || (limiteRaw !== undefined && (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)))
    || (offsetRaw !== undefined && (typeof offsetRaw !== "string" || !/^\d+$/.test(offsetRaw)))
    || (limite !== undefined && (!Number.isSafeInteger(limite) || limite < 1 || limite > 50))
    || (offset !== undefined && (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000))) {
    res.status(400).json({ erro: "paginacao_ou_direcao_invalida", limiteMaximo: 50 });
    return;
  }

  // A coluna direction já contém o backfill de data.direction (0037) e é
  // gravada junto com o JSON pelos fluxos atuais; por isso filtro e resposta
  // compartilham a mesma fonte canônica e o índice por direção.
  const filtros = [
    eq(shopOrders.campaignId, personagem.campaignId),
    eq(shopOrders.buyerCharacterId, personagem.id),
  ];
  if (filtro) filtros.push(eq(shopOrders.direction, filtro));

  // Cliente antigo (sem paginação explícita): contrato legado — histórico
  // integral e campos completos de cada pedido. Cliente novo com paginação
  // explícita: consulta SQL limitada e projeção resumida.
  if (!paginado) {
    // Contrato legado: mantém todos os campos do pedido e a ordenação histórica
    // ascendente. Clientes novos enviam limite/offset e recebem a projeção leve.
    const pedidos = await db.select()
      .from(shopOrders)
      .where(and(...filtros))
      .orderBy(shopOrders.createdAt);
    res.json({ pedidos: pedidos.map((o) => ({ ...o, direcao: o.direction })) });
    return;
  }

  // A lista é um resumo leve. O JSON de itens (e demais detalhes do recibo)
  // só é transferido pela rota pontual /pedidos/:orderId ao abrir um pedido.
  const listaBase = db.select({
    id: shopOrders.id,
    shopId: shopOrders.shopId,
    shopName: shops.name,
    totalCents: shopOrders.totalCents,
    currency: shopOrders.currency,
    status: shopOrders.status,
    direction: shopOrders.direction,
    createdAt: shopOrders.createdAt,
  }).from(shopOrders)
    .leftJoin(shops, and(eq(shops.id, shopOrders.shopId), eq(shops.campaignId, shopOrders.campaignId)))
    .where(and(...filtros))
    .orderBy(desc(shopOrders.createdAt), desc(shopOrders.id));

  // Qualquer paginação explícita (limite, offset ou ambos) usa o mesmo
  // caminho: defaults limite=30/offset=0, SQL LIMIT/OFFSET real (não carrega
  // o histórico inteiro) e busca limite+1 para calcular temMais sem COUNT.
  const limiteEfetivo = limite ?? 30;
  const offsetEfetivo = offset ?? 0;
  const linhas = await listaBase.limit(limiteEfetivo + 1).offset(offsetEfetivo);
  const temMais = linhas.length > limiteEfetivo;
  const pedidos = linhas.slice(0, limiteEfetivo).map((o) => ({ ...o, direcao: o.direction }));
  res.json({ pedidos, paginacao: { limite: limiteEfetivo, offset: offsetEfetivo, temMais } });
});
