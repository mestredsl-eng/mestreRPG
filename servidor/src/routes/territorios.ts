// Territórios da campanha (1.1.3 fatia 1, #411): regiões institucionais
// hierárquicas por parentId. Mundo da campanha — escrita só mestre;
// leitura por qualquer membro ativo (diretório).
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { auditLogs, characters, companies, fiscalTributos, memberships, orgMembers, publicOrgans, territoryUtilities, territories } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { orgaoSnapshot, registrarEventoCivil, territorioCreateSchema, territorioPatchSchema, territorioSnapshot } from "../lib/civil-organs.js";
import { zoneamentoEmDataValido } from "../lib/zoneamento.js";
import { mandatoVigenteSql, mundoAgoraNaTx } from "../lib/relogio-mundo.js";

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
function territorioPublico(t: Pick<typeof territories.$inferSelect, "id" | "parentId" | "nome" | "slug" | "tipo" | "data">) {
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
  const mestre = isMestre(req);
  // A árvore completa ainda é necessária para a UI hierárquica (e para os
  // seletores de pai). Mesmo assim, filtro de filhos diretos vai ao SQLite,
  // antes do teto defensivo; não carregue 500 linhas para depois descartar.
  // Para não-Mestre, nem SELECT *: projeto apenas os campos usados pela
  // árvore pública, sem data/configuração interna do território.
  const filtros = and(
    eq(territories.campaignId, cid),
    parentId !== undefined ? eq(territories.parentId, parentId) : undefined,
  );
  const rows = mestre
    ? db.select().from(territories)
      .where(filtros)
      .orderBy(asc(territories.nome), asc(territories.id))
      .limit(500)
      .all()
    : db.select({
        id: territories.id,
        parentId: territories.parentId,
        nome: territories.nome,
        slug: territories.slug,
        tipo: territories.tipo,
        data: territories.data,
      }).from(territories)
      .where(filtros)
      .orderBy(asc(territories.nome), asc(territories.id))
      .limit(500)
      .all();
  res.json({ territorios: mestre ? rows : rows.map(territorioPublico) });
});

