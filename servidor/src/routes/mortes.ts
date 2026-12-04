// Contadores de mortes H/MH/V/L — rotas de correção (v1.1.4,
// contrato docs/CONTRATO-CONTADORES-MORTES.md).
//
// Ocorrências são criadas automaticamente pelo caminho de morte
// (avaliarMorte + registrarOcorrenciaMorteNaTx). Aqui só existem as
// correções auditadas do mestre: atribuir/incluir novo algoz,
// inocentar, anular (falsa morte) e confirmar espécie. Não há endpoint
// de "editar contador" — os contadores são derivados das ocorrências
// (proibição de edição manual é estrutural, §2.1.4/§4.3).
//
// Visibilidade: detalhes das ocorrências (vítima, causa, lista de
// atribuídos) são informação narrativa sensível — mestre-only. Os
// contadores agregados aparecem na ficha pública via personagemPublico.

import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { characters, deathOccurrences } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { emitirCampanha } from "../lib/io.js";
import {
  atribuirMorteNaTx, contadoresMortesLote, definirEspecieMorteNaTx,
  inocentarMorteNaTx, anularMorteNaTx, ocorrenciaMortePorId,
  type CategoriaMorte,
} from "../lib/mortes.js";

const db = getDb();
export const mortesRouter = Router({ mergeParams: true });
mortesRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

const atribuirSchema = z.object({
  characterId: z.string().trim().min(1).max(80),
  papel: z.enum(["responsavel", "suspeito"]).optional(),
}).strict();
const inocentarSchema = z.object({ characterId: z.string().trim().min(1).max(80) }).strict();
const anularSchema = z.object({ motivo: z.string().trim().max(300).optional() }).strict();
const especieSchema = z.object({
  especieRotulo: z.string().trim().max(120).nullable().optional(),
  categoria: z.enum(["H", "MH", "V", "L"]).nullable(),
}).strict();

function personagemNaCampanha(characterId: string, campaignId: string) {
  const [c] = db.select({ id: characters.id, name: characters.name })
    .from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId)))
    .limit(1).all();
  return c ?? null;
}

/** Projeta a ocorrência para resposta — nomes resolvidos, JSON cru não vaza. */
function projetar(dbLike: typeof db, campaignId: string, rows: (typeof deathOccurrences.$inferSelect)[]) {
  const ids = [...new Set(rows.flatMap((o) => [
    o.victimCharacterId,
    ...((Array.isArray(o.atribuidosJson) ? o.atribuidosJson : []) as { characterId: string }[]).map((a) => a.characterId),
  ]))];
  const nomes = new Map<string, string>();
  if (ids.length) {
    for (const c of dbLike.select({ id: characters.id, name: characters.name }).from(characters)
      .where(and(eq(characters.campaignId, campaignId), inArray(characters.id, ids))).all()) {
      nomes.set(c.id, c.name);
    }
  }
  return rows.map((o) => ({
    id: o.id,
    vitimaId: o.victimCharacterId,
    vitimaNome: nomes.get(o.victimCharacterId) ?? null,
    morteEm: o.morteEm,
    especieRotulo: o.especieRotulo,
    categoria: o.categoria,
    causa: o.causa,
    estado: o.estado,
    atribuidos: ((Array.isArray(o.atribuidosJson) ? o.atribuidosJson : []) as {
      characterId: string; papel: string; estado: string; em: string;
    }[]).map((a) => ({ ...a, nome: nomes.get(a.characterId) ?? null })),
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  }));
}

/** GET /api/campaigns/:campaignId/mortes — ocorrências (mestre). */
mortesRouter.get("/", requirePapel("mestre"), (req, res) => {
  const rows = db.select().from(deathOccurrences)
    .where(eq(deathOccurrences.campaignId, cid(req)))
    .orderBy(deathOccurrences.morteEm).all()
    .slice(-200).reverse();
  res.json({ ok: true, ocorrencias: projetar(db, cid(req), rows) });
});

/** GET /api/campaigns/:campaignId/mortes/contadores — mapa
 *  characterId→{H,MH,V,L} para listagens do mestre. */
mortesRouter.get("/contadores", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const chars = db.select({ id: characters.id }).from(characters)
    .where(eq(characters.campaignId, campaignId)).all().map((c) => c.id);
  const mapa = Object.fromEntries(contadoresMortesLote(db, campaignId, chars));
  res.json({ ok: true, contadores: mapa });
});

/** POST /:id/atribuir — inclui novo algoz/suspeito na ocorrência
 *  (2.3.2: novas evidências podem incluir novo responsável). */
