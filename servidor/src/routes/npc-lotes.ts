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
import { npcLoteItens } from "../db/schema.js";
import { requirePapel } from "../lib/permissoes.js";
import { eq, sql } from "drizzle-orm";
import { cancelarLote, commitarLote, criarLote, listarLotes, obterLote, type LoteSerializado } from "../lib/npc-lotes.js";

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