territoriosRouter.post("/", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = territorioCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  // C-Z1 (#411): data.zoneamento é estrutura validada — texto livre
  // legado não é mais aceito na escrita.
  if (!zoneamentoEmDataValido(b.data.data)) return erro(res, 400, "zoneamento_invalido");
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
      // C-Z1: zoneamento declarado na criação também emite o verbo.
      const zona0 = (b.data.data as Record<string, unknown> | undefined)?.zoneamento;
      if (zona0 != null) {
        registrarEventoCivil(tx, {
          campaignId: cid, atorId: req.usuario!.id,
          acao: "territorio.zoneamento", entidade: "territory", entidadeId: id,
          antes: null, depois: { zoneamento: zona0 },
        });
      }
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
  // C-Z1 (#411): data.zoneamento é estrutura validada — texto livre
  // legado não é mais aceito na escrita.
  if (!zoneamentoEmDataValido(b.data.data)) return erro(res, 400, "zoneamento_invalido");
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
      // C-Z1: zoneamento mudou → verbo próprio (contrato fechamento).
      const zonaAntes = ((atual.data ?? {}) as Record<string, unknown>).zoneamento ?? null;
      const zonaDepois = ((estadoNovo.data ?? {}) as Record<string, unknown>).zoneamento ?? null;
      if (JSON.stringify(zonaAntes) !== JSON.stringify(zonaDepois)) {
        registrarEventoCivil(tx, {
          campaignId: cid, atorId: req.usuario!.id,
          acao: "territorio.zoneamento", entidade: "territory", entidadeId: atual.id,
          antes: zonaAntes, depois: zonaDepois,
        });
      }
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

// ------------------------------------------------------------------
// I1 (#286, contrato-i1 + adjudicação): utilidades de território.
// Escrita SÓ no território dono do registro (upsert por território+tipo);
// hierarquia é de leitura — a composição herda do ancestral mais próximo
// COM registro e ausência = 'inexistente' (fail-closed). Autorização de
// escrita: mestre sempre; gerenciado_por='publico' aceita membro com
// vínculo ativo + mandato vigente no órgão (F5b — mandato vencido nega);
// 'empresa' é escrita de mestre nesta fatia (gestão de empresa fora do
// corte). requestId+payloadHash: replay idêntico devolve o atual;
// divergente → 409. Status só muda via /status com motivo público
// obrigatório; motivo_restrito vai em depois.data (nunca público).
// ------------------------------------------------------------------

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type UtilRow = typeof territoryUtilities.$inferSelect;

const UTIL_TIPOS = ["energia", "agua", "esgoto", "residuos", "telecom", "iluminacao"] as const;
const UTIL_STATUS = ["operante", "manutencao", "interrompido"] as const;

const utilUpsertSchema = z.object({
  tipo: z.enum(UTIL_TIPOS),
  // gestor opcional: ausente = sem gestor declarado (só mestre escreve);
  // presente → XOR estrito orgaoId|companyId (adjudicação 7337524946).
  gerenciadoPor: z.enum(["publico", "empresa"]).optional(),
  orgaoId: z.string().trim().min(1).optional(),
  companyId: z.string().trim().min(1).optional(),
  cobrancaAtiva: z.boolean().optional(),
  valorCobrancaCents: z.number().int().nonnegative().optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
});
const utilStatusSchema = z.object({
  status: z.enum(UTIL_STATUS),
  motivo: z.string().trim().min(1).max(500),
  motivoRestrito: z.string().max(500).optional(),
  fimPrevistoMundoMs: z.number().int().nonnegative().optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
});

function auditNaTx(tx: Tx, actorId: string | undefined, cid: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId: cid,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashUtilidade(atorMembershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify({ ator: atorMembershipId, ...partes }))
    .digest("hex");
}

function utilidadeJson(u: UtilRow) {
  return {
    id: u.id, territoryId: u.territoryId, tipo: u.tipo, status: u.status,
    gerenciadoPor: u.gerenciadoPor, orgaoId: u.orgaoId, companyId: u.companyId,
    cobrancaAtiva: u.cobrancaAtiva, motivo: u.motivo,
    statusDesdeMundoMs: u.statusDesdeMundoMs,
    inicioInterrupcaoMundoMs: u.inicioInterrupcaoMundoMs,
    fimPrevistoMundoMs: u.fimPrevistoMundoMs,
    createdAt: u.createdAt, updatedAt: u.updatedAt,
  };
}

/** Escrita de utilidade: mestre sempre; órgão exige vínculo ativo +
 *  mandato vigente no orgaoId declarado (avaliado NaTx). */
function utilidadeAutorizadaNaTx(
  tx: Tx, cid: string, userId: string, papel: string,
  gerenciadoPor: string | null, orgaoId: string | null,
): boolean {
  if (papel === "mestre") return true;
  if (gerenciadoPor !== "publico" || !orgaoId) return false;
  const vinculo = tx.select({ id: orgMembers.id }).from(orgMembers)
    .innerJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(orgMembers.campaignId, cid), eq(orgMembers.organId, orgaoId),
      eq(orgMembers.status, "ativo"), eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
      mandatoVigenteSql(mundoAgoraNaTx(tx, cid)),
    )).limit(1).all()[0];
  return !!vinculo;
}

territoriosRouter.get("/:id/utilities", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const [terr] = db.select({ id: territories.id }).from(territories)
    .where(and(eq(territories.id, req.params.id), eq(territories.campaignId, cid)))
    .limit(1).all();
  if (!terr) return erro(res, 404, "territorio_inexistente");
  const rows = db.select().from(territoryUtilities)
    .where(and(eq(territoryUtilities.campaignId, cid), eq(territoryUtilities.territoryId, terr.id)))
    .orderBy(asc(territoryUtilities.tipo)).all();
  res.json({ utilities: rows.map(utilidadeJson) });
});