mortesRouter.post("/:id/atribuir", requirePapel("mestre"), (req, res) => {
  const body = atribuirSchema.safeParse(req.body ?? {});
  if (!body.success) { erro(res, 400, "Dados inválidos"); return; }
  const campaignId = cid(req);
  if (!personagemNaCampanha(body.data.characterId, campaignId)) {
    erro(res, 400, "Personagem inexistente nesta campanha"); return;
  }
  let falha: string | null = null;
  let mudou = false;
  db.transaction((tx) => {
    const o = ocorrenciaMortePorId(tx, campaignId, req.params.id);
    if (!o) { falha = "não encontrada"; return; }
    const r = atribuirMorteNaTx(tx, o, body.data.characterId, req.usuario!.id, body.data.papel ?? "suspeito");
    if (!r.ok) { falha = r.erro; return; }
    mudou = r.mudou;
  });
  if (falha) { erro(res, falha === "não encontrada" ? 404 : 409, falha); return; }
  if (mudou) emitirCampanha(campaignId, "personagens:atualizados", { characterId: body.data.characterId });
  res.json({ ok: true });
});

/** POST /:id/inocentar — retira o efeito daquela atribuição (2.3.1). */
mortesRouter.post("/:id/inocentar", requirePapel("mestre"), (req, res) => {
  const body = inocentarSchema.safeParse(req.body ?? {});
  if (!body.success) { erro(res, 400, "Dados inválidos"); return; }
  const campaignId = cid(req);
  let falha: string | null = null;
  let mudou = false;
  db.transaction((tx) => {
    const o = ocorrenciaMortePorId(tx, campaignId, req.params.id);
    if (!o) { falha = "não encontrada"; return; }
    const r = inocentarMorteNaTx(tx, o, body.data.characterId, req.usuario!.id);
    if (!r.ok) { falha = r.erro; return; }
    mudou = r.mudou;
  });
  if (falha) { erro(res, falha === "não encontrada" ? 404 : 409, falha); return; }
  if (mudou) emitirCampanha(campaignId, "personagens:atualizados", { characterId: body.data.characterId });
  res.json({ ok: true });
});

/** POST /:id/anular — falsa morte: nenhum contador dela vale (2.3.3). */
mortesRouter.post("/:id/anular", requirePapel("mestre"), (req, res) => {
  const body = anularSchema.safeParse(req.body ?? {});
  if (!body.success) { erro(res, 400, "Dados inválidos"); return; }
  const campaignId = cid(req);
  let falha: string | null = null;
  let afetados: string[] = [];
  db.transaction((tx) => {
    const o = ocorrenciaMortePorId(tx, campaignId, req.params.id);
    if (!o) { falha = "não encontrada"; return; }
    const r = anularMorteNaTx(tx, o, req.usuario!.id, body.data.motivo ?? null);
    if (!r.mudou) return;
    afetados = ((Array.isArray(o.atribuidosJson) ? o.atribuidosJson : []) as { characterId: string; estado: string }[])
      .filter((a) => a.estado === "ativo").map((a) => a.characterId);
  });
  if (falha) { erro(res, 404, falha); return; }
  for (const characterId of new Set(afetados)) {
    emitirCampanha(campaignId, "personagens:atualizados", { characterId });
  }
  res.json({ ok: true });
});

/** POST /:id/especie — confirma/corrige a categoria da vítima
 *  (desconhecida → confirmada passa a contar; correção retroativa
 *  recalcula todos os atribulados, como manda o contrato). */
mortesRouter.post("/:id/especie", requirePapel("mestre"), (req, res) => {
  const body = especieSchema.safeParse(req.body ?? {});
  if (!body.success) { erro(res, 400, "Dados inválidos"); return; }
  const campaignId = cid(req);
  const categoria = (body.data.categoria ?? null) as CategoriaMorte | null;
  let falha: string | null = null;
  let afetados: string[] = [];
  db.transaction((tx) => {
    const o = ocorrenciaMortePorId(tx, campaignId, req.params.id);
    if (!o) { falha = "não encontrada"; return; }
    const rotulo = body.data.especieRotulo !== undefined
      ? (body.data.especieRotulo?.trim() || null)
      : o.especieRotulo;
    const r = definirEspecieMorteNaTx(tx, o, rotulo, categoria, req.usuario!.id);
    if (!r.mudou) return;
    afetados = ((Array.isArray(o.atribuidosJson) ? o.atribuidosJson : []) as { characterId: string; estado: string }[])
      .filter((a) => a.estado === "ativo").map((a) => a.characterId);
  });
  if (falha) { erro(res, 404, falha); return; }
  for (const characterId of new Set(afetados)) {
    emitirCampanha(campaignId, "personagens:atualizados", { characterId });
  }
  res.json({ ok: true });
});
