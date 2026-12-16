// Internet pública 1.1.2 (#365 — fatia W1/W3, SOMENTE LEITURA):
// diretório de sites da campanha e leitura de site/página.
//
// Fronteiras decididas (D1/D2, Quiz 1–2): escopo = campanha, sites
// descobríveis por TODOS os elegíveis — conteúdo com visibilidade
// `contatos` NÃO existe nesta fatia. URLs são por campanha: slug de
// outra campanha responde 404 idêntico a inexistente (anti-enumeração).
//
// Leitor: exige ≥1 conta Internet autorizada (contaAutorizadaPara —
// titularidade + gate de perícia/dispositivo) OU papel mestre na
// campanha (leitura P10-style, sem conta própria). Sem as duas → 403.
//
// Criação/edição de sites e páginas NÃO está nesta fatia — a regra de
// produto (quem cria/edita) está pendente de deliberação. Nesta fatia
// as tabelas só são lidas; dados de teste entram por fixture.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { characters, internetAccounts, internetPages, internetPublicacoes, internetSites, shopOffers } from "../db/schema.js";
import { lerRefAnuncioEstoque } from "../lib/anuncio-estoque.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import {
  contaAutorizadaPara, contasDoUsuario, codificarCursor, contatoAceitoEntre,
  contatoBloqueadoEntre, decodificarCursor, mestreLeitorDaCampanha,
} from "../lib/conta-internet.js";
import { limiteUsuario } from "../lib/ratelimit.js";
import { fontesSegurasDasPublicacoes, orgaosEmissores } from "../lib/internet-fontes.js";
import { mundoAgoraCampanha, ofertaVencidaEmMundo } from "../lib/estoque-lojas.js";
import { npcExpostoPublicamente } from "../lib/npc-visibility.js";

const db = getDb();
export const internetPublicaRouter = Router({ mergeParams: true });
internetPublicaRouter.use(requireAuth);

/** Limite de leitura da camada pública (aceite #387 "rate limit
 *  observado" + parecer #367 §7): cota por usuário autenticado
 *  compartilhada entre os 3 GETs — enumeração de slugs fica cara
 *  mesmo para elegíveis; navegação humana normal fica muito abaixo. */
const limiteLeituraPublica = limiteUsuario({
  nome: "internet-publica-leitura", janelaMs: 60_000, max: 60,
});

const campanhaId = (req: Request) => req.params.campaignId as string;

function erroHttp(res: Response, status: number, erro: string) {
  res.status(status).json({ erro });
}

function contaPublica(c: typeof internetAccounts.$inferSelect) {
  return { id: c.id, handle: c.handle, displayName: c.displayName };
}

interface LeitorPublico {
  /** Contas autorizadas do requisitante (vazio quando leitura via mestre). */
  contas: (typeof internetAccounts.$inferSelect)[];
  viaMestre: boolean;
}

/** Gate do leitor da camada pública: conta Internet autorizada (gate
 *  cumulativo de perícia+dispositivo via contaAutorizadaPara) ou papel
 *  mestre na campanha. Fail-closed — nunca presume acesso por ID. */
async function exigirLeitorPublico(req: Request, res: Response, cid: string): Promise<LeitorPublico | null> {
  const minhas = await contasDoUsuario(cid, req.usuario!.id);
  const contas: (typeof internetAccounts.$inferSelect)[] = [];
  for (const conta of minhas) {
    const auth = await contaAutorizadaPara(conta.id, req.usuario!.id);
    if (auth) contas.push(auth.conta);
  }
  if (contas.length) return { contas, viaMestre: false };
  if (await mestreLeitorDaCampanha(cid, req.usuario!.id)) return { contas: [], viaMestre: true };
  erroHttp(res, 403, "Sem acesso à camada pública da Internet");
  return null;
}

const querySitesSchema = z.object({
  q: z.string().trim().max(80).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
}).strict();

/** GET /api/campaigns/:campaignId/internet/sites — diretório de sites
 *  ativos da campanha (D2). Paginação keyset (createdAt,id) DESC +
 *  filtro prefixo opcional em `nome` (?q=). Cada item traz o dono
 *  (handle/displayName) e a contagem de páginas PUBLICADAS — rascunho,
 *  retirado e arquivado nunca contam para o leitor. */
