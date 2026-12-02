// Catálogo tipado de lugares (#286 A1, contrato TG 7336686931):
// place_types é seed GLOBAL (não campaign-scoped) — referência
// taxonômica compartilhada. Leitura autenticada; tipos ativo=0 são
// resolvíveis por id (rastreabilidade) mas fora da listagem padrão.
import { Router, type Request, type Response } from "express";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { placeTypes } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapelAuth, type PapelCampanha } from "../lib/permissoes.js";

const db = getDb();

const listarSchema = z.object({
  categoria: z.string().max(60).optional(),
  incluirInativos: z.enum(["true", "1"]).optional(),
});

async function listar(req: Request, res: Response) {
  const q = listarSchema.safeParse(req.query ?? {});
  if (!q.success) { res.status(400).json({ erro: "dados_invalidos" }); return; }
  const conds = [];
  if (q.data.categoria) conds.push(eq(placeTypes.categoria, q.data.categoria));
  if (!q.data.incluirInativos) conds.push(eq(placeTypes.ativo, true));
  const tipos = await db.select().from(placeTypes)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(placeTypes.categoria), asc(placeTypes.nome)).all();
  res.json({ tipos });
}

async function porId(req: Request, res: Response) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(404).json({ erro: "tipo_inexistente" }); return; }
  const tipo = await db.select().from(placeTypes).where(eq(placeTypes.id, id)).get();
  if (!tipo) { res.status(404).json({ erro: "tipo_inexistente" }); return; }
  res.json({ tipo });
}

/** Montagem global /api/place-types — qualquer conta autenticada lê. */
export const placeTypesRouter = Router();
placeTypesRouter.use(requireAuth);
placeTypesRouter.get("/", listar);
placeTypesRouter.get("/:id", porId);

/** Fallback /api/campaigns/:campaignId/place-types — exige papel na campanha. */
export function placeTypesCampanhaRouter(papeis: PapelCampanha[]) {
  const r = Router({ mergeParams: true });
  r.use(requirePapelAuth(...papeis));
  r.get("/", listar);
  r.get("/:id", porId);
  return r;
}

/** Validação de referência place_type_id: existe no catálogo global —
 *  ativo ou inativo (inativo é resolvível por id, contrato §aceite 3). */
export async function placeTypeExiste(id: number | null | undefined): Promise<boolean> {
  if (id == null) return true;
  const row = await db.select({ id: placeTypes.id }).from(placeTypes).where(eq(placeTypes.id, id)).get();
  return !!row;
}