territoriosRouter.post("/:id/utilities", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = campanhaId(req);
  const b = utilUpsertSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  // XOR gestor: gerenciadoPor declarado exige exatamente um id;
  // sem gerenciadoPor, nenhum id de gestor é aceito.
  if (d.gerenciadoPor) {
    if (d.gerenciadoPor === "publico" && (!d.orgaoId || d.companyId)) return erro(res, 400, "gestor_invalido");
    if (d.gerenciadoPor === "empresa" && (!d.companyId || d.orgaoId)) return erro(res, 400, "gestor_invalido");
  } else if (d.orgaoId || d.companyId) {
    return erro(res, 400, "gestor_invalido");
  }
  const papel = req.membership?.role ?? "";
  const hash = d.requestId && req.membership
    ? hashUtilidade(req.membership.id, { tipo: d.tipo, gerenciadoPor: d.gerenciadoPor,
        orgaoId: d.orgaoId ?? null, companyId: d.companyId ?? null,
        cobrancaAtiva: d.cobrancaAtiva ?? null, valorCobrancaCents: d.valorCobrancaCents ?? null })
    : null;
  try {
    const resultado = db.transaction((tx) => {
      const [terr] = tx.select({ id: territories.id }).from(territories)
        .where(and(eq(territories.id, req.params.id), eq(territories.campaignId, cid)))
        .limit(1).all();
      if (!terr) throw Object.assign(new Error("inexistente"), { status: 404 });
      if (d.orgaoId) {
        const [org] = tx.select({ id: publicOrgans.id }).from(publicOrgans)
          .where(and(eq(publicOrgans.id, d.orgaoId), eq(publicOrgans.campaignId, cid))).limit(1).all();
        if (!org) throw Object.assign(new Error("orgao_inexistente"), { status: 404 });
      }
      if (d.companyId) {
        const [emp] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, d.companyId), eq(companies.campaignId, cid))).limit(1).all();
        if (!emp) throw Object.assign(new Error("empresa_inexistente"), { status: 404 });
      }
      const [existente] = tx.select().from(territoryUtilities)
        .where(and(eq(territoryUtilities.campaignId, cid),
          eq(territoryUtilities.territoryId, terr.id), eq(territoryUtilities.tipo, d.tipo)))
        .limit(1).all();
      // Idempotência por requestId gravado na linha (padrão shop_orders).
      if (existente && d.requestId && existente.requestId === d.requestId) {
        if (existente.payloadHash === hash) return { replay: true, row: existente };
        throw Object.assign(new Error("divergente"), { status: 409 });
      }
      // TG 7349073722 P1: divergência de gestor vs linha existente é
      // competência exclusiva do Mestre — membro de órgão não pode
      // sequestrar utility de empresa (nem o contrário) declarando o
      // próprio órgão como gestor.
      if (existente && papel !== "mestre" && (
        (d.gerenciadoPor ?? null) !== existente.gerenciadoPor ||
        (d.orgaoId ?? null) !== existente.orgaoId ||
        (d.companyId ?? null) !== existente.companyId)) {
        throw Object.assign(new Error("gestor_mudanca_mestre"), { status: 403 });
      }
      // TG 7349073722 P2-1: cobrancaAtiva/valorCobrancaCents movem
      // competência fiscal — só Mestre nesta fatia.
      if (papel !== "mestre" && (d.cobrancaAtiva !== undefined || d.valorCobrancaCents !== undefined)) {
        throw Object.assign(new Error("cobranca_mestre"), { status: 403 });
      }
      if (!utilidadeAutorizadaNaTx(tx, cid, req.usuario!.id, papel, d.gerenciadoPor ?? null, d.orgaoId ?? null)) {
        throw Object.assign(new Error("sem_competencia"), { status: 403 });
      }
      const agora = new Date();
      const mundoMs = mundoAgoraNaTx(tx, cid);
      let row: UtilRow;
      if (existente) {
        tx.update(territoryUtilities).set({
          gerenciadoPor: d.gerenciadoPor ?? null, orgaoId: d.orgaoId ?? null, companyId: d.companyId ?? null,
          cobrancaAtiva: d.cobrancaAtiva ?? existente.cobrancaAtiva,
          requestId: d.requestId ?? existente.requestId,
          payloadHash: d.requestId ? hash : existente.payloadHash,
          updatedAt: agora,
        }).where(eq(territoryUtilities.id, existente.id)).run();
        [row] = tx.select().from(territoryUtilities).where(eq(territoryUtilities.id, existente.id)).all();
      } else {
        const id = crypto.randomUUID();
        tx.insert(territoryUtilities).values({
          id, campaignId: cid, territoryId: terr.id, tipo: d.tipo,
          status: "operante", gerenciadoPor: d.gerenciadoPor ?? null,
          orgaoId: d.orgaoId ?? null, companyId: d.companyId ?? null,
          cobrancaAtiva: d.cobrancaAtiva ?? false,
          statusDesdeMundoMs: mundoMs, requestId: d.requestId ?? null,
          payloadHash: hash, createdAt: agora, updatedAt: agora,
        }).run();
        [row] = tx.select().from(territoryUtilities).where(eq(territoryUtilities.id, id)).all();
      }
      // Cobrança: garante tributo utility_<tipo> no território — o valor
      // vem SEMPRE de fiscalTributos (nunca hardcoded); a geração de
      // fiscalCobrancas segue o fluxo fiscal existente (competência).
      if (row.cobrancaAtiva) {
        const trib = tx.select().from(fiscalTributos)
          .where(and(eq(fiscalTributos.campaignId, cid), eq(fiscalTributos.territoryId, terr.id)))
          .all()
          .find((t) => ((t.data ?? {}) as Record<string, unknown>).utilityTipo === d.tipo);
        if (!trib) {
          // Sem tributo configurado e sem valor explícito → a utility
          // fica ativa mas o ciclo não gera cobrança até o operador
          // criar o tributo utility_<tipo> (valor nunca hardcoded).
          if (d.valorCobrancaCents != null) {
            tx.insert(fiscalTributos).values({
              id: crypto.randomUUID(), campaignId: cid, territoryId: terr.id,
              nome: `utility_${d.tipo}`, descricao: `Cobrança de ${d.tipo}`,
              baseTipo: "ambos", formaCalculo: "valor", valorCents: d.valorCobrancaCents,
              periodicidade: "anual", status: "ativo",
              data: { utilityTipo: d.tipo }, createdAt: agora, updatedAt: agora,
            }).run();
          }
        } else if (d.valorCobrancaCents != null && trib.valorCents !== d.valorCobrancaCents) {
          tx.update(fiscalTributos).set({ valorCents: d.valorCobrancaCents, updatedAt: agora })
            .where(eq(fiscalTributos.id, trib.id)).run();
        }
      }
      auditNaTx(tx, req.usuario!.id, cid, "infraestrutura.utilidade_upsert",
        { utilityId: row.id, territoryId: terr.id, tipo: d.tipo, gerenciadoPor: d.gerenciadoPor });
      return { replay: false, row };
    });
    res.status(resultado.replay ? 200 : 201).json({ utility: utilidadeJson(resultado.row) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message === "orgao_inexistente" ? "orgao_inexistente" : "territorio_inexistente");
    if (s === 400) return erro(res, 400, (e as Error).message);
    if (s === 403) return erro(res, 403, "sem_competencia");
    if (s === 409) return erro(res, 409, "requestId_divergente");
    throw e;
  }
});