internetPublicaRouter.get("/sites", requirePapel("mestre", "jogador"), limiteLeituraPublica, async (req, res) => {
  const cid = campanhaId(req);
  const leitor = await exigirLeitorPublico(req, res, cid);
  if (!leitor) return;

  const query = querySitesSchema.safeParse(req.query);
  if (!query.success) { erroHttp(res, 400, "Parâmetros inválidos"); return; }
  const { q, cursor: cursorRaw, limit = 20 } = query.data;
  const cursor = cursorRaw ? decodificarCursor(cursorRaw) : null;
  if (cursorRaw && !cursor) { erroHttp(res, 400, "Cursor inválido"); return; }

  const conds = [
    eq(internetSites.campaignId, cid),
    eq(internetSites.status, "ativo"),
  ];
  if (q) conds.push(sql`${internetSites.nome} LIKE ${q + "%"}`);
  if (cursor) {
    conds.push(or(
      lt(internetSites.createdAt, cursor.createdAt),
      and(eq(internetSites.createdAt, cursor.createdAt), lt(internetSites.id, cursor.messageId)),
    )!);
  }
  const rows = await db.select().from(internetSites)
    .where(and(...conds))
    .orderBy(sql`${internetSites.createdAt} DESC`, sql`${internetSites.id} DESC`)
    .limit(limit + 1);
  const pagina = rows.slice(0, limit);
  const proximoCursor = rows.length > limit && pagina.length
    ? codificarCursor(pagina[pagina.length - 1].createdAt, pagina[pagina.length - 1].id)
    : null;

  const siteIds = pagina.map((s) => s.id);
  const [contas, contagens] = await Promise.all([
    siteIds.length
      ? db.select().from(internetAccounts).where(inArray(internetAccounts.id, [...new Set(pagina.map((s) => s.ownerContaId).filter((x): x is string => !!x))]))
      : Promise.resolve([] as (typeof internetAccounts.$inferSelect)[]),
    siteIds.length
      ? db.select({ siteId: internetPages.siteId, n: sql<number>`count(*)` }).from(internetPages)
          .where(and(inArray(internetPages.siteId, siteIds), eq(internetPages.status, "publicado")))
          .groupBy(internetPages.siteId)
      : Promise.resolve([] as { siteId: string; n: number }[]),
  ]);
  const contaPorId = new Map(contas.map((c) => [c.id, contaPublica(c)]));
  const contagemPorSite = new Map(contagens.map((c) => [c.siteId, Number(c.n)]));

  res.json({
    sites: pagina.map((s) => ({
      id: s.id,
      slug: s.slug,
      nome: s.nome,
      descricao: s.descricao,
      owner: s.ownerContaId ? (contaPorId.get(s.ownerContaId) ?? null) : null,
      paginasPublicadas: contagemPorSite.get(s.id) ?? 0,
      criadoEm: s.createdAt,
    })),
    cursor: proximoCursor,
  });
});

/** GET /api/campaigns/:campaignId/internet/sites/:slug — detalhe do
 *  site + menu derivado das páginas PUBLICADAS (D13-a: sem editor de
 *  menu nesta fatia). Site arquivado ou de outra campanha → 404. */
internetPublicaRouter.get("/sites/:slug", requirePapel("mestre", "jogador"), limiteLeituraPublica, async (req, res) => {
  const cid = campanhaId(req);
  const leitor = await exigirLeitorPublico(req, res, cid);
  if (!leitor) return;

  const [site] = await db.select().from(internetSites)
    .where(and(
      eq(internetSites.campaignId, cid),
      eq(internetSites.slug, req.params.slug),
      eq(internetSites.status, "ativo"),
    )).limit(1);
  if (!site) { erroHttp(res, 404, "Site não encontrado"); return; }

  const paginas = await db.select().from(internetPages)
    .where(and(eq(internetPages.siteId, site.id), eq(internetPages.status, "publicado")))
    .orderBy(internetPages.titulo, internetPages.id);

  const [owner] = site.ownerContaId
    ? await db.select().from(internetAccounts).where(eq(internetAccounts.id, site.ownerContaId)).limit(1)
    : [undefined];

  res.json({
    site: {
      id: site.id,
      slug: site.slug,
      nome: site.nome,
      descricao: site.descricao,
      owner: owner ? contaPublica(owner) : null,
      criadoEm: site.createdAt,
    },
    paginas: paginas.map((p) => ({
      slug: p.slug,
      titulo: p.titulo,
      publicadoEm: p.publishedAt,
    })),
  });
});

