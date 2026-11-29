// Órgãos públicos campanhados (1.1.3 fatia 1, #411): prefeitura,
// polícia, justiça etc. Diretório legível por qualquer membro ativo;
// escrita só mestre. Vínculos em org_members — membershipId NULL =
// NPC do órgão; sucessão fecha mandato anterior e abre novo na mesma
// tx com 2 eventos (orgao.exonerar + orgao.sucessao).
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  characters, memberships, orgMembers, publicOrgans, territories,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import {
  CARGOS_RESERVADOS, membroCreateSchema, orgaoCreateSchema, orgaoPatchSchema,
  registrarEventoCivil, sucessaoSchema,
} from "../lib/civil-organs.js";

const db = getDb();
export const orgaosRouter = Router({ mergeParams: true });
orgaosRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type OrgaoRow = typeof publicOrgans.$inferSelect;
type MembroRow = ReturnType<typeof membrosAtivos>[number];

// F3 (adjudicação TG #411): diretório público ≠ payload integral.
// `data` é configuração institucional do mestre — só ele recebe;
// membershipId vincula cargo público → conta de usuário — nunca sai.
function orgaoPublico(o: OrgaoRow) {
  return {
    id: o.id, nome: o.nome, sigla: o.sigla, tipo: o.tipo,
    territoryId: o.territoryId, status: o.status,
  };
}
function membroPublico(m: MembroRow) {
  return {
    characterId: m.characterId, cargo: m.cargo, inicio: m.inicio,
    status: m.status, nome: m.nome, isNpc: m.isNpc,
  };
}

/** Histórico do órgão: mestre sempre; não-mestre só com vínculo ativo
 *  (mesma regra do GET /civil/eventos?organId=). Usado para o flag
 *  `podeVerHistorico` do detalhe — a rota de eventos revalida sozinha. */
function podeVerHistoricoDoOrgao(cid: string, organId: string, userId: string): boolean {
  const [v] = db.select({ id: orgMembers.id }).from(orgMembers)
    .innerJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(orgMembers.campaignId, cid), eq(orgMembers.organId, organId),
      eq(orgMembers.status, "ativo"), eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    )).limit(1).all();
  return !!v;
}

function orgaoDaCampanha(cid: string, id: string) {
  const [o] = db.select().from(publicOrgans)
    .where(and(eq(publicOrgans.id, id), eq(publicOrgans.campaignId, cid)))
    .limit(1).all();
  return o ?? null;
}

function membrosAtivos(organId: string) {
  return db.select({
    id: orgMembers.id, characterId: orgMembers.characterId,
    membershipId: orgMembers.membershipId, cargo: orgMembers.cargo,
    inicio: orgMembers.inicio, status: orgMembers.status,
    nome: characters.name, isNpc: characters.isNpc,
  }).from(orgMembers)
    .innerJoin(characters, eq(orgMembers.characterId, characters.id))
    .where(and(eq(orgMembers.organId, organId), eq(orgMembers.status, "ativo")))
    .all();
}

// ---------- Diretório (leitura pública da campanha) ----------

/** GET /orgaos — filtros territoryId/tipo/q; ordenado por nome. */
orgaosRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const { territoryId, tipo, q } = req.query as Record<string, string | undefined>;
  let rows = db.select().from(publicOrgans)
    .where(and(
      eq(publicOrgans.campaignId, cid),
      territoryId ? eq(publicOrgans.territoryId, territoryId) : undefined,
      tipo ? eq(publicOrgans.tipo, tipo) : undefined,
    ))
    .orderBy(publicOrgans.nome)
    .all();
  if (q) {
    const needle = q.toLowerCase();
    rows = rows.filter((o) =>
      o.nome.toLowerCase().includes(needle) || (o.sigla ?? "").toLowerCase().includes(needle));
  }
  const mestre = isMestre(req);
  res.json({ orgaos: rows.map((o) => (mestre ? o : orgaoPublico(o))) });
});

orgaosRouter.get("/:id", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const o = orgaoDaCampanha(cid, req.params.id);
  if (!o) return erro(res, 404, "orgao_inexistente");
  const mestre = isMestre(req);
  const [territorio] = o.territoryId
    ? db.select({ id: territories.id, nome: territories.nome }).from(territories)
        .where(eq(territories.id, o.territoryId)).limit(1).all()
    : [null];
  const membros = membrosAtivos(o.id);
  res.json({
    orgao: mestre ? o : orgaoPublico(o),
    territorio: territorio ?? null,
    membros: mestre ? membros : membros.map(membroPublico),
    podeVerHistorico: mestre || podeVerHistoricoDoOrgao(cid, o.id, req.usuario!.id),
  });
});

// ---------- Escrita (mestre) ----------