/** POST status de utilidade — handler compartilhado entre os mounts
 *  `/territorios/:id/utilities/:utilId/status` (território no path) e
 *  `/utilities/:utilId/status` (contrato literal I1 — utilId resolve o
 *  território). req.params.id, quando presente, é conferido contra a
 *  linha (escopo territorial explícito). */
export async function postUtilidadeStatus(req: Request, res: Response) {
  const cid = campanhaId(req);
  const b = utilStatusSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const papel = req.membership?.role ?? "";
  // TG 7349073722 P2-2: hash estável por (ator,op,status,motivo) —
  // verificado na entrada para replay idempotente de /status.
  const hashStatus = d.requestId && req.membership
    ? hashUtilidade(req.membership.id, { op: "status", utilityId: req.params.utilId,
        status: d.status, motivo: d.motivo })
    : null;
  try {
    const row = db.transaction((tx) => {
      const [u] = tx.select().from(territoryUtilities)
        .where(and(eq(territoryUtilities.id, req.params.utilId),
          eq(territoryUtilities.campaignId, cid)))
        .limit(1).all();
      if (!u || (req.params.id && u.territoryId !== req.params.id)) {
        throw Object.assign(new Error("inexistente"), { status: 404 });
      }
      // Replay-check: mesmo requestId + mesmo payload → devolve a linha
      // atual sem regravar evento civil/audit; requestId igual com
      // payload divergente → 409 (padrão upsert).
      if (d.requestId && u.requestId === d.requestId) {
        if (u.payloadHash === hashStatus) return { replay: true, atual: u };
        throw Object.assign(new Error("divergente"), { status: 409 });
      }
      if (!utilidadeAutorizadaNaTx(tx, cid, req.usuario!.id, papel, u.gerenciadoPor, u.orgaoId)) {
        throw Object.assign(new Error("sem_competencia"), { status: 403 });
      }
      // No-op: status inalterado não regrava statusDesde nem emite
      // evento civil — retry sem requestId não duplica a trilha.
      if (d.status === u.status) return { replay: true, atual: u };
      const mundoMs = mundoAgoraNaTx(tx, cid);
      const agora = new Date();
      // TG 7349073722 P2-3: início da interrupção é preservado enquanto
      // a utility segue 'interrompido' (manutenções contínuas); ao sair
      // de 'interrompido' o marco é limpo (null), não congelado.
      const inicioInterrupcao = d.status === "interrompido"
        ? (u.status === "interrompido" && u.inicioInterrupcaoMundoMs != null
            ? u.inicioInterrupcaoMundoMs : mundoMs)
        : null;
      tx.update(territoryUtilities).set({
        status: d.status,
        motivo: d.motivo,
        statusDesdeMundoMs: mundoMs,
        inicioInterrupcaoMundoMs: inicioInterrupcao,
        fimPrevistoMundoMs: d.fimPrevistoMundoMs ?? null,
        requestId: d.requestId ?? u.requestId,
        payloadHash: hashStatus ?? u.payloadHash,
        updatedAt: agora,
      }).where(eq(territoryUtilities.id, u.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        organId: u.orgaoId ?? null,
        acao: "infraestrutura.utilidade_status",
        entidade: "territory_utility", entidadeId: u.id,
        antes: { status: u.status, motivo: u.motivo },
        depois: {
          status: d.status, tipo: u.tipo, territoryId: u.territoryId,
          gerenciadoPor: u.gerenciadoPor, motivo: d.motivo,
          // motivo_restrito NUNCA é público — fica sob data.* que a
          // projeção pública não atravessa (fail-closed por schema).
          data: { motivo_restrito: d.motivoRestrito ?? null },
        },
      });
      auditNaTx(tx, req.usuario!.id, cid, "infraestrutura.utilidade_status",
        { utilityId: u.id, status: d.status });
      const [atual] = tx.select().from(territoryUtilities).where(eq(territoryUtilities.id, u.id)).all();
      return { replay: false, atual };
    });
    res.json({ utility: utilidadeJson(row.atual) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "utilidade_inexistente");
    if (s === 403) return erro(res, 403, "sem_competencia");
    if (s === 409) return erro(res, 409, "requestId_divergente");
    throw e;
  }
}

territoriosRouter.post("/:id/utilities/:utilId/status", requirePapel("mestre", "jogador"), postUtilidadeStatus);