/** GET /api/campaigns/:campaignId/internet/sites/:slug/paginas/:pageSlug
 *  — página publicada. Somente `publicado` é legível nesta fatia:
 *  rascunho/retirado/arquivado respondem 404 idêntico a inexistente
 *  (a fronteira "visível-antes vs nunca-visível" de estados honestos
 *  fica para a fatia de publicações — aqui não há como distinguir sem
 *  vazar existência). */
internetPublicaRouter.get("/sites/:slug/paginas/:pageSlug", requirePapel("mestre", "jogador"), limiteLeituraPublica, async (req, res) => {
  const cid = campanhaId(req);
  const leitor = await exigirLeitorPublico(req, res, cid);
  if (!leitor) return;

  const [site] = await db.select().from(internetSites)
    .where(and(
      eq(internetSites.campaignId, cid),
      eq(internetSites.slug, req.params.slug),
      eq(internetSites.status, "ativo"),
    )).limit(1);
  if (!site) { erroHttp(res, 404, "Site não encontrado"); return; }

  // Sem filtro de status na query: a página pode estar em qualquer
  // estado e a decisão de visibilidade é por ator (W3-escrita).
  const [pagina] = await db.select().from(internetPages)
    .where(and(
      eq(internetPages.siteId, site.id),
      eq(internetPages.campaignId, cid),
      eq(internetPages.slug, req.params.pageSlug),
    )).limit(1);
  if (!pagina) { erroHttp(res, 404, "Página não encontrada"); return; }

  // Visão pública: somente `publicado`. Visão estendida (autor da
  // página via contaAutorizadaPara ou mestre) enxerga qualquer status
  // com version/status/autorContaId — prévia do editor. Não-privilegiado
  // recebe 404 IDÊNTICO ao inexistente (zero oráculo de rascunho).
  const souAutor = await contaAutorizadaPara(pagina.autorContaId, req.usuario!.id);
  const ehMestre = souAutor ? false : await mestreLeitorDaCampanha(cid, req.usuario!.id);
  const privilegiado = !!souAutor || ehMestre;
  if (pagina.status !== "publicado" && !privilegiado) {
    erroHttp(res, 404, "Página não encontrada");
    return;
  }

  const [autor] = pagina.autorContaId
    ? await db.select().from(internetAccounts).where(eq(internetAccounts.id, pagina.autorContaId)).limit(1)
    : [undefined];

  if (!privilegiado) {
    res.json({
      pagina: {
        slug: pagina.slug,
        titulo: pagina.titulo,
        corpo: pagina.corpo,
        formato: pagina.formato === "markdown-subset" ? "texto" : pagina.formato,
        version: pagina.version,
        publicadoEm: pagina.publishedAt,
        autor: autor ? contaPublica(autor) : null,
      },
      site: { slug: site.slug, nome: site.nome },
    });
    return;
  }

  res.json({
    pagina: {
      slug: pagina.slug,
      titulo: pagina.titulo,
      corpo: pagina.corpo,
      formato: pagina.formato,
      status: pagina.status,
      version: pagina.version,
      autorContaId: pagina.autorContaId,
      publicadoEm: pagina.publishedAt,
      atualizadoEm: pagina.updatedAt,
      autor: autor ? contaPublica(autor) : null,
    },
    site: { slug: site.slug, nome: site.nome },
  });
});

// ---------- Publicações (W4 lista / W5 matéria — contrato CONTRATO-W4W5) ----------
//
// visivel(pub, leitor): status='publicado' ∧ campanha do leitor ∧
// (visibilidade='campanha' ∨ autor ∈ contas do leitor ∨ aresta aceita
// vigente com o autor sem bloqueio P3). `contatos` nunca aparece em
// busca/agregados — aqui só filtra linhas; agregados são fatias W2/W6.