orgaosRouter.post("/", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = orgaoCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  const id = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      if (b.data.territoryId) {
        const [t] = tx.select({ id: territories.id }).from(territories)
          .where(and(eq(territories.id, b.data.territoryId), eq(territories.campaignId, cid)))
          .limit(1).all();
        if (!t) throw Object.assign(new Error("territorio_inexistente"), { status: 404 });
      }
      tx.insert(publicOrgans).values({
        id, campaignId: cid, territoryId: b.data.territoryId ?? null,
        tipo: b.data.tipo, nome: b.data.nome, sigla: b.data.sigla ?? null,
        data: b.data.data ?? {}, status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "orgao.criar", entidade: "public_organ", entidadeId: id,
        depois: { nome: b.data.nome, tipo: b.data.tipo, territoryId: b.data.territoryId ?? null },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "territorio_inexistente");
    throw e;
  }
  res.status(201).json({ orgao: { id } });
});

orgaosRouter.patch("/:id", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = orgaoPatchSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  try {
    db.transaction((tx) => {
      const [atual] = tx.select().from(publicOrgans)
        .where(and(eq(publicOrgans.id, req.params.id), eq(publicOrgans.campaignId, cid)))
        .limit(1).all();
      if (!atual) throw Object.assign(new Error("inexistente"), { status: 404 });
      if (b.data.territoryId) {
        const [t] = tx.select({ id: territories.id }).from(territories)
          .where(and(eq(territories.id, b.data.territoryId), eq(territories.campaignId, cid)))
          .limit(1).all();
        if (!t) throw Object.assign(new Error("territorio_inexistente"), { status: 404 });
      }
      const depois = {
        nome: b.data.nome ?? atual.nome,
        tipo: b.data.tipo ?? atual.tipo,
        sigla: b.data.sigla === undefined ? atual.sigla : b.data.sigla,
        territoryId: b.data.territoryId === undefined ? atual.territoryId : b.data.territoryId,
        data: b.data.data ?? atual.data,
      };
      tx.update(publicOrgans).set({ ...depois, updatedAt: agora })
        .where(eq(publicOrgans.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "orgao.alterar", entidade: "public_organ", entidadeId: atual.id,
        antes: { nome: atual.nome, tipo: atual.tipo, territoryId: atual.territoryId },
        depois,
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "orgao_ou_territorio_inexistente");
    throw e;
  }
  res.json({ ok: true });
});

// ---------- Membros / ocupação ----------

/** POST /orgaos/:id/membros — nomear ocupante. Cargo comum ocupado →
 *  409 (use /sucessao para troca atômica); 'vice'/'substituto' podem
 *  coexistir. membershipId NULL = NPC puro. */
orgaosRouter.post("/:id/membros", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = membroCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const [orgao] = db.select({ id: publicOrgans.id }).from(publicOrgans)
    .where(and(eq(publicOrgans.id, req.params.id), eq(publicOrgans.campaignId, cid)))
    .limit(1).all();
  if (!orgao) return erro(res, 404, "orgao_inexistente");
  const [char] = db.select({ id: characters.id, status: characters.status }).from(characters)
    .where(and(eq(characters.id, b.data.characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!char || char.status === "arquivado") return erro(res, 404, "personagem_inexistente");
  if (b.data.membershipId) {
    const [mem] = db.select({ id: memberships.id }).from(memberships)
      .where(and(eq(memberships.id, b.data.membershipId), eq(memberships.campaignId, cid),
        eq(memberships.status, "ativo"))).limit(1).all();
    if (!mem) return erro(res, 404, "membership_inexistente");
  }
  const agora = new Date();
  const id = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      // re-check dentro da tx (índice parcial é a última linha):
      // cargo comum → um ativo por órgão; reservados podem repetir
      if (!CARGOS_RESERVADOS.has(b.data.cargo)) {
        const [ocupado] = tx.select({ id: orgMembers.id }).from(orgMembers)
          .where(and(
            eq(orgMembers.organId, orgao.id), eq(orgMembers.cargo, b.data.cargo),
            eq(orgMembers.status, "ativo"),
          )).limit(1).all();
        if (ocupado) throw Object.assign(new Error("cargo_ocupado"), { status: 409 });
      }
      const [pessoaJa] = tx.select({ id: orgMembers.id }).from(orgMembers)
        .where(and(eq(orgMembers.organId, orgao.id), eq(orgMembers.characterId, b.data.characterId),
          eq(orgMembers.status, "ativo"))).limit(1).all();
      if (pessoaJa) throw Object.assign(new Error("pessoa_ja_no_orgao"), { status: 409 });
      tx.insert(orgMembers).values({
        id, campaignId: cid, organId: orgao.id, characterId: b.data.characterId,
        membershipId: b.data.membershipId ?? null, cargo: b.data.cargo,
        inicio: new Date(b.data.inicio ?? agora.getTime()), fim: null,
        status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: b.data.characterId,
        organId: orgao.id, acao: "orgao.nomear", entidade: "org_member", entidadeId: id,
        depois: { cargo: b.data.cargo, membershipId: b.data.membershipId ?? null },
        // Ato institucional público que nomeia o próprio NPC — evidência
        // de exposição legítima (TG 7259841438 §2).
        memoria: { evidencia: "exposicao_publica" },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 409) return erro(res, 409, String((e as Error).message));
    if (String((e as Error).message).includes("UNIQUE")) {
      return erro(res, 409, "vinculo_duplicado");
    }
    throw e;
  }
  res.status(201).json({ membro: { id } });
});

/** POST /orgaos/:id/sucessao — troca atômica: fecha o mandato ativo do
 *  cargo (fim=agora, status='exonerado') e abre o novo na MESMA tx;
 *  2 eventos civis. Cargo reservado não precisa de ocupante prévio. */
orgaosRouter.post("/:id/sucessao", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = sucessaoSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const [orgao] = db.select({ id: publicOrgans.id }).from(publicOrgans)
    .where(and(eq(publicOrgans.id, req.params.id), eq(publicOrgans.campaignId, cid)))
    .limit(1).all();
  if (!orgao) return erro(res, 404, "orgao_inexistente");
  const [char] = db.select({ id: characters.id, status: characters.status }).from(characters)
    .where(and(eq(characters.id, b.data.characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!char || char.status === "arquivado") return erro(res, 404, "personagem_inexistente");
  if (b.data.membershipId) {
    const [mem] = db.select({ id: memberships.id }).from(memberships)
      .where(and(eq(memberships.id, b.data.membershipId), eq(memberships.campaignId, cid),
        eq(memberships.status, "ativo"))).limit(1).all();
    if (!mem) return erro(res, 404, "membership_inexistente");
  }
  const agora = new Date();
  const novoId = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      // ocupante atual do cargo (se houver e não for cargo reservado)
      const [atual] = tx.select().from(orgMembers)
        .where(and(
          eq(orgMembers.organId, orgao.id), eq(orgMembers.cargo, b.data.cargo),
          eq(orgMembers.status, "ativo"),
        )).limit(1).all();
      if (atual) {
        tx.update(orgMembers).set({
          fim: agora, status: "exonerado", updatedAt: agora,
        }).where(eq(orgMembers.id, atual.id)).run();
        registrarEventoCivil(tx, {
          campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
          organId: orgao.id, acao: "orgao.exonerar", entidade: "org_member",
          entidadeId: atual.id,
          antes: { cargo: atual.cargo, status: "ativo" },
          depois: { cargo: atual.cargo, status: "exonerado", motivo: b.data.motivo ?? null },
          memoria: { evidencia: "exposicao_publica" },
        });
      } else if (!CARGOS_RESERVADOS.has(b.data.cargo)) {
        // sucessão sem titular é contraditória para cargo comum
        throw Object.assign(new Error("cargo_vago"), { status: 409 });
      }
      const [pessoaJa] = tx.select({ id: orgMembers.id }).from(orgMembers)
        .where(and(eq(orgMembers.organId, orgao.id), eq(orgMembers.characterId, b.data.characterId),
          eq(orgMembers.status, "ativo"))).limit(1).all();
      if (pessoaJa) throw Object.assign(new Error("pessoa_ja_no_orgao"), { status: 409 });
      tx.insert(orgMembers).values({
        id: novoId, campaignId: cid, organId: orgao.id, characterId: b.data.characterId,
        membershipId: b.data.membershipId ?? null, cargo: b.data.cargo,
        inicio: agora, fim: null, status: "ativo",
        createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: b.data.characterId,
        organId: orgao.id, acao: "orgao.sucessao", entidade: "org_member", entidadeId: novoId,
        depois: { cargo: b.data.cargo, substitui: atual?.id ?? null, motivo: b.data.motivo ?? null },
        memoria: { evidencia: "exposicao_publica" },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 409) return erro(res, 409, String((e as Error).message));
    if (String((e as Error).message).includes("UNIQUE")) {
      return erro(res, 409, "vinculo_duplicado");
    }
    throw e;
  }
  res.status(201).json({ membro: { id: novoId } });
});

/** POST /orgaos/membros/:memberId/exonerar — encerra mandato avulso
 *  (afastado|exonerado via body.status, default exonerado). */
orgaosRouter.post("/membros/:memberId/exonerar", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = z.object({ status: z.enum(["afastado", "exonerado"]).default("exonerado") })
    .safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  try {
    db.transaction((tx) => {
      const [atual] = tx.select().from(orgMembers)
        .where(and(eq(orgMembers.id, req.params.memberId), eq(orgMembers.campaignId, cid)))
        .limit(1).all();
      if (!atual || atual.status !== "ativo") throw Object.assign(new Error("inexistente"), { status: 404 });
      tx.update(orgMembers).set({
        fim: agora, status: b.data.status, updatedAt: agora,
      }).where(eq(orgMembers.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
        organId: atual.organId, acao: "orgao.exonerar", entidade: "org_member",
        entidadeId: atual.id,
        antes: { cargo: atual.cargo, status: "ativo" },
        depois: { cargo: atual.cargo, status: b.data.status },
        memoria: { evidencia: "exposicao_publica" },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "vinculo_inexistente");
    throw e;
  }
  res.json({ ok: true });
});
