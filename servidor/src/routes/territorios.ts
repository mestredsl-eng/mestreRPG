// Territórios da campanha (1.1.3 fatia 1, #411): regiões institucionais
// hierárquicas por parentId. Mundo da campanha — escrita só mestre;
// leitura por qualquer membro ativo (diretório).
import { Router, type Request, type Response } from "express";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { characters, publicOrgans, territories } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { orgaoSnapshot, registrarEventoCivil, territorioCreateSchema, territorioPatchSchema, territorioSnapshot } from "../lib/civil-organs.js";

const db = getDb();
export const territoriosRouter = Router({ mergeParams: true });
territoriosRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

// Allowlist pública de chaves de territories.data (adjudicação TG
// 7261846555/7261846779, Dono 7261812009): deny-by-default — `data` é
// nota de bastidor do mestre e NUNCA sai para não-mestre. Ampliar o
// catálogo exige adjudicação (zoneamento/urbanismo seguem fora: texto
// livre de planejamento sem consumidor público hoje).
const TERRITORIO_DATA_PUBLICO: ReadonlySet<string> = new Set([]);

/** Projeção pública do território — serialização ÚNICA para não-mestre
 *  (invariante TG: nenhuma rota paralela monta território público).
 *  {id,parentId,nome,slug,tipo}; `data` só aparece com chaves
 *  explicitamente allowlisted (hoje nenhuma → chave ausente). */
function territorioPublico(t: typeof territories.$inferSelect) {
  const dados = (t.data ?? {}) as Record<string, unknown>;
  const dataPublico: Record<string, unknown> = {};
  for (const k of TERRITORIO_DATA_PUBLICO) {
    if (k in dados) dataPublico[k] = dados[k];
  }
  const out: Record<string, unknown> = {
    id: t.id, parentId: t.parentId, nome: t.nome, slug: t.slug, tipo: t.tipo,
  };
  if (Object.keys(dataPublico).length > 0) out.data = dataPublico;
  return out;
}

territoriosRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const parentId = typeof req.query.parentId === "string" ? req.query.parentId : undefined;
  // P2 (auditoria SELECT *): a árvore é renderizada inteira pela UI —
  // teto defensivo 500 (configuração patológica acima disso) + ordem
  // determinística por nome para paginação futura estável.
  const rows = db.select().from(territories)
    .where(eq(territories.campaignId, cid))
    .orderBy(asc(territories.nome), asc(territories.id))
    .limit(500)
    .all();
  // parentId filtra filhos diretos; ausente = lista plana completa
  const filtrado = parentId === undefined ? rows : rows.filter((r) => r.parentId === parentId);
  const mestre = isMestre(req);
  res.json({ territorios: mestre ? filtrado : filtrado.map(territorioPublico) });
});

territoriosRouter.post("/", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = territorioCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  const id = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      if (b.data.parentId) {
        const [pai] = tx.select({ id: territories.id }).from(territories)
          .where(and(eq(territories.id, b.data.parentId!), eq(territories.campaignId, cid)))
          .limit(1).all();
        if (!pai) throw Object.assign(new Error("pai_inexistente"), { status: 404 });
        // ciclo: o novo território ainda não existe — parent nunca pode
        // ser ele mesmo; profundidade ilimitada mas sem ciclo possível
        // porque id é novo. Ciclos só viriam de PATCH — ver abaixo.
      }
      tx.insert(territories).values({
        id, campaignId: cid, parentId: b.data.parentId ?? null,
        nome: b.data.nome, slug: b.data.slug, tipo: b.data.tipo ?? null,
        data: b.data.data ?? {}, createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "territorio.criar", entidade: "territory", entidadeId: id,
        depois: territorioSnapshot({
          nome: b.data.nome, slug: b.data.slug, parentId: b.data.parentId ?? null,
          tipo: b.data.tipo ?? null, data: b.data.data ?? {},
        }),
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "territorio_pai_inexistente");
    if (String((e as Error).message).includes("territories_campaign_slug_idx") ||
        String((e as Error).message).includes("UNIQUE")) {
      return erro(res, 409, "slug_duplicado");
    }
    throw e;
  }
  res.status(201).json({ territorio: { id } });
});