async function produtosDeAnuncios(
  cid: string,
  publicacoes: (typeof internetPublicacoes.$inferSelect)[],
) {
  const refs = publicacoes
    .filter((p) => p.tipo === "anuncio")
    .map((p) => ({ publicacaoId: p.id, ref: lerRefAnuncioEstoque(p.fonteRef) }))
    .filter((x): x is { publicacaoId: string; ref: NonNullable<ReturnType<typeof lerRefAnuncioEstoque>> } => !!x.ref);
  const ids = [...new Set(refs.map((x) => x.ref.shopOfferId))];
  const ofertas = ids.length
    ? await db.select().from(shopOffers).where(and(
        eq(shopOffers.campaignId, cid),
        inArray(shopOffers.id, ids),
      ))
    : [];
  const ofertaPorId = new Map(ofertas.map((o) => [o.id, o]));
  const porPublicacao = new Map<string, {
    shopOfferId: string; nome: string; descricao: string | null;
    precoBaseCents: number; precoVendaCents: number; moeda: string;
    quantidadeAnunciada: number; quantidadeDisponivel: number; disponivel: boolean;
  }>();
  for (const item of refs) {
    const oferta = ofertaPorId.get(item.ref.shopOfferId);
    if (!oferta) continue;
    const quantidadeDisponivel = oferta.stockQty == null ? 0 : Math.min(item.ref.quantidadeAnunciada, Math.max(0, oferta.stockQty));
    const disponivel = oferta.isActive && oferta.stockQty != null && oferta.stockQty > 0
      && item.ref.precoVendaCents >= oferta.priceCents
      && !ofertaVencidaEmMundo(oferta.data, mundoAgoraCampanha(cid));
    porPublicacao.set(item.publicacaoId, {
      shopOfferId: oferta.id,
      nome: oferta.name,
      descricao: oferta.description,
      precoBaseCents: oferta.priceCents,
      precoVendaCents: item.ref.precoVendaCents,
      moeda: oferta.currency,
      quantidadeAnunciada: item.ref.quantidadeAnunciada,
      quantidadeDisponivel,
      disponivel,
    });
  }
  return porPublicacao;
}

function contaIdsDoLeitor(leitor: LeitorPublico) {
  return leitor.contas.map((c) => c.id);
}

/** aresta aceita vigente leitor→autor (qualquer direção de aresta,
 *  mesmo predicado de contatoAceitoEntre) sem bloqueio bilateral. */
async function visivelParaLeitor(
  pub: typeof internetPublicacoes.$inferSelect,
  leitor: LeitorPublico,
  cid: string,
): Promise<boolean> {
  if (pub.status !== "publicado" || pub.campaignId !== cid) return false;
  if (pub.visibilidade === "campanha") return true;
  // 'contatos': autor precisa existir e haver aresta aceita sem bloqueio
  if (!pub.autorContaId) return false;
  const meusIds = contaIdsDoLeitor(leitor);
  if (meusIds.includes(pub.autorContaId)) return true; // o próprio autor
  for (const meuId of meusIds) {
    const aceito = await contatoAceitoEntre(db, cid, meuId, pub.autorContaId);
    if (!aceito) continue;
    const bloqueado = await contatoBloqueadoEntre(db, cid, meuId, pub.autorContaId);
    if (!bloqueado) return true;
  }
  return false;
}

