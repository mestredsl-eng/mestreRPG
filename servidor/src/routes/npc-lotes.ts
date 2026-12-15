// Rotas do lote de NPCs (#411) — paths canônicos TG 725411-adendo:
//   POST   /npc/lotes                 cria lote idempotente (requestId)
//   POST   /npc/lotes/:id/commit      processa blocos do cursor
//   POST   /npc/lotes/:id/cancelar    cancela preservando materializados
//   GET    /npc/lotes                 lista lotes da campanha
//   GET    /npc/lotes/:id             estado completo do lote
// Mestre-only em todos os métodos — jogador nunca opera lote.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { auditLogs, campaigns, characters, npcLoteItens } from "../db/schema.js";
import { populacaoInicialNpcSchema, lerPopulacaoInicialNpc, salvarPopulacaoInicialNpc, totalPopulacaoInicialNpc } from "../lib/npc-populacao-inicial.js";
import { requirePapel } from "../lib/permissoes.js";
import { and, desc, eq, sql } from "drizzle-orm";
import { cancelarLote, commitarLote, criarLote, listarLotes, obterLote, type LoteSerializado } from "../lib/npc-lotes.js";
import { carregarRegrasSincrono } from "../lib/regras.js";
import { npcExpostoPublicamente } from "../lib/npc-visibility.js";
import { TierNpcErro, transitarTierNpcNaTx } from "../lib/npc-tier-service.js";
import {
  DetalheErro, NIVEIS_DETALHE, estruturaDoPersonagemNaTx, nivelDetalheDe,
  npcDetalheJson, projetarDataNpcPorNivel, transitarNivelDetalheNaTx,
} from "../lib/npc-detalhe.js";

const db = getDb();
export const npcLotesRouter = Router({ mergeParams: true });

const campanhaId = (req: Request) => req.params.campaignId as string;
const usuarioId = (req: Request) => req.usuario!.id;

function erroHttp(res: Response, status: number, erro: string) {
  res.status(status).json({ erro });
}

const criarSchema = z.object({
  quantidade: z.number().int().min(1),
  perfil: z.string().trim().min(1).max(60),
  perfilVersion: z.number().int().min(1).optional(),
  escopo: z.object({
    territorios: z.array(z.string().min(1).max(80)).max(50).optional(),
    orgaos: z.array(z.string().min(1).max(80)).max(50).optional(),
  }).strict().optional(),
  seed: z.string().trim().min(1).max(80).optional(),
  blocoTamanho: z.number().int().min(1).optional(),
  // Diretório público de habitantes (TG 7272581748 §3) — opt-out por lote
  diretorioPadrao: z.enum(["catalogo", "todos_publicos", "todos_privados"]).optional(),
  requestId: z.string().trim().min(1).max(120),
}).strict();

const commitSchema = z.object({
  limiteBlocos: z.number().int().min(1).max(500).optional(),
}).strict();

// N2a (#522): configuração inicial de população por espécie.
// Persistência no settings já existente da campanha — sem tabela nova.
// Somente o Mestre lê/altera; a configuração não é teto populacional.
npcLotesRouter.get("/config/populacao-inicial", requirePapel("mestre"), (req, res) => {
  const [campanha] = db.select({ settings: campaigns.settings }).from(campaigns)
    .where(eq(campaigns.id, campanhaId(req))).limit(1).all();
  if (!campanha) { erroHttp(res, 404, "Campanha não encontrada"); return; }
  const settings = campanha.settings && typeof campanha.settings === "object" && !Array.isArray(campanha.settings)
    ? campanha.settings as Record<string, unknown> : {};
  const configurada = Object.prototype.hasOwnProperty.call(settings, "npcPopulacaoInicial");
  const populacao = lerPopulacaoInicialNpc(settings);
  if (configurada && !populacao) { erroHttp(res, 409, "configuracao_populacao_inicial_invalida"); return; }
  res.json({ configurada, populacao, total: populacao ? totalPopulacaoInicialNpc(populacao) : 0 });
});

npcLotesRouter.put("/config/populacao-inicial", requirePapel("mestre"), (req, res) => {
  const body = populacaoInicialNpcSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const agora = new Date();
  const resultado = db.transaction((tx) => {
    const [campanha] = tx.select({ settings: campaigns.settings }).from(campaigns)
      .where(eq(campaigns.id, campanhaId(req))).limit(1).all();
    if (!campanha) return null;
    const settings = salvarPopulacaoInicialNpc(campanha.settings, body.data);
    tx.update(campaigns).set({ settings, updatedAt: agora })
      .where(eq(campaigns.id, campanhaId(req))).run();
    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: usuarioId(req), campaignId: campanhaId(req), guildId: null,
      action: "npc.populacao_inicial.configurada",
      detail: { populacao: body.data, total: totalPopulacaoInicialNpc(body.data) },
      createdAt: agora,
    }).run();
    return body.data;
  });
  if (!resultado) { erroHttp(res, 404, "Campanha não encontrada"); return; }
  res.json({ configurada: true, populacao: resultado, total: totalPopulacaoInicialNpc(resultado) });
});