territoriosRouter.patch("/:id", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = territorioPatchSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  try {
    db.transaction((tx) => {
      const [atual] = tx.select().from(territories)
        .where(and(eq(territories.id, req.params.id), eq(territories.campaignId, cid)))
        .limit(1).all();
      if (!atual) throw Object.assign(new Error("inexistente"), { status: 404 });
      if (b.data.parentId) {
        // ciclo: novo pai não pode ser o próprio território nem
        // descendente dele — sobe a cadeia de parents.
        let cursor: string | null = b.data.parentId;
        const visitados = new Set<string>([atual.id]);
        while (cursor) {
          if (visitados.has(cursor)) throw Object.assign(new Error("ciclo"), { status: 400 });
          visitados.add(cursor);
          const [p] = tx.select({ parentId: territories.parentId }).from(territories)
            .where(and(eq(territories.id, cursor), eq(territories.campaignId, cid)))
            .limit(1).all();
          if (!p) throw Object.assign(new Error("pai_inexistente"), { status: 404 });
          cursor = p.parentId;
        }
      }
      const estadoNovo = {
        ...atual,
        nome: b.data.nome ?? atual.nome,
        parentId: b.data.parentId === undefined ? atual.parentId : b.data.parentId,
        tipo: b.data.tipo === undefined ? atual.tipo : b.data.tipo,
        data: b.data.data ?? atual.data,
      };
      tx.update(territories).set({
        nome: estadoNovo.nome, parentId: estadoNovo.parentId,
        tipo: estadoNovo.tipo, data: estadoNovo.data, updatedAt: agora,
      }).where(eq(territories.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "territorio.alterar", entidade: "territory", entidadeId: atual.id,
        // P2: snapshot completo — inclui data (zoneamento/urbanismo).
        antes: territorioSnapshot(atual), depois: territorioSnapshot(estadoNovo),
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "territorio_inexistente");
    if (s === 400) return erro(res, 400, "ciclo_hierarquia");
    throw e;
  }
  res.json({ ok: true });
});

/** DELETE /territorios/:id (mestre, F4 #411): exclusão auditada.
 *  FKs adjudicadas resolvem os efeitos (filhos perdem parentId e
 *  órgãos perdem territoryId via onDelete set null) — e a adjudicação
 *  TG 7269128655 exige TRILHA EXPLÍCITA por efeito colateral, tudo na
 *  mesma tx: `territorio.excluir` do nó (com contadores + NPCs de
 *  origem), `territorio.rebaixar` por filho direto e
 *  `orgao.perder_sede` por órgão. Netos não são tocados. `characters.
 *  data` NUNCA é mutado — `__npc.territorioId` é fato de origem do
 *  lote, referência histórica que permanece (auditada via npcsOrigem). */
territoriosRouter.delete("/:id", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  try {
    db.transaction((tx) => {
      const [atual] = tx.select().from(territories)
        .where(and(eq(territories.id, req.params.id), eq(territories.campaignId, cid)))
        .limit(1).all();
      if (!atual) throw Object.assign(new Error("inexistente"), { status: 404 });

      // Dependentes capturados ANTES do delete — o set null das FKs
      // resolve a mutação; os eventos abaixo registram cada efeito.
      const filhos = tx.select().from(territories)
        .where(and(eq(territories.campaignId, cid), eq(territories.parentId, atual.id)))
        .all();
      const orgaos = tx.select().from(publicOrgans)
        .where(and(eq(publicOrgans.campaignId, cid), eq(publicOrgans.territoryId, atual.id)))
        .all();
      // NPCs de lote com origem neste território — referência histórica
      // preservada; a perda de lastro fica auditada (teto defensivo
      // 10k com flag, TG 7269128655).
      const npcsRows = tx.select({ id: characters.id }).from(characters)
        .where(and(
          eq(characters.campaignId, cid),
          sql`json_extract(${characters.data}, '$.__npc.territorioId') = ${atual.id}`,
        ))
        .limit(10001).all();
      const npcsOrigem = {
        count: Math.min(npcsRows.length, 10000),
        ids: npcsRows.slice(0, 10000).map((r) => r.id),
        truncado: npcsRows.length > 10000,
      };

      tx.delete(territories).where(eq(territories.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "territorio.excluir", entidade: "territory", entidadeId: atual.id,
        antes: territorioSnapshot(atual),
        depois: {
          filhosRebaixados: filhos.length,
          orgaosSemSede: orgaos.length,
          npcsOrigem,
        },
      });
      for (const filho of filhos) {
        registrarEventoCivil(tx, {
          campaignId: cid, atorId: req.usuario!.id,
          acao: "territorio.rebaixar", entidade: "territory", entidadeId: filho.id,
          antes: territorioSnapshot(filho),
          depois: {
            ...territorioSnapshot({ ...filho, parentId: null }),
            motivo: "territorio_pai_excluido",
            paiExcluidoId: atual.id,
          },
        });
      }
      for (const orgao of orgaos) {
        registrarEventoCivil(tx, {
          campaignId: cid, atorId: req.usuario!.id,
          organId: orgao.id,
          acao: "orgao.perder_sede", entidade: "public_organ", entidadeId: orgao.id,
          antes: orgaoSnapshot(orgao),
          depois: {
            ...orgaoSnapshot({ ...orgao, territoryId: null }),
            motivo: "territorio_sede_excluido",
          },
        });
      }
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "territorio_inexistente");
    throw e;
  }
  res.json({ ok: true });
});