const queryPublicacoesSchema = z.object({
  tipo: z.enum(["noticia", "post_perfil", "anuncio", "classificado"]).optional(),
  origem: z.enum(["usuario", "sistema", "npc"]).optional(),
  // #411: natureza editorial canônica (contrato Internet-viva) —
  // filtro público; NULL (legado) só aparece sem filtro ou com
  // valor explícito não-nulo nunca casa (eq exclui NULL corretamente).
  natureza: z.enum(["fato", "reportagem", "comunicado", "opiniao", "rumor", "correcao"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
}).strict();

function autorPublico(
  pub: typeof internetPublicacoes.$inferSelect,
  conta: typeof internetAccounts.$inferSelect | undefined,
  npcNome?: string | null,
) {
  // DP-6/anonimato: nesta fatia só identificado|pseudonimo.
  // pseudonimo expõe pseudoNome, NUNCA o handle real; sistema → null.
  if (pub.origem === "sistema") return null;
  // #411: autoria diegética de NPC — sem conta; expõe o nome do
  // personagem (público na campanha), nunca ids internos.
  if (pub.origem === "npc") return { modo: "npc" as const, nome: npcNome ?? null };
  // DP-6/W6-W8: anônimo nunca resolve identidade — o modo é público,
  // a conta por trás não sai em nenhuma superfície de leitura.
  if (pub.autorModo === "anonimo") return { modo: "anonimo" as const };
  if (pub.autorModo === "pseudonimo") {
    return pub.pseudoNome ? { modo: "pseudonimo" as const, nome: pub.pseudoNome } : null;
  }
  return conta ? { modo: "identificado" as const, ...contaPublica(conta) } : null;
}

/** GET /publicacoes — W4: feed de notícias/posts publicados. Keyset
 *  (publicadoEm DESC, id DESC); `contatos` filtrado POR LINHA após a
 *  página (documentado: página pode vir curta — nunca vaza contagem). */
internetPublicaRouter.get("/publicacoes", requirePapel("mestre", "jogador"), limiteLeituraPublica, async (req, res) => {
  const cid = campanhaId(req);
  const leitor = await exigirLeitorPublico(req, res, cid);
  if (!leitor) return;
  // Resolva o papel real da campanha antes do LIMIT: contas Internet de um
  // Mestre não podem transformar sua leitura privilegiada em leitura comum.
  const ehMestre = await mestreLeitorDaCampanha(cid, req.usuario!.id);

  const query = queryPublicacoesSchema.safeParse(req.query);
  if (!query.success) { erroHttp(res, 400, "Parâmetros inválidos"); return; }
  const { tipo, origem, natureza, cursor: cursorRaw, limit = 20 } = query.data;
  const cursor = cursorRaw ? decodificarCursor(cursorRaw) : null;
  if (cursorRaw && !cursor) { erroHttp(res, 400, "Cursor inválido"); return; }

  const conds = [
    eq(internetPublicacoes.campaignId, cid),
    eq(internetPublicacoes.status, "publicado"),
    sql`${internetPublicacoes.publicadoEm} IS NOT NULL`,
    // D11: expirado é derivado na leitura — fora de feed/listas sem
    // job; só anuncio|classificado podem ter expiresAt (validado na
    // escrita), então o filtro é inócuo para os demais tipos.
    or(isNull(internetPublicacoes.expiresAt), gt(internetPublicacoes.expiresAt, new Date()))!,
  ];
  if (tipo) conds.push(eq(internetPublicacoes.tipo, tipo));
  if (origem) conds.push(eq(internetPublicacoes.origem, origem));
  if (natureza) conds.push(eq(internetPublicacoes.natureza, natureza));
  if (!ehMestre) {
    // A exposição precisa ser aplicada ANTES do LIMIT/keyset. Filtrar NPC
    // oculto só após montar a página pode deixar uma página vazia e até
    // esconder posts públicos que ficaram logo atrás dos ocultos.
    conds.push(sql`(
      ${internetPublicacoes.origem} <> 'npc'
      OR EXISTS (
        SELECT 1 FROM characters AS npc
        WHERE npc.id = ${internetPublicacoes.personagemId}
          AND npc.campaign_id = ${cid}
          AND npc.is_npc = 1
          AND npc.status IN ('aprovada', 'reaberta')
          AND CASE
            WHEN json_valid(npc.data) = 1
              THEN json_type(npc.data, '$.__npcVisivel.visivel')
            ELSE NULL
          END = 'true'
      )
    )`);
  }
  if (cursor) {
    conds.push(or(
      lt(internetPublicacoes.publicadoEm, cursor.createdAt),
      and(
        eq(internetPublicacoes.publicadoEm, cursor.createdAt),
        lt(internetPublicacoes.id, cursor.messageId),
      ),
    )!);
  }
  // Over-fetch para compensar o filtro 'contatos' por linha.
  const rows = await db.select().from(internetPublicacoes)
    .where(and(...conds))
    .orderBy(sql`${internetPublicacoes.publicadoEm} DESC`, sql`${internetPublicacoes.id} DESC`)
    .limit(limit * 3 + 1);

  const visiveis: typeof rows = [];
  for (const pub of rows) {
    if (visiveis.length >= limit) break;
    if (await visivelParaLeitor(pub, leitor, cid)) visiveis.push(pub);
  }
  const produtos = await produtosDeAnuncios(cid, visiveis);
  const publicacoesDisponiveis = visiveis.filter((p) =>
    p.tipo !== "anuncio" || !lerRefAnuncioEstoque(p.fonteRef) || produtos.get(p.id)?.disponivel === true,
  );
  const proximoCursor = rows.length > limit * 3 && visiveis.length
    ? codificarCursor(visiveis[visiveis.length - 1].publicadoEm!, visiveis[visiveis.length - 1].id)
    : null;

  const contaIds = [...new Set(publicacoesDisponiveis.map((p) => p.autorContaId).filter((x): x is string => !!x))];
  const contas = contaIds.length
    ? await db.select().from(internetAccounts).where(inArray(internetAccounts.id, contaIds))
    : [];
  const contaPorId = new Map(contas.map((c) => [c.id, c]));
  // #411: nomes dos NPCs autores (lote único — sem N+1).
  const npcIds = [...new Set(publicacoesDisponiveis.filter((p) => p.origem === "npc" && p.personagemId).map((p) => p.personagemId!))];
  const npcs = npcIds.length
    ? await db.select({
        id: characters.id, name: characters.name, isNpc: characters.isNpc,
        status: characters.status, data: characters.data,
      }).from(characters)
      .where(and(inArray(characters.id, npcIds), eq(characters.campaignId, cid)))
    : [];
  const npcPublicos = new Set(npcs.filter(npcExpostoPublicamente).map((n) => n.id));
  // O Mestre pode inspecionar publicações de NPCs ainda ocultos; no feed
  // comum, omita a publicação inteira, não apenas o nome do autor.
  const publicacoesProjetaveis = ehMestre
    ? publicacoesDisponiveis
    : publicacoesDisponiveis.filter((p) =>
        p.origem !== "npc" || (!!p.personagemId && npcPublicos.has(p.personagemId)),
      );
  const npcNomePorId = new Map(npcs
    .filter((n) => ehMestre || npcExpostoPublicamente(n))
    .map((n) => [n.id, n.name]));
  // #411 editorial: selo institucional do comunicado + fontes tipadas
  // como metadado seguro (tipo+rótulo+data — nunca conteúdo do ato).
  const [fontesPorPub, orgaosPorId] = await Promise.all([
    fontesSegurasDasPublicacoes(cid, publicacoesProjetaveis.map((p) => p.id)),
    orgaosEmissores(cid, publicacoesProjetaveis.map((p) => p.orgaoEmissorId).filter((x): x is string => !!x)),
  ]);

  res.json({
    publicacoes: publicacoesProjetaveis.map((p) => ({
      id: p.id, tipo: p.tipo, titulo: produtos.get(p.id)?.nome ?? p.titulo,
      anuncioProduto: produtos.get(p.id) ?? null,
      autor: autorPublico(p, p.autorContaId ? contaPorId.get(p.autorContaId) : undefined,
        p.personagemId ? npcNomePorId.get(p.personagemId) ?? null : null),
      origem: p.origem, natureza: p.natureza, visibilidade: p.visibilidade,
      respondePublicacaoId: p.respondePublicacaoId,
      orgaoEmissor: p.orgaoEmissorId ? (orgaosPorId.get(p.orgaoEmissorId) ?? null) : null,
      fontes: fontesPorPub.get(p.id) ?? [],
      publicadoEm: p.publicadoEm, expiresAt: p.expiresAt, atualizadoEm: p.updatedAt,
    })),
    cursor: proximoCursor,
  });
});

/** GET /publicacoes/minhas — publicações das contas do requisitante
 *  em QUALQUER status (rascunho incluído — prévia do autor). Devolve
 *  version/status para o PATCH esperado; nunca vaza publicações de
 *  terceiros. Ordenação: atualizadaEm DESC. */
internetPublicaRouter.get("/publicacoes/minhas", requirePapel("mestre", "jogador"), limiteLeituraPublica, async (req, res) => {
  const cid = campanhaId(req);
  const leitor = await exigirLeitorPublico(req, res, cid);
  if (!leitor) return;
  const meusIds = contaIdsDoLeitor(leitor);
  if (!meusIds.length) { res.json({ publicacoes: [] }); return; }
  const rows = await db.select().from(internetPublicacoes)
    .where(and(
      eq(internetPublicacoes.campaignId, cid),
      inArray(internetPublicacoes.autorContaId, meusIds),
    ))
    .orderBy(sql`${internetPublicacoes.updatedAt} DESC`)
    .limit(100);
  const produtos = await produtosDeAnuncios(cid, rows);
  res.json({
    publicacoes: rows.map((p) => ({
      id: p.id, tipo: p.tipo, titulo: produtos.get(p.id)?.nome ?? p.titulo, status: p.status,
      visibilidade: p.visibilidade, autorModo: p.autorModo,
      pseudoNome: p.pseudoNome, origem: p.origem,
      anuncioProduto: produtos.get(p.id) ?? null,
      publicadoEm: p.publicadoEm, expiresAt: p.expiresAt, version: p.version,
      criadoEm: p.createdAt, atualizadoEm: p.updatedAt,
    })),
  });
});

/** GET /publicacoes/:id — W5: matéria completa. Público: só
 *  publicado+visivel (404 uniforme). Titular da conta autora vê a
 *  própria em qualquer status (prévia do editor); mestre vê todas. */
internetPublicaRouter.get("/publicacoes/:id", requirePapel("mestre", "jogador"), limiteLeituraPublica, async function (req, res) {
  const cid = campanhaId(req);
  const leitor = await exigirLeitorPublico(req, res, cid);
  if (!leitor) return;

  const [pub] = await db.select().from(internetPublicacoes)
    .where(and(eq(internetPublicacoes.id, req.params.id), eq(internetPublicacoes.campaignId, cid)))
    .limit(1);
  if (!pub) { erroHttp(res, 404, "Publicação não encontrada"); return; }

  const ehAutor = pub.autorContaId
    ? contaIdsDoLeitor(leitor).includes(pub.autorContaId)
    : false;
  const ehMestre = await mestreLeitorDaCampanha(cid, req.usuario!.id);
  const privilegiado = ehAutor || ehMestre;
  const produtos = await produtosDeAnuncios(cid, [pub]);
  const anuncioProduto = produtos.get(pub.id) ?? null;

  if (pub.tipo === "anuncio" && lerRefAnuncioEstoque(pub.fonteRef)
    && !anuncioProduto?.disponivel && !privilegiado) {
    erroHttp(res, 404, "Publicação não encontrada"); return;
  }
  if (!privilegiado && !(await visivelParaLeitor(pub, leitor, cid))) {
    erroHttp(res, 404, "Publicação não encontrada"); return;
  }

  const [conta] = pub.autorContaId
    ? await db.select().from(internetAccounts).where(eq(internetAccounts.id, pub.autorContaId)).limit(1)
    : [undefined];
  // #411: nome do NPC autor (sem conta) — uma consulta pontual.
  const [npcAutor] = pub.origem === "npc" && pub.personagemId
    ? await db.select({
        name: characters.name, isNpc: characters.isNpc,
        status: characters.status, data: characters.data,
      }).from(characters)
      .where(and(eq(characters.id, pub.personagemId), eq(characters.campaignId, cid))).limit(1)
    : [undefined];
  if (pub.origem === "npc" && !ehMestre && (!npcAutor || !npcExpostoPublicamente(npcAutor))) {
    erroHttp(res, 404, "Publicação não encontrada"); return;
  }

  // D11: estado derivado na leitura — nunca persistido nem job.
  const expirado = !!pub.expiresAt && pub.expiresAt.getTime() <= Date.now();

  // Métricas (ordem 7232090197 item 3; M10): views brutas — incremento
  // atômico só em matéria publicada vigente efetivamente servida; nunca
  // em rascunho/removido/expirado nem em leitura que caiu no 404 acima.
  let views = pub.viewsCount;
  if (pub.status === "publicado" && !expirado) {
    await db.update(internetPublicacoes)
      .set({ viewsCount: sql`${internetPublicacoes.viewsCount} + 1` })
      .where(eq(internetPublicacoes.id, pub.id)).run();
    views += 1;
  }

  // DP-1/AD-10: publicação anônima não expõe NENHUMA aresta de
  // identidade — sem chave autor*/personagemId/autorContaId em nenhuma
  // superfície, nem para o próprio autor ou mestre (a desanonimização
  // é exclusiva do admin da plataforma, fora da UI do módulo).
  if (pub.autorModo === "anonimo") {
    res.json({
      publicacao: {
        id: pub.id, tipo: pub.tipo, titulo: anuncioProduto?.nome ?? pub.titulo, corpo: anuncioProduto?.descricao ?? pub.corpo,
        formato: pub.formato, status: pub.status, visibilidade: pub.visibilidade,
        anuncioProduto,
        anonimo: true, origem: pub.origem,
        publicadoEm: pub.publicadoEm, expiresAt: pub.expiresAt,
        expirado, views, criadoEm: pub.createdAt, atualizadoEm: pub.updatedAt,
        podeContatar: false,
        ...(privilegiado ? { version: pub.version, retiradoMotivo: pub.retiradoMotivo } : {}),
      },
    });
    return;
  }

  // D9: `podeContatar` informa se o leitor pode iniciar o fluxo de
  // contato do anúncio — só anuncio|classificado vigente com conta
  // autora ativa e sem bloqueio bilateral; anônimo já saiu acima.
  let podeContatar = false;
  if ((pub.tipo === "anuncio" || pub.tipo === "classificado")
    && pub.status === "publicado" && !expirado && pub.autorContaId && conta?.status === "ativa") {
    const meusIds = contaIdsDoLeitor(leitor).filter((id) => id !== pub.autorContaId);
    for (const meuId of meusIds) {
      if (await contatoBloqueadoEntre(db, cid, meuId, pub.autorContaId)) continue;
      podeContatar = true; break;
    }
  }

  // #411 editorial: selo do órgão emissor + fontes tipadas seguras.
  const [fontes, orgaos] = await Promise.all([
    fontesSegurasDasPublicacoes(cid, [pub.id]),
    orgaosEmissores(cid, pub.orgaoEmissorId ? [pub.orgaoEmissorId] : []),
  ]);

  res.json({
    publicacao: {
      id: pub.id, tipo: pub.tipo, titulo: anuncioProduto?.nome ?? pub.titulo, corpo: anuncioProduto?.descricao ?? pub.corpo,
      formato: pub.formato, status: pub.status, visibilidade: pub.visibilidade,
      anuncioProduto,
      autorModo: pub.autorModo, origem: pub.origem, natureza: pub.natureza,
      respondePublicacaoId: pub.respondePublicacaoId,
      autor: autorPublico(pub, conta, npcAutor?.name ?? null),
      // Minimização (Dono 7264512987): personagemId é UUID interno —
      // leitores comuns recebem apenas quando a publicação é de
      // origem='sistema' (vínculo público contratual §4, ex.: notícia de
      // morte); autoria npc/identificado já tem representação pública
      // sem ponteiro técnico. Privilegiados (mestre/autor) veem tudo.
      ...(privilegiado || pub.origem === "sistema" ? { personagemId: pub.personagemId } : {}),
      orgaoEmissor: pub.orgaoEmissorId ? (orgaos.get(pub.orgaoEmissorId) ?? null) : null,
      fontes: fontes.get(pub.id) ?? [],
      publicadoEm: pub.publicadoEm, expiresAt: pub.expiresAt, expirado, views,
      podeContatar,
      criadoEm: pub.createdAt, atualizadoEm: pub.updatedAt,
      // UUID interno e estado de moderação só para privilegiados
      ...(privilegiado ? {
        autorContaId: pub.autorContaId, version: pub.version,
        status: pub.status, retiradoMotivo: pub.retiradoMotivo,
      } : {}),
    },
  });
});