function loteJson(l: LoteSerializado) {
  return {
    id: l.id, status: l.status, perfil: l.perfil, perfilVersion: l.perfilVersion,
    regrasFingerprint: l.regrasFingerprint,
    escopo: l.escopoJson, seed: l.seed,
    totalPlanejado: l.totalPlanejado, blocoTamanho: l.blocoTamanho,
    cursorBloco: l.cursorBloco, cursorItem: l.cursorItem,
    processados: l.processados, falhas: l.falhas,
    requestId: l.requestId, criadoPor: l.criadoPor,
    createdAt: l.createdAt, updatedAt: l.updatedAt,
  };
}

npcLotesRouter.post("/lotes", requirePapel("mestre"), async (req, res) => {
  const body = criarSchema.safeParse(req.body);
  if (!body.success) { erroHttp(res, 400, "Dados inválidos"); return; }
  const r = await criarLote(campanhaId(req), usuarioId(req), body.data);
  if (!r.ok) {
    // Teto de população (TG 7271543397): 409 com {teto, populacaoAtual}
    if (r.codigo === "populacao_teto") {
      const extra = r as { teto?: number; populacaoAtual?: number };
      res.status(409).json({ erro: "populacao_teto", teto: extra.teto ?? null, populacaoAtual: extra.populacaoAtual ?? null });
      return;
    }
    const status = ["request_id_invalido", "quantidade_invalida", "perfil_desconhecido",
      "perfil_version_incompativel", "escopo_nao_suportado", "territorio_invalido",
      "bloco_tamanho_invalido", "ficha_indisponivel", "perfil_incompativel",
      "regras_indisponiveis", "diretorio_padrao_invalido"].includes(r.codigo) ? 400 : 500;
    erroHttp(res, status, r.codigo); return;
  }
  res.status(r.valor.replay ? 200 : 201).json({ lote: loteJson(r.valor.lote), replay: r.valor.replay, previa: r.valor.previa });
});

npcLotesRouter.get("/lotes", requirePapel("mestre"), async (req, res) => {
  const lotes = await listarLotes(campanhaId(req));
  res.json({ lotes: lotes.map(loteJson) });
});

npcLotesRouter.get("/lotes/:loteId", requirePapel("mestre"), async (req, res) => {
  const lote = await obterLote(campanhaId(req), req.params.loteId);
  if (!lote) { erroHttp(res, 404, "Lote não encontrado"); return; }
  const itens = await db.select({
    statusItem: npcLoteItens.statusItem,
    n: sql<number>`count(*)`,
  }).from(npcLoteItens)
    .where(eq(npcLoteItens.loteId, lote.id))
    .groupBy(npcLoteItens.statusItem);
  res.json({ lote: loteJson(lote), itens: itens.map((i) => ({ status: i.statusItem, total: Number(i.n) })) });
});

npcLotesRouter.post("/lotes/:loteId/commit", requirePapel("mestre"), async (req, res) => {
  const body = commitSchema.safeParse(req.body ?? {});
  if (!body.success) { erroHttp(res, 400, "Dados inválidos"); return; }
  const r = await commitarLote(campanhaId(req), req.params.loteId, body.data.limiteBlocos, usuarioId(req));
  if (!r.ok) {
    if (r.codigo === "lote_inexistente") { erroHttp(res, 404, "Lote não encontrado"); return; }
    if (r.codigo === "transicao_invalida" || r.codigo === "commit_em_andamento" || r.codigo === "regras_alteradas") { erroHttp(res, 409, r.codigo); return; }
    // Teto de população (TG 7271543397): lote 'pausado' + motivo no corpo
    if (r.codigo === "populacao_teto") {
      res.status(409).json({ erro: "populacao_teto", teto: r.teto ?? null, populacaoAtual: r.populacaoAtual ?? null });
      return;
    }
    if (r.codigo === "perfil_incompativel" || r.codigo === "ficha_indisponivel" || r.codigo === "sem_membership" || r.codigo === "limite_blocos_invalido") { erroHttp(res, 400, r.codigo); return; }
    erroHttp(res, 500, r.codigo); return;
  }
  res.json({ lote: loteJson(r.valor.lote), concluido: r.valor.concluido, pausado: r.valor.pausado });
});

npcLotesRouter.post("/lotes/:loteId/cancelar", requirePapel("mestre"), async (req, res) => {
  const r = await cancelarLote(campanhaId(req), req.params.loteId);
  if (!r.ok) {
    if (r.codigo === "lote_inexistente") { erroHttp(res, 404, "Lote não encontrado"); return; }
    erroHttp(res, 409, r.codigo); return;
  }
  res.json({ lote: loteJson(r.valor.lote) });
});

// ---------- N1 (#286, contrato TG 7390226907): habitante + níveis ----------
// GET /npc/:npcId — projeção fail-closed por nível_detalhe.
//   mestre: ficha integral + nível (mesma visão de /personagens).
//   jogador/espectador: SOMENTE se npcExpostoPublicamente (isNpc +
//   aprovada/reaberta + __npcVisivel.visivel) — caso contrário 404
//   (não revela existência). data sai projetada pelo nível.
// POST /npc/:npcId/detalhe — transição de nível, mestre-only,
//   auditada (audit_logs 'npc.detalhe' + evento civil restrito).
//   Mesmo nível = no-op idempotente; rebaixamento exige motivo;
//   'atuante' exige ficha completa (mesmos gates de aprovação).

const detalheSchema = z.object({
  nivel: z.enum(NIVEIS_DETALHE),
  motivo: z.string().trim().min(1).max(500).optional(),
}).strict();

const tierSchema = z.object({
  // DEUS é reservado ao fluxo canônico de Cain; promoção genérica é proibida.
  tier: z.enum(["comum", "boss", "mvp"]),
  motivo: z.string().trim().min(1).max(500),
}).strict();

async function carregarNpc(campaignId: string, npcId: string) {
  const [p] = await db.select().from(characters)
    .where(eq(characters.id, npcId)).limit(1);
  return p && p.campaignId === campaignId ? p : null;
}

npcLotesRouter.get("/:npcId", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const p = await carregarNpc(campanhaId(req), req.params.npcId);
  if (!p || p.isNpc !== true) { erroHttp(res, 404, "Habitante não encontrado"); return; }
  const ehMestre = req.membership!.role === "mestre";
  if (!ehMestre && !npcExpostoPublicamente(p)) { erroHttp(res, 404, "Habitante não encontrado"); return; }
  const ficha = estruturaDoPersonagemNaTx(db, p.templateVersionId);
  const nivel = nivelDetalheDe(p.data);
  if (ehMestre) {
    const dados = p.data && typeof p.data === "object" && !Array.isArray(p.data)
      ? p.data as Record<string, unknown> : {};
    // Histórico limitado e isolado por campanha + personagem. Somente
    // o Mestre recebe os eventos internos; a projeção de jogador nunca
    // contém atividade, vínculo empregatício ou local não percebido.
    const historicoAtividades = await db.select({
      detail: auditLogs.detail,
      registradoEm: auditLogs.createdAt,
    }).from(auditLogs).where(and(
      eq(auditLogs.campaignId, campanhaId(req)),
      eq(auditLogs.action, "npc.atividade"),
      sql`json_extract(${auditLogs.detail}, '$.npcId') = ${p.id}`,
    )).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(30).all();

    res.json({
      ...npcDetalheJson(p, ficha?.camposIds ?? null),
      nivelDetalhe: nivel,
      data: p.data,
      atividadeAtual: dados.__simulacao ?? null,
      historicoAtividades,
    });
    return;
  }
  const projecao = npcDetalheJson(p, ficha?.camposIds ?? null);
  const campoNatureza = carregarRegrasSincrono(db, p.campaignId)?.config.sangue?.campoNaturezaId;
  if (campoNatureza) delete projecao.data[campoNatureza];
  res.json(projecao);
});

// PATCH /npc/:npcId/tier — tier de ameaça separado de nivel_detalhe.
npcLotesRouter.patch("/:npcId/tier", requirePapel("mestre"), async (req, res) => {
  const body = tierSchema.safeParse(req.body);
  if (!body.success) { erroHttp(res, 400, "Dados inválidos"); return; }
  try {
    const r = db.transaction((tx) => {
      const [p] = tx.select().from(characters).where(and(
        eq(characters.id, req.params.npcId),
        eq(characters.campaignId, campanhaId(req)),
      )).limit(1).all();
      if (!p || p.isNpc !== true) throw new TierNpcErro(404, "npc_inexistente");
      return transitarTierNpcNaTx(tx, {
        campaignId: campanhaId(req),
        actorId: usuarioId(req),
        personagem: p,
        tier: body.data.tier,
        motivo: body.data.motivo,
      });
    });
    const ficha = estruturaDoPersonagemNaTx(db, r.personagem.templateVersionId);
    res.json({
      ...npcDetalheJson(r.personagem, ficha?.camposIds ?? null),
      de: r.de, para: r.para, inalterado: r.inalterado,
    });
  } catch (e) {
    if (e instanceof TierNpcErro) { erroHttp(res, e.status, e.codigo); return; }
    throw e;
  }
});

npcLotesRouter.post("/:npcId/detalhe", requirePapel("mestre"), async (req, res) => {
  const body = detalheSchema.safeParse(req.body);
  if (!body.success) { erroHttp(res, 400, "Dados inválidos"); return; }
  const p = await carregarNpc(campanhaId(req), req.params.npcId);
  if (!p || p.isNpc !== true) { erroHttp(res, 404, "Habitante não encontrado"); return; }
  try {
    const r = await db.transaction((tx) => transitarNivelDetalheNaTx(tx, {
      campaignId: campanhaId(req), actorId: usuarioId(req),
      personagem: p, nivel: body.data.nivel, motivo: body.data.motivo,
    }));
    const ficha = estruturaDoPersonagemNaTx(db, r.personagem.templateVersionId);
    res.json({ ...npcDetalheJson(r.personagem, ficha?.camposIds ?? null), de: r.de, para: r.para, inalterado: r.inalterado });
  } catch (e) {
    if (e instanceof DetalheErro) { erroHttp(res, e.status, e.message); return; }
    throw e;
  }
});
