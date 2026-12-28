import { Router } from "express";
import { and, eq, desc, inArray, sql, gt, lte, asc, isNotNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";
import { getDb } from "../db/index.js";
import { campaigns, memberships, invitations, users, guilds, internetPatrocinios, campaignRelogioMundo, characters, worldPlaces, files } from "../db/schema.js";
import { DenunciaErro, registrarDenunciaNaTx, DENUNCIA_RELATO_MAX } from "../lib/denuncias.js";
import { personagemDoUsuarioNaTx } from "../lib/civil-organs.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, getMembership, contarMestres, permissoesDe, permissoesMembroSchema, type PapelCampanha } from "../lib/permissoes.js";
import { emitirCampanha, expulsarMembroDaCampanha, notificarPermissaoAtualizada } from "../lib/io.js";
import { limiteUsuario } from "../lib/ratelimit.js";
import { audit } from "../lib/audit.js";
import { transicionarPredicadoNaTx, avancarTempoNaTx, mundoAgoraNaTx, faseTemporalMundo, DIA_MUNDO_MS, TETO_AVANCO_MS, type AvancoRelogio } from "../lib/relogio-mundo.js";
import { gerarObrigacoesFolhaNaTx } from "../lib/folha.js";
import { materializarNecessidadesNaTx } from "../lib/necessidades.js";
import { materializarRegeneracaoLobisomemNaTx } from "../lib/regeneracao-lobisomem.js";
import { materializarTorporVampiricoNaTx, type ResultadoTorporMaterializado } from "../lib/vampiros.js";
import { materializarSimulacaoNpcNaTx, type TelemetriaSimulacaoNpc } from "../lib/npc-simulacao.js";
import { materializarBookingsNaTx } from "../lib/bookings.js";
import { materializarCorridasNaTx } from "../lib/corridas.js";
import { materializarEmergenciasNaTx } from "../lib/emergencia.js";
import { materializarIncendiosNaTx } from "../lib/incendios.js";
import { materializarLicencasNaTx } from "../lib/licencas.js";
import { materializarEmprestimosNaTx } from "../lib/bancos.js";
import { materializarEleicoesNaTx } from "../lib/eleicoes.js";
import { materializarCursosNaTx } from "../lib/educacao.js";
import { materializarIncidentesNaTx } from "../lib/seguranca.js";
import { materializarDesastresNaTx } from "../lib/defesa.js";
import { materializarFretesNaTx } from "../lib/transporte.js";
import { materializarPrisoesNaTx } from "../lib/prisional.js";
import { materializarProntuariosEmergenciaNaTx } from "../lib/saude.js";
import { materializarDespachosPoliciaisNaTx, materializarChegadasDespachosPoliciaisNaTx } from "../lib/pol2-despacho.js";
import { materializarProductionNaTx } from "../lib/production.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { gerarCobrancasUtilidadesNaTx } from "../lib/utilidades.js";
import { varrerValidadesLojasNaTx } from "../lib/estoque-lojas.js";
import { liquidarAcordoTx } from "./internet-patrocinios.js";
import { entidadesVisiveisNaTx } from "../lib/percepcao.js";
import { projetarEstadoNpcMapa, projetarGeometriaTrechoNpc, participaCamadaVivaNpc, projetarMapaFileIdDaCampanha } from "../lib/mapa-populacao-mestre.js";
import { caminhosAprovadosValidosEmLoteNaTx } from "../lib/caminhos.js";
import {
  criarMarcadorSchema, editarMarcadorComVersaoSchema, listarMarcadoresMestreNaTx,
  paginaMarcadoresSchema, projetarMarcadoresNaTx, salvarMarcadorNaTx,
} from "../lib/map-markers.js";

const db = getDb();
export const campanhasRouter = Router();
campanhasRouter.use(requireAuth);

const STATUS = ["preparacao", "andamento", "pausada", "concluida", "arquivada"] as const;

const paginaMapaCenaSchema = paginaMarcadoresSchema.extend({
  cursorPersonagens: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limitePersonagens: z.coerce.number().int().min(1).max(100).default(50),
});

const criarSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(4000).optional(),
  system: z.string().max(120).optional(), // texto livre — qualquer sistema de RPG
  // Issue #65: criar já dentro de uma guilda exige ser GM dela (ou ADMIN);
  // o criador vira mestre da campanha — guilda NÃO concede papel de mesa.
  guildId: z.string().optional(),
});

const transporteCampanhaSchema = z.object({
  velocidadeCaminhadaKmh: z.number().finite().min(0.1).max(30).nullable(),
}).strict();

const atualizarSchema = criarSchema.partial().extend({
  status: z.enum(STATUS).optional(),
  coverImage: z.string().max(500).nullable().optional(),
  summary: z.string().max(20000).nullable().optional(),
  transporte: transporteCampanhaSchema.optional(),
});

/** Resolve nomes de guilda em lote para exibição do escopo (Issue #65). */
async function nomesGuildas(ids: (string | null | undefined)[]) {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  if (unicos.length === 0) return new Map<string, string>();
  const rows = await db.select({ id: guilds.id, name: guilds.name }).from(guilds).where(inArray(guilds.id, unicos));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function campanhaPublica(c: typeof campaigns.$inferSelect, guildNome: string | null = null) {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    system: c.system,
    coverImage: c.coverImage,
    status: c.status,
    ownerId: c.ownerId,
    guildId: c.guildId ?? null,
    guildNome,
    settings: c.settings,
    summary: c.summary,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

/** GET /api/campaigns — campanhas onde sou membro ativo/pendente/bloqueado (exceto removido) */
campanhasRouter.get("/", async (req, res) => {
  const rows = await db
    .select({ campaign: campaigns, membership: memberships })
    .from(memberships)
    .innerJoin(campaigns, eq(memberships.campaignId, campaigns.id))
    .where(eq(memberships.userId, req.usuario!.id))
    .orderBy(desc(campaigns.createdAt));
  const nomes = await nomesGuildas(rows.map((r) => r.campaign.guildId));
  const lista = rows
    .filter((r) => r.membership.status !== "removido")
    .map((r) => ({ ...campanhaPublica(r.campaign, nomes.get(r.campaign.guildId ?? "") ?? null), meuPapel: r.membership.role, meuStatus: r.membership.status, meuPermissions: permissoesDe(r.membership) }));
  res.json({ campanhas: lista });
});

/** POST /api/campaigns — qualquer usuário autenticado pode criar; vira mestre */
campanhasRouter.post("/", async (req, res) => {
  const body = criarSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  let guildId: string | null = null;
  if (body.data.guildId) {
    const { ehGM } = await import("../lib/guildas.js");
    const [g] = await db.select().from(guilds).where(eq(guilds.id, body.data.guildId)).limit(1);
    if (!g || g.status !== "ativa") {
      res.status(404).json({ erro: "Guilda não encontrada ou arquivada" });
      return;
    }
    if (!req.usuario!.isAdmin && !(await ehGM(g.id, req.usuario!.id))) {
      res.status(403).json({ erro: "Somente um GM da guilda (ou o ADMIN) pode criar campanhas nela" });
      return;
    }
    guildId = g.id;
  }
  const agora = new Date();
  const campaignId = crypto.randomUUID();
  db.transaction((tx) => {
    tx.insert(campaigns).values({
      id: campaignId,
      name: body.data.name,
      description: body.data.description ?? null,
      system: body.data.system ?? null,
      status: "preparacao",
      ownerId: req.usuario!.id,
      guildId,
      settings: {},
      createdAt: agora,
      updatedAt: agora,
    }).run();
    tx.insert(memberships).values({
      id: crypto.randomUUID(),
      campaignId,
      userId: req.usuario!.id,
      role: "mestre",
      status: "ativo",
      joinedAt: agora,
      createdAt: agora,
      updatedAt: agora,
    }).run();
  });
  const [criada] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  const nomes = await nomesGuildas([criada.guildId]);
  res.status(201).json({ campanha: { ...campanhaPublica(criada, nomes.get(criada.guildId ?? "") ?? null), meuPapel: "mestre", meuStatus: "ativo", meuPermissions: {} } });
});

// ---- Rotas com :campaignId ----

/** GET /api/campaigns/:campaignId — detalhe (qualquer membro não-removido) */
campanhasRouter.get("/:campaignId", async (req, res) => {
  const m = await getMembership(req.params.campaignId, req.usuario!.id);
  if (!m || m.status === "removido" || m.status === "bloqueado") {
    res.status(403).json({ erro: "Sem permissão nesta campanha" });
    return;
  }
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, req.params.campaignId)).limit(1);
  if (!c) {
    res.status(404).json({ erro: "Campanha não encontrada" });
    return;
  }
  const nomes = await nomesGuildas([c.guildId]);
  res.json({ campanha: { ...campanhaPublica(c, nomes.get(c.guildId ?? "") ?? null), meuPapel: m.role, meuStatus: m.status, meuPermissions: permissoesDe(m) } });
});

/** PATCH /api/campaigns/:campaignId — edição e status (somente mestre) */
campanhasRouter.patch("/:campaignId", requirePapel("mestre"), async (req, res) => {
  const body = atualizarSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const dados: Partial<typeof campaigns.$inferInsert> = { updatedAt: new Date() };
  if (body.data.name !== undefined) dados.name = body.data.name;
  if (body.data.description !== undefined) dados.description = body.data.description;
  if (body.data.system !== undefined) dados.system = body.data.system;
  if (body.data.status !== undefined) dados.status = body.data.status;
  if (body.data.coverImage !== undefined) dados.coverImage = body.data.coverImage;
  if (body.data.summary !== undefined) dados.summary = body.data.summary;
  const cid = req.params.campaignId;
  // campaigns.status é entrada do predicado mundo-vivo: mudança de status
  // exige fechamento exato do segmento do relógio lógico NA MESMA TX.
  let statusAnterior: string | undefined;
  let velocidadeCaminhadaAnterior: number | null | undefined;
  if (dados.status !== undefined || body.data.transporte !== undefined) {
    db.transaction((tx) => {
      const [antes] = tx.select({ status: campaigns.status, settings: campaigns.settings }).from(campaigns)
        .where(eq(campaigns.id, cid)).limit(1).all();
      statusAnterior = antes?.status;
      if (body.data.transporte !== undefined) {
        const settingsAtuais = antes?.settings !== null && typeof antes?.settings === "object" && !Array.isArray(antes.settings)
          ? antes.settings as Record<string, unknown> : {};
        const transporteAtual = settingsAtuais.transporte !== null
          && typeof settingsAtuais.transporte === "object" && !Array.isArray(settingsAtuais.transporte)
          ? settingsAtuais.transporte as Record<string, unknown> : {};
        const valorAnterior = transporteAtual.velocidade_caminhada_kmh;
        velocidadeCaminhadaAnterior = typeof valorAnterior === "number" && Number.isFinite(valorAnterior)
          ? valorAnterior : valorAnterior === null ? null : undefined;
        dados.settings = {
          ...settingsAtuais,
          transporte: {
            ...transporteAtual,
            velocidade_caminhada_kmh: body.data.transporte.velocidadeCaminhadaKmh,
          },
        };
      }
      const persistir = () => {
        tx.update(campaigns).set(dados).where(eq(campaigns.id, cid)).run();
      };
      if (dados.status !== undefined) transicionarPredicadoNaTx(tx, cid, persistir);
      else persistir();
    });
  } else {
    await db.update(campaigns).set(dados).where(eq(campaigns.id, cid));
  }
  const [atualizada] = await db.select().from(campaigns).where(eq(campaigns.id, cid)).limit(1);
  // Contrato §3: mudança de status passa a ser auditada (não era —
  // sem trilha, janelas de elegibilidade passadas eram irreconstruíveis).
  if (statusAnterior !== undefined && atualizada?.status !== statusAnterior) {
    await audit(req, "campanha.status", { de: statusAnterior, para: atualizada?.status }, { campaignId: cid });
  }
  if (body.data.transporte !== undefined
    && velocidadeCaminhadaAnterior !== body.data.transporte.velocidadeCaminhadaKmh) {
    await audit(req, "campanha.transporte", {
      velocidadeCaminhadaKmh: {
        de: velocidadeCaminhadaAnterior ?? null,
        para: body.data.transporte.velocidadeCaminhadaKmh,
      },
    }, { campaignId: cid });
  }
  emitirCampanha(cid, "campanha:atualizada", campanhaPublica(atualizada));
  res.json({ campanha: campanhaPublica(atualizada) });
});

// ---------- Relógio lógico de mundo (contrato TG 7271009273) ----------
// GET: leitura pura para a UI do Mestre — {mundoAgora, acumuladoMs, vivo,
// revisaoPendente}. `revisaoPendente` (spec TG 7279270130 §2) = COUNT de
// acordos data_alvo aceitos cuja migração ficou 'revisao_pendente' —
// leitura pura na mesma tx, sem endpoint novo.
campanhasRouter.get("/:campaignId/relogio", requirePapel("mestre"), async (req, res) => {
  const cid = req.params.campaignId;
  const r = await db.transaction((tx) => {
    const agoraMs = Date.now();
    const [linha] = tx.select().from(campaignRelogioMundo)
      .where(eq(campaignRelogioMundo.campaignId, cid)).limit(1).all();
    const seg = linha?.vivo && linha.segmentoInicioMs != null
      ? Math.max(0, agoraMs - linha.segmentoInicioMs) : 0;
    const [rev] = tx.select({ n: sql<number>`count(*)` }).from(internetPatrocinios)
      .where(and(
        eq(internetPatrocinios.campaignId, cid),
        eq(internetPatrocinios.condicaoTipo, "data_alvo"),
        eq(internetPatrocinios.estado, "aceito"),
        eq(internetPatrocinios.migracaoEstado, "revisao_pendente"),
      )).all();
    const mundoAgora = (linha?.acumuladoMs ?? 0) + seg;
    return {
      mundoAgora,
      acumuladoMs: linha?.acumuladoMs ?? 0,
      vivo: !!linha?.vivo,
      revisaoPendente: rev?.n ?? 0,
      // FASE-TEMPO (TG #522): fase canônica calculada no servidor —
      // UI e regras de espécie usam a mesma fonte.
      fase: faseTemporalMundo(mundoAgora),
    };
  });
  res.json(r);
});

// N-MAPA-2 (#522, contrato TG 7518184928): mapa por personagem —
// projeção de alcance perceptível do PRÓPRIO personagem do caller
// (jogador) ou visão administrativa do Mestre (?visao=mestre).
// Sem gate de Internet (mapa não é serviço digital); acesso =
// personagem ativo pertencente ao membership do caller, ou qualquer
// personagem da campanha para o mestre. especiesConhecidas vazio
// para jogador — espécie nunca auto-revelada (regra #543).
// Inclui `fase` temporal do mundo na mesma tx (projeção fresca,
// sem cache). Proibido: união de visões, needs/dinheiro/segredos.
campanhasRouter.get("/:campaignId/mapa", async (req, res) => {
  const cid = req.params.campaignId;
  const personagemId = typeof req.query.personagem === "string" ? req.query.personagem : null;
  if (!personagemId) { res.status(400).json({ erro: "personagem_obrigatorio" }); return; }
  const pagina = paginaMapaCenaSchema.safeParse(req.query);
  if (!pagina.success) { res.status(400).json({ erro: "paginacao_mapa_cena_invalida" }); return; }

  // Membership, titularidade da ficha e projeção são avaliadas no mesmo
  // snapshot SQLite. Rebaixamento/bloqueio concorrente não pode ocorrer
  // entre um check fora da TX e a leitura dos dados perceptíveis.
  const saida = db.transaction((tx) => {
    const membership = tx.select({
      id: memberships.id, role: memberships.role, status: memberships.status,
    }).from(memberships).where(and(
      eq(memberships.campaignId, cid),
      eq(memberships.userId, req.usuario!.id),
    )).limit(1).all()[0];
    if (!membership || membership.status !== "ativo") {
      return { ok: false as const, status: 403, erro: "Sem acesso" };
    }

    const ehMestre = membership.role === "mestre";
    const p = tx.select({
      id: characters.id, status: characters.status,
      isNpc: characters.isNpc, membershipId: characters.membershipId,
    }).from(characters).where(and(
      eq(characters.id, personagemId),
      eq(characters.campaignId, cid),
    )).limit(1).all()[0];
    if (!p) return { ok: false as const, status: 404, erro: "Personagem não encontrado" };
    if (p.status === "arquivado") {
      return { ok: false as const, status: 409, erro: "personagem_arquivado" };
    }

    // Só Mestre consulta visão administrativa; habitante exige jogador
    // ativo + ficha própria não-NPC pertencente à membership atual.
    const visaoMestre = req.query.visao === "mestre";
    if (visaoMestre && !ehMestre) {
      return { ok: false as const, status: 403, erro: "visao_mestre_proibida" };
    }
    if (!ehMestre && (membership.role !== "jogador" || p.isNpc || p.membershipId !== membership.id)) {
      return { ok: false as const, status: 403, erro: "Sem acesso" };
    }

    const proj = entidadesVisiveisNaTx(tx, {
      campaignId: cid,
      characterId: personagemId,
      opcoes: {
        ...(visaoMestre ? { visaoMestre: true } : {}),
        membershipIds: [req.usuario!.id, membership.id],
        cursorPersonagens: pagina.data.cursorPersonagens,
        limitePersonagens: pagina.data.limitePersonagens,
      },
    });
    if (!proj) return { ok: false as const, status: 404, erro: "Personagem não perceptível" };
    const marcadores = visaoMestre
      ? listarMarcadoresMestreNaTx(tx, cid, pagina.data)
      : projetarMarcadoresNaTx(
        tx, cid, personagemId, proj.alcance, pagina.data, [req.usuario!.id, membership.id],
      );
    return {
      ok: true as const,
      resposta: {
        ...proj, ...marcadores,
        fase: faseTemporalMundo(mundoAgoraNaTx(tx, cid)),
        visao: visaoMestre ? "mestre" as const : "habitante" as const,
      },
    } as const;
  });
  if (!saida.ok) { res.status(saida.status).json({ erro: saida.erro }); return; }
  res.json(saida.resposta);

});

// Visão administrativa paginada de toda a população NPC da campanha.
// Só Mestre: posições são exclusivamente currentPlaceId + coordenadas reais do world_place.
// Fichas, dinheiro, memórias e outros dados privados nunca são projetados.
const paginaPopulacaoMestreSchema = z.object({
  cursor: z.string().trim().min(1).max(80).optional(),
  limite: z.coerce.number().int().min(1).max(200).default(100),
  busca: z.string().trim().max(120).optional(),
}).strict();

campanhasRouter.get("/:campaignId/mapa/populacao", requirePapel("mestre"), (req, res) => {
  const pagina = paginaPopulacaoMestreSchema.safeParse(req.query);
  if (!pagina.success) {
    res.status(400).json({ erro: "paginacao_populacao_invalida" });
    return;
  }

  const { cursor, limite, busca } = pagina.data;
  const resposta = db.transaction((tx) => {
    const condicoes = [
      eq(characters.campaignId, req.params.campaignId),
      eq(characters.isNpc, true),
      ...(cursor ? [gt(characters.id, cursor)] : []),
    ];
    if (busca) {
      // Busca literal em toda a campanha: não trata %, _ ou barra invertida
      // como curingas. Dados JSON malformados não interrompem a consulta.
      const termo = "%" + busca.replace(/[\\%_]/g, (char) => `\\${char}`) + "%";
      const filtroBusca = or(
        eq(characters.id, busca),
        sql`${characters.name} LIKE ${termo} ESCAPE '\\'`,
        sql`CASE WHEN json_valid(${characters.data}) THEN json_extract(${characters.data}, '$.__simulacao.acao') END LIKE ${termo} ESCAPE '\\'`,
        sql`CASE WHEN json_valid(${characters.data}) THEN json_extract(${characters.data}, '$.__simulacao.motivo') END LIKE ${termo} ESCAPE '\\'`,
        sql`EXISTS (
          SELECT 1 FROM world_places AS mapa_populacao_lugar
          WHERE mapa_populacao_lugar.id = ${characters.currentPlaceId}
            AND mapa_populacao_lugar.campaign_id = ${req.params.campaignId}
            AND mapa_populacao_lugar.nome LIKE ${termo} ESCAPE '\\'
        )`,
      );
      if (filtroBusca) condicoes.push(filtroBusca);
    }
    const linhas = tx.select({
      id: characters.id,
      nome: characters.name,
      status: characters.status,
      currentPlaceId: characters.currentPlaceId,
      data: characters.data,
    }).from(characters).where(and(...condicoes))
      .orderBy(asc(characters.id)).limit(limite + 1).all();

    const temMais = linhas.length > limite;
    const paginaNpcs = linhas.slice(0, limite);
    const estadosBase = paginaNpcs.map((npc) => ({
      npc,
      estado: projetarEstadoNpcMapa(npc.data, npc.currentPlaceId),
    }));
    const entradasCaminho = estadosBase.flatMap(({ npc, estado }) => {
      if (estado.deslocamento?.status !== "em_transito"
        || !npc.currentPlaceId
        || !estado.deslocamento.destinoPlaceId
        || !estado.deslocamento.proximoPlaceId) return [];
      const raiz = npc.data !== null && typeof npc.data === "object" && !Array.isArray(npc.data)
        ? npc.data as Record<string, unknown> : {};
      const viagem = raiz.__viagem !== null && typeof raiz.__viagem === "object" && !Array.isArray(raiz.__viagem)
        ? raiz.__viagem as Record<string, unknown> : {};
      return [{
        chave: npc.id,
        origemId: npc.currentPlaceId,
        destinoId: estado.deslocamento.destinoPlaceId,
        snapshot: { placeIds: viagem.placeIds, routeIds: viagem.routeIds },
      }];
    });
    // Uma única leitura agrupada de todos os lugares/arestas usados pelas
    // viagens da página, em vez de duas ou mais consultas para cada NPC.
    const caminhos = caminhosAprovadosValidosEmLoteNaTx(
      tx, req.params.campaignId, entradasCaminho, true,
    );
    const estados = estadosBase.map(({ npc, estado }) => {
      let proximaParadaId: string | null = null;
      let geometriaTrecho = null as ReturnType<typeof projetarGeometriaTrechoNpc>;
      if (estado.deslocamento?.status === "em_transito"
        && estado.deslocamento.proximoPlaceId
        && caminhos.validos.has(npc.id)) {
        proximaParadaId = estado.deslocamento.proximoPlaceId;
        const raiz = npc.data !== null && typeof npc.data === "object" && !Array.isArray(npc.data)
          ? npc.data as Record<string, unknown> : {};
        const viagem = raiz.__viagem !== null && typeof raiz.__viagem === "object" && !Array.isArray(raiz.__viagem)
          ? raiz.__viagem as Record<string, unknown> : {};
        const routeIds = Array.isArray(viagem.routeIds) ? viagem.routeIds : [];
        const passo = typeof viagem.passo === "number" && Number.isSafeInteger(viagem.passo)
          ? viagem.passo : -1;
        const routeId = routeIds[passo];
        const aresta = typeof routeId === "string" ? caminhos.arestasPorId.get(routeId) : undefined;
        if (aresta && npc.currentPlaceId) {
          geometriaTrecho = projetarGeometriaTrechoNpc(
            aresta, npc.currentPlaceId, proximaParadaId,
          );
        }
      }
      return { npc, estado, proximaParadaId, geometriaTrecho };
    });
    const idsLugares = [...new Set(estados.flatMap(({ npc, estado, proximaParadaId }) => [
      npc.currentPlaceId,
      estado.deslocamento?.destinoPlaceId ?? null,
      proximaParadaId,
    ].filter((id): id is string => typeof id === "string" && id.length > 0)))];

    const lugares = idsLugares.length > 0
      ? tx.select({
          id: worldPlaces.id,
          nome: worldPlaces.nome,
          tipo: worldPlaces.tipo,
          territoryId: worldPlaces.territoryId,
          posX: worldPlaces.posX,
          posY: worldPlaces.posY,
          mapaFileId: worldPlaces.mapaFileId,
          arquivado: worldPlaces.arquivado,
        }).from(worldPlaces).where(and(
          eq(worldPlaces.campaignId, req.params.campaignId),
          inArray(worldPlaces.id, idsLugares),
        )).all()
      : [];
    const lugarPorId = new Map(lugares.map((lugar) => [lugar.id, lugar]));
    // Nunca propagar IDs de arquivos de outra campanha pela projeção global
    // (nem em lugarAtual/destino/próxima parada, nem na geometria da viagem).
    const idsMapaReferenciados = [...new Set([
      ...lugares.map((lugar) => lugar.mapaFileId),
      ...estados.map(({ geometriaTrecho }) => geometriaTrecho?.mapaFileId ?? null),
    ].filter((id): id is string => typeof id === "string" && id.length > 0))];
    const arquivosMapaDaCampanha = new Set(idsMapaReferenciados.length > 0
      ? tx.select({ id: files.id }).from(files).where(and(
          eq(files.campaignId, req.params.campaignId),
          inArray(files.id, idsMapaReferenciados),
        )).all().map((arquivo) => arquivo.id)
      : []);
    const projetarLugar = (lugar: (typeof lugares)[number] | null | undefined) => lugar
      ? {
          ...lugar,
          mapaFileId: projetarMapaFileIdDaCampanha(lugar.mapaFileId, arquivosMapaDaCampanha),
        }
      : null;

    const npcs = estados.map(({ npc, estado, proximaParadaId, geometriaTrecho }) => ({
      id: npc.id,
      nome: npc.nome,
      status: npc.status,
      participaCamadaViva: participaCamadaVivaNpc(
        npc.status,
        npc.data,
        !!(npc.currentPlaceId && lugarPorId.get(npc.currentPlaceId)?.arquivado),
      ),
      lugarAtual: npc.currentPlaceId ? projetarLugar(lugarPorId.get(npc.currentPlaceId)) : null,
      atividade: estado.atividade,
      deslocamento: estado.deslocamento ? {
        ...estado.deslocamento,
        proximoPlaceId: proximaParadaId,
        totalEtapas: proximaParadaId ? estado.deslocamento.totalEtapas : null,
        destino: estado.deslocamento.destinoPlaceId
          ? projetarLugar(lugarPorId.get(estado.deslocamento.destinoPlaceId))
          : null,
        proximaParada: proximaParadaId
          ? projetarLugar(lugarPorId.get(proximaParadaId))
          : null,
        geometriaTrecho: geometriaTrecho && projetarMapaFileIdDaCampanha(geometriaTrecho.mapaFileId, arquivosMapaDaCampanha)
          ? geometriaTrecho : null,
      } : null,
    }));

    return {
      npcs,
      proximoCursor: temMais ? paginaNpcs[paginaNpcs.length - 1]?.id ?? null : null,
      temMais,
      limite,
    };
  });

  res.json(resposta);
});

// Sem personagem obrigatório para operação administrativa no editor.
campanhasRouter.get("/:campaignId/mapa/marcadores", requirePapel("mestre"), (req, res) => {
  const pagina = paginaMarcadoresSchema.safeParse(req.query);
  if (!pagina.success) { res.status(400).json({ erro: "paginacao_marcadores_invalida" }); return; }
  const resposta = db.transaction((tx) => listarMarcadoresMestreNaTx(tx, req.params.campaignId, pagina.data));
  res.json(resposta);
});

campanhasRouter.post("/:campaignId/mapa/marcadores", requirePapel("mestre"), (req, res) => {
  const body = criarMarcadorSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "marcador_invalido" }); return; }
  const resposta = db.transaction((tx) => salvarMarcadorNaTx(tx, req.params.campaignId, req.usuario!.id, body.data));
  if ("erro" in resposta) { res.status(resposta.status).json({ erro: resposta.erro }); return; }
  emitirCampanha(req.params.campaignId, "mapa:atualizado", {});
  res.status(201).json(resposta.marcador);
});

campanhasRouter.patch("/:campaignId/mapa/marcadores/:marcadorId", requirePapel("mestre"), (req, res) => {
  const body = editarMarcadorComVersaoSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "marcador_invalido" }); return; }
  const { expectedUpdatedAt, ...dados } = body.data;
  const resposta = db.transaction((tx) => salvarMarcadorNaTx(
    tx, req.params.campaignId, req.usuario!.id, dados, req.params.marcadorId, expectedUpdatedAt,
  ));
  if ("erro" in resposta) { res.status(resposta.status).json({ erro: resposta.erro }); return; }
  emitirCampanha(req.params.campaignId, "mapa:atualizado", {});
  res.json(resposta.marcador);
});

// POL-1 (#522, contrato TG 7678118205): denúncia → registro.
// Jogador registra em nome do PRÓPRIO personagem ativo; NPC entra
// depois via registrarDenunciaNaTx (POL-1b). Relato = afirmação,
// status 'recebida', idempotente por requestId, anti-flood por janela
// de mundo (settings.denuncias.intervaloHorasMundo, default 4h).
// anonima omite identidade do evento civil — Mestre lê a tabela direto.
const denunciaSchema = z.object({
  personagemId: z.string().trim().min(1).max(80),
  relato: z.string().trim().min(1).max(DENUNCIA_RELATO_MAX),
  tipoOcorrencia: z.string().trim().min(1).max(80),
  localPlaceId: z.string().trim().min(1).max(80).optional(),
  ocorridoEmMundoMs: z.number().int().nonnegative().optional(),
  anonima: z.boolean().optional(),
  conhecimentos: z.unknown().optional(),
  requestId: z.string().trim().min(1).max(120),
}).strict();

campanhasRouter.post("/:campaignId/denuncias", async (req, res) => {
  const cid = req.params.campaignId;
  const body = denunciaSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  try {
    const r = await db.transaction((tx) => {
      // Revalida autorização e titularidade no mesmo snapshot da gravação.
      const [p] = tx.select().from(characters).where(and(
        eq(characters.id, body.data.personagemId),
        eq(characters.campaignId, cid),
      )).limit(1).all();
      if (!p || p.isNpc || p.status === "arquivado") {
        throw new DenunciaErro("personagem_sem_acesso", 403);
      }
      if (!personagemDoUsuarioNaTx(tx, cid, p.id, req.usuario!.id)) {
        throw new DenunciaErro("personagem_de_outro_jogador", 403);
      }
      const [membershipDono] = tx.select({
        userId: memberships.userId, role: memberships.role, status: memberships.status,
      }).from(memberships).where(and(
        eq(memberships.id, p.membershipId),
        eq(memberships.campaignId, cid),
      )).limit(1).all();
      if (!membershipDono || membershipDono.userId !== req.usuario!.id
        || membershipDono.status !== "ativo" || membershipDono.role !== "jogador") {
        throw new DenunciaErro("sem_permissao_para_denunciar", 403);
      }
      return registrarDenunciaNaTx(tx, cid, {
        characterId: p.id, relato: body.data.relato, tipoOcorrencia: body.data.tipoOcorrencia,
        localPlaceId: body.data.localPlaceId ?? null, ocorridoEmMundoMs: body.data.ocorridoEmMundoMs ?? null,
        anonima: body.data.anonima ?? false, conhecimentos: body.data.conhecimentos,
        requestId: body.data.requestId, actorId: req.usuario!.id, origemTipo: "jogador",
      });
    });
    res.status(r.replay ? 200 : 201).json({
      ok: true, replay: r.replay,
      denuncia: {
        id: r.denuncia.id, status: r.denuncia.status,
        tipoOcorrencia: r.denuncia.tipoOcorrencia,
        registradoEmMundoMs: r.denuncia.registradoEmMundoMs,
      },
    });
  } catch (e) {
    if (e instanceof DenunciaErro) { res.status(e.status).json({ erro: e.codigo }); return; }
    throw e;
  }
});

// Avanço manual do tempo de mundo (contrato §4): ação deliberada e
// auditada do Mestre — acumulado += duracao_ms. NÃO reativa
// pausa/concluída (exige mundoVivoAtivoNaTx) e não é tick automático.
// Idempotente por comandoId. Após o commit, acordos data_alvo que
// maturaram DENTRO do salto liquidam ordenados por em_mundo asc,
// cada um em tx própria (CAS+requestId — zero duplicata).
const avancarRelogioSchema = z.object({
  tipo: z.enum(["proximo_dia", "periodo"]),
  periodo: z.object({
    horas: z.number().int().min(0).max(24 * 30).optional(),
    dias: z.number().int().min(0).max(30).optional(),
  }).strict().optional(),
  comandoId: z.string().min(1).max(120),
}).strict();

campanhasRouter.post("/:campaignId/relogio/avancar", requirePapel("mestre"), async (req, res) => {
  const body = avancarRelogioSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const cid = req.params.campaignId;
  let duracaoMs: number;
  if (body.data.tipo === "proximo_dia") {
    duracaoMs = DIA_MUNDO_MS;
  } else {
    const p = body.data.periodo ?? {};
    duracaoMs = (p.dias ?? 0) * DIA_MUNDO_MS + (p.horas ?? 0) * 60 * 60 * 1000;
  }
  if (duracaoMs <= 0 || duracaoMs > TETO_AVANCO_MS) {
    res.status(400).json({ erro: "duracao_invalida", detalhe: "período vazio ou acima do teto de 30 dias de mundo" });
    return;
  }

  let r: AvancoRelogio;
  let npcSim: TelemetriaSimulacaoNpc | null = null;
  const torporResultado: { valor?: ResultadoTorporMaterializado } = {};
  try {
    r = db.transaction((tx) => {
      const res = avancarTempoNaTx(tx, cid, duracaoMs, body.data.comandoId, req.usuario!.id, body.data.tipo);
      // F6d (#411): materializa obrigações de folha da campanha até o
      // novo mundo NA MESMA TX — INSERT-if-absent por
      // (employment_id,period_index); replay não avança o relógio e a
      // geração é idempotente, então roda incondicionalmente.
      gerarObrigacoesFolhaNaTx(tx, cid, null);
      // B+C (#286): produção — fila→producao e producao→concluido
      // materializam NA MESMA TX do avanço; outputs entregues uma
      // única vez (transição de status é o gate idempotente).
      materializarProductionNaTx(tx, cid, mundoAgoraNaTx(tx, cid), (e) =>
        registrarEventoCivil(tx, e));
      // F1 (#286): status temporal de reservas — expirada/em_curso
      // materializados no MESMO avanço (idempotente, nunca leitura).
      materializarBookingsNaTx(tx, cid, mundoAgoraNaTx(tx, cid));
      // F9g-1 (#411): corridas — expirada por aceite vencido e
      // no_show por janela de embarque; no_show_passageiro tenta a
      // tarifa integral fail-soft (cobranca_pendente se sem saldo).
      materializarCorridasNaTx(tx, cid, mundoAgoraNaTx(tx, cid), ({ acao, ride }) =>
        registrarEventoCivil(tx, {
          campaignId: cid, acao: acao as never, entidade: "ride_request" as never,
          entidadeId: ride.id, antes: null,
          depois: {
            status: ride.status,
            passageiroCharacterId: ride.passageiroCharacterId,
            motoristaCharacterId: ride.motoristaCharacterId,
            origemPlaceId: ride.origemPlaceId,
            destinoPlaceId: ride.destinoPlaceId,
          },
        }));
      // C-V2 (#411): emergências — despacho de NPC livre e resolução
      // após N ticks (settings.regras.emergencia_tempo_resolucao,
      // default 3); rateio de custo fail-soft nunca aborta o avanço.
      materializarEmergenciasNaTx(tx, cid, mundoAgoraNaTx(tx, cid), ({ acao, call }) =>
        registrarEventoCivil(tx, {
          campaignId: cid, acao: acao as never, entidade: "emergency_call" as never,
          entidadeId: call.id, antes: null,
          depois: { status: call.status, tipo: call.tipo, placeId: call.placeId },
        }));
      // RESGATE-5: fogo, fumaça, calor e gases evoluem em passos do relógio
      // apenas nos locais/perfis e conexões físicas configurados pelo Mestre.
      materializarIncendiosNaTx(tx, cid, mundoAgoraNaTx(tx, cid));
      // C-V1 (#411, adjudicação TG 7362279760): chamada 'medica'
      // resolvida gera prontuário na mesma tx — idempotente por
      // requestId; backfill lazy cobre históricas.
      materializarProntuariosEmergenciaNaTx(tx, cid);
      // C-L2 (#411): licenças aprovadas com validade vencida →
      // 'vencida' (derivado, sem evento — V1 não bloqueia operação).
      materializarLicencasNaTx(tx, cid, mundoAgoraNaTx(tx, cid));
      // C-B1 (#411): parcelas de empréstimos vencidas — débito
      // mutuário/crédito banco; inadimplência → 'vencido' + evento
      // civil RESTRITO (domínio privado).
      materializarEmprestimosNaTx(tx, cid, mundoAgoraNaTx(tx, cid), ({ acao, loan }) =>
        registrarEventoCivil(tx, {
          campaignId: cid, acao: acao as never, entidade: "bank_loan" as never,
          entidadeId: loan.id, antes: null,
          depois: { status: loan.status, pagoCents: loan.pagoCents, parcelas: loan.parcelas },
        }));
      // C-E1 (#411): eleições — convocatoria→votacao e apuração em
      // fim_mundo_ms (evento + diário emitidos dentro da lib, mesma tx).
      materializarEleicoesNaTx(tx, cid, mundoAgoraNaTx(tx, cid));
      materializarCursosNaTx(tx, cid, mundoAgoraNaTx(tx, cid));
      // C-S1 (#411): incidentes — despacho de NPC guarda e resolução
      // após N ticks (settings.regras.seguranca_tempo_resolucao,
      // default 3); rateio fail-soft nunca aborta o avanço.
      materializarIncidentesNaTx(tx, cid, mundoAgoraNaTx(tx, cid), ({ acao, incidente }) =>
        registrarEventoCivil(tx, {
          campaignId: cid, acao: acao as never, entidade: "security_incident" as never,
          entidadeId: incidente.id, antes: null,
          depois: { status: incidente.status, tipo: incidente.tipo, gravidade: incidente.gravidade, placeId: incidente.placeId },
        }));
      // POL-2B: após materializar C-V2/C-S1, reservar equipes e ativos policiais
       // de forma idempotente dentro da mesma transação do relógio.
       materializarDespachosPoliciaisNaTx(tx, cid, mundoAgoraNaTx(tx, cid));
       // I1 (#286): cobranças utility_* das utilities cobranca_ativa —
      // idempotente por requestId determinístico; sem tributo
      // configurado simplesmente não gera (valor nunca hardcoded).
      // C-DC1 (#411): desastres com fim_mundo_ms vencido →
      // 'encerrado' + rateio de custo fail-soft.
      materializarDesastresNaTx(tx, cid, mundoAgoraNaTx(tx, cid), ({ acao, desastre }) =>
        registrarEventoCivil(tx, {
          campaignId: cid, acao: acao as never, entidade: "disaster" as never,
          entidadeId: desastre.id, antes: null,
          depois: { status: desastre.status, tipo: desastre.tipo, territoryId: desastre.territoryId },
        }));
      // C-T2 (#411): fretes em_transito com fim_previsto vencido →
      // entregue + pagamento contratante→motorista (fail-soft —
      // cobranca_pendente nunca aborta o avanço).
      materializarFretesNaTx(tx, cid, mundoAgoraNaTx(tx, cid), ({ acao, frete }) =>
        registrarEventoCivil(tx, {
          campaignId: cid, acao: acao as never, entidade: "freight_job" as never,
          entidadeId: frete.id, antes: null,
          depois: { status: frete.status, cargaTipo: frete.cargaTipo, origemPlaceId: frete.origemPlaceId, destinoPlaceId: frete.destinoPlaceId },
        }));
      // C-P1 (#411): custódias ativas — dia de mundo decorrido →
      // faltam_dias--; fim_previsto/faltam=0 → soltura automática +
      // evento (fail-soft — nunca aborta o avanço).
      materializarPrisoesNaTx(tx, cid, mundoAgoraNaTx(tx, cid), ({ acao, prisao }) =>
        registrarEventoCivil(tx, {
          campaignId: cid, acao: acao as never, entidade: "prison_record" as never,
          entidadeId: prisao.id, antes: null,
          depois: { status: prisao.status, characterId: prisao.characterId, unidadePlaceId: prisao.unidadePlaceId },
        }));
      // NEC-F1 (#286, contrato TG 7390227384): decaimento de
      // necessidades fisiológicas no MESMO avanço — âncora por
      // personagem, congela sem mundo ativo, colapso = evento civil
      // nunca kill. Idempotente por âncora.
      materializarNecessidadesNaTx(tx, cid, mundoAgoraNaTx(tx, cid), (e) =>
        registrarEventoCivil(tx, e));
      // ESP-R1 (#522): regeneração natural de Lobisomem — uma rolagem
      // 1D4 por hora completa de mundo, HP máximo como teto e sem
      // ressuscitar personagem morto. Só o avanço novo materializa;
      // replay já foi aplicado atomicamente na transação original.
      if (!res.replay) {
        materializarRegeneracaoLobisomemNaTx(tx, cid, res.mundoAntes, res.mundoDepois);
        // N-VAMP: noites completas e despertar são materializados no mesmo
        // avanço do relógio; sem timer paralelo, sem catch-up offline.
        torporResultado.valor = materializarTorporVampiricoNaTx(tx, cid, res.mundoDepois);
        // N-VIVO-1 (#522, contrato TG 7506791566): fatia orçamentada
        // de NPCs ativos — ação V1 = ocioso(motivo), cursor round-robin
        // em campaigns.settings, telemetria exposta na resposta.
        npcSim = materializarSimulacaoNpcNaTx(tx, cid, res.mundoDepois);
         // Chegada policial só é confirmada após o motor NPC atualizar currentPlaceId.
         materializarChegadasDespachosPoliciaisNaTx(tx, cid, res.mundoDepois);
      }
      gerarCobrancasUtilidadesNaTx(tx, cid);
      // E1 (#286): validade de estoque de lojas no mesmo avanço —
      // idempotente via data.perdido_em_mundo_ms.
      varrerValidadesLojasNaTx(tx, cid);
      return res;
    });
  } catch (e) {
    if (String(e).includes("mundo_inativo")) { res.status(409).json({ erro: "mundo_inativo" }); return; }
    throw e;
  }

  if (r.replay) { res.status(200).json({ ...(r.resultado as object), replay: true }); return; }
  for (const characterId of torporResultado.valor?.despertados ?? []) {
    emitirCampanha(cid, "personagens:atualizados", { characterId });
  }

  // Pós-commit: data_alvo que maturaram DENTRO do salto, ordenados por
  // em_mundo asc — cada um em tx própria (CAS+requestId, zero duplicata).
  // Nenhum lote de catch-up: cada consumidor processa só o próprio alvo.
  const maturados = await db.select().from(internetPatrocinios).where(and(
    eq(internetPatrocinios.campaignId, cid),
    eq(internetPatrocinios.estado, "aceito"),
    eq(internetPatrocinios.condicaoTipo, "data_alvo"),
    isNotNull(internetPatrocinios.emMundoMs),
    gt(internetPatrocinios.emMundoMs, r.mundoAntes),
    lte(internetPatrocinios.emMundoMs, r.mundoDepois),
  )).orderBy(asc(internetPatrocinios.emMundoMs));
  let liquidou = false;
  for (const a of maturados) {
    try {
      const ok = db.transaction((tx) => {
        const [fresco] = tx.select().from(internetPatrocinios)
          .where(eq(internetPatrocinios.id, a.id)).limit(1).all();
        return !!fresco && liquidarAcordoTx(tx, fresco, req.usuario!.id, cid, new Date());
      });
      if (ok) liquidou = true;
    } catch { /* transitório — próximo gatilho retenta */ }
  }
  if (liquidou) emitirCampanha(cid, "patrimonio:atualizado", {});
  // Invalidação sem payload: a cena consulta novamente a projeção por personagem,
  // incluindo qualquer deslocamento de NPC materializado neste avanço.
  emitirCampanha(cid, "mundo:avancado", {});
  res.status(200).json({
    ok: true, mundoAntes: r.mundoAntes, mundoDepois: r.mundoDepois, duracaoMs,
    replay: false, npcSim,
    torpor: torporResultado.valor ? {
      examinados: torporResultado.valor.examinados,
      despertados: torporResultado.valor.despertados.length,
      aguardandoSangue: torporResultado.valor.aguardandoSangue.length,
      bloqueados: torporResultado.valor.bloqueados,
    } : null,
  });
});

// ---- Participantes ----

function textoUsuarioParaBuscaSql(
  coluna: typeof users.displayName | typeof users.username,
) {
  let expressao = sql`lower(coalesce(${coluna}, ''))`;
  const acentos: readonly (readonly [string, string])[] = [
    ["Á", "á"], ["À", "à"], ["Â", "â"], ["Ã", "ã"], ["Ä", "ä"],
    ["É", "é"], ["È", "è"], ["Ê", "ê"], ["Ë", "ë"],
    ["Í", "í"], ["Ì", "ì"], ["Î", "î"], ["Ï", "ï"],
    ["Ó", "ó"], ["Ò", "ò"], ["Ô", "ô"], ["Õ", "õ"], ["Ö", "ö"],
    ["Ú", "ú"], ["Ù", "ù"], ["Û", "û"], ["Ü", "ü"], ["Ç", "ç"],
  ];
  for (const [maiuscula, minuscula] of acentos) {
    expressao = sql`replace(${expressao}, ${maiuscula}, ${minuscula})`;
  }
  return expressao;
}


/** GET /api/campaigns/:campaignId/members — lista participantes com dados do usuário.
 *  Sem parâmetros mantém o contrato legado. A busca paginada é usada por
 *  seletores que precisam encontrar um membro sem baixar a campanha inteira. */
campanhasRouter.get("/:campaignId/members", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const buscaRaw = req.query.busca;
  const limiteRaw = req.query.limite;
  const offsetRaw = req.query.offset;
  const idsRaw = req.query.ids;
  const usuariosRaw = req.query.usuarios;
  const somenteAtivos = req.query.somenteAtivos === "1";
  const somenteElegiveis = req.query.somenteElegiveis === "1";
  const excluirRemovidos = req.query.excluirRemovidos === "1";
  const consultaSobDemanda = buscaRaw !== undefined || limiteRaw !== undefined
    || offsetRaw !== undefined || idsRaw !== undefined || usuariosRaw !== undefined
    || req.query.somenteAtivos !== undefined || req.query.somenteElegiveis !== undefined
    || req.query.excluirRemovidos !== undefined;

  const mapearMembros = (rows: { membership: typeof memberships.$inferSelect; user: typeof users.$inferSelect }[]) =>
    rows.map((r) => ({
      membershipId: r.membership.id,
      userId: r.membership.userId,
      username: r.user.username,
      displayName: r.user.displayName,
      email: r.user.email,
      role: r.membership.role,
      status: r.membership.status,
      permissions: r.membership.permissions,
      joinedAt: r.membership.joinedAt,
      ehEu: r.membership.userId === req.usuario!.id,
    }));

  // Compatibilidade: consumidores existentes continuam recebendo o contrato
  // completo quando não solicitam busca/paginação.
  if (!consultaSobDemanda) {
    const rows = await db
      .select({ membership: memberships, user: users })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(eq(memberships.campaignId, req.params.campaignId))
      .orderBy(memberships.joinedAt);
    res.json({ membros: mapearMembros(rows) });
    return;
  }

  const busca = typeof buscaRaw === "string" ? buscaRaw.trim() : "";
  const limite = limiteRaw === undefined ? 30 : Number(limiteRaw);
  const offset = offsetRaw === undefined ? 0 : Number(offsetRaw);
  if ((buscaRaw !== undefined && typeof buscaRaw !== "string")
    || (limiteRaw !== undefined && (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)))
    || (offsetRaw !== undefined && (typeof offsetRaw !== "string" || !/^\d+$/.test(offsetRaw)))
    || (req.query.somenteAtivos !== undefined && req.query.somenteAtivos !== "1")
    || (req.query.somenteElegiveis !== undefined && req.query.somenteElegiveis !== "1")
    || (req.query.excluirRemovidos !== undefined && req.query.excluirRemovidos !== "1")
    || !Number.isSafeInteger(limite) || limite < 1 || limite > 50
    || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000
    || busca.length > 120) {
    res.status(400).json({ erro: "busca_ou_paginacao_invalida", limiteMaximo: 50 });
    return;
  }

  const filtros = [eq(memberships.campaignId, req.params.campaignId)];
  let ids: string[] | null = null;
  if (idsRaw !== undefined) {
    if (typeof idsRaw !== "string") {
      res.status(400).json({ erro: "ids_invalidos", limiteMaximo: 100 });
      return;
    }
    ids = [...new Set(idsRaw.split(",").map((id) => id.trim()))];
    if (!ids.length || ids.length > 100 || ids.some((id) => !id || id.length > 128)) {
      res.status(400).json({ erro: "ids_invalidos", limiteMaximo: 100 });
      return;
    }
    filtros.push(inArray(memberships.id, ids));
  }
  let usuarios: string[] | null = null;
  if (usuariosRaw !== undefined) {
    if (typeof usuariosRaw !== "string") {
      res.status(400).json({ erro: "usuarios_invalidos", limiteMaximo: 100 });
      return;
    }
    usuarios = [...new Set(usuariosRaw.split(",").map((id) => id.trim()))];
    if (!usuarios.length || usuarios.length > 100 || usuarios.some((id) => !id || id.length > 128)) {
      res.status(400).json({ erro: "usuarios_invalidos", limiteMaximo: 100 });
      return;
    }
    filtros.push(inArray(memberships.userId, usuarios));
  }
  // Filtros são cumulativos: elegibilidade significa membro ativo e não Mestre.
  if (somenteAtivos || somenteElegiveis) filtros.push(eq(memberships.status, "ativo"));
  if (excluirRemovidos) filtros.push(ne(memberships.status, "removido"));
  if (somenteElegiveis) filtros.push(ne(memberships.role, "mestre"));

  if (busca) {
    // SQLite lower()/LIKE não fazem case-folding de acentos sem ICU.
    // Reproduzimos o comportamento unicode esperado e escapamos curingas
    // para %, _ e barra invertida serem pesquisados como texto literal.
    const q = busca.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`);
    const termo = `%${q}%`;
    const nome = textoUsuarioParaBuscaSql(users.displayName);
    const usuario = textoUsuarioParaBuscaSql(users.username);
    filtros.push(or(
      sql`${nome} LIKE ${termo} ESCAPE '\\'`,
      sql`${usuario} LIKE ${termo} ESCAPE '\\'`,
    )!);
  }

  const rows = await db.select({ membership: memberships, user: users })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(and(...filtros))
    .orderBy(asc(memberships.joinedAt), asc(memberships.id))
    .limit(ids || usuarios ? 100 : limite + 1)
    .offset(ids || usuarios ? 0 : offset)
    .all();

  if (ids || usuarios) {
    res.json({ membros: mapearMembros(rows) });
    return;
  }
  const temMais = rows.length > limite;
  // Só a aba administrativa pede esta contagem; Diário e demais seletores
  // não pagam uma consulta adicional a cada lote de destinatários.
  const mestresAtivos = excluirRemovidos
    ? (await db.select({ total: sql<number>`count(*)` })
        .from(memberships)
        .where(and(
          eq(memberships.campaignId, req.params.campaignId),
          eq(memberships.role, "mestre"),
          eq(memberships.status, "ativo"),
        )))[0]?.total ?? 0
    : undefined;
  res.json({
    membros: mapearMembros(rows.slice(0, limite)),
    paginacao: {
      limite, offset, temMais,
      ...(mestresAtivos !== undefined ? { mestresAtivos } : {}),
    },
  });
});

const membroSchema = z.object({
  role: z.enum(["mestre", "jogador", "espectador"]).optional(),
  status: z.enum(["pendente", "ativo", "bloqueado", "removido"]).optional(),
  // permissões individuais (Etapa 13): enviarMensagens, verBiblioteca, verHistorico
  permissions: permissoesMembroSchema.optional(),
});

/** PATCH /api/campaigns/:campaignId/members/:membershipId — papel/status (mestre) */
campanhasRouter.patch(
  "/:campaignId/members/:membershipId",
  requirePapel("mestre"),
  async (req, res) => {
    const body = membroSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
      return;
    }
    const [alvo] = await db
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.id, req.params.membershipId),
          eq(memberships.campaignId, req.params.campaignId)
        )
      )
      .limit(1);
    if (!alvo) {
      res.status(404).json({ erro: "Participante não encontrado" });
      return;
    }

    const novoPapel = body.data.role ?? (alvo.role as PapelCampanha);
    const novoStatus = body.data.status ?? (alvo.status as string);

    // Impede deixar a campanha sem mestre ativo
    const alvoEhMestreAtivo = alvo.role === "mestre" && alvo.status === "ativo";
    const deixaDeSerMestreAtivo = novoPapel !== "mestre" || novoStatus !== "ativo";
    if (alvoEhMestreAtivo && deixaDeSerMestreAtivo && (await contarMestres(req.params.campaignId)) <= 1) {
      res.status(400).json({ erro: "A campanha precisa de ao menos um mestre. Transfira a titularidade primeiro." });
      return;
    }

    // mescla permissões: chaves ausentes preservam o valor atual
    const permissoesAtuais = permissoesDe(alvo);
    const permissoesNovas = body.data.permissions
      ? { ...permissoesAtuais, ...Object.fromEntries(Object.entries(body.data.permissions).filter(([, v]) => v !== undefined)) }
      : permissoesAtuais;

    const atualizacao = await db
      .update(memberships)
      .set({
        role: novoPapel,
        status: novoStatus,
        permissions: permissoesNovas,
        updatedAt: new Date(),
        ...(novoStatus === "ativo" && !alvo.joinedAt ? { joinedAt: new Date() } : {}),
      })
      .where(and(
        eq(memberships.id, alvo.id),
        sql`NOT (
          memberships.role = 'mestre'
          AND memberships.status = 'ativo'
          AND (${novoPapel} <> 'mestre' OR ${novoStatus} <> 'ativo')
          AND (
            SELECT count(*)
            FROM memberships m2
            WHERE m2.campaign_id = ${req.params.campaignId}
              AND m2.role = 'mestre'
              AND m2.status = 'ativo'
          ) <= 1
        )`
      ));
    if (atualizacao.changes === 0) {
      res.status(400).json({ erro: "A campanha precisa de ao menos um mestre. Transfira a titularidade primeiro." });
      return;
    }

    // Status não-ativo (bloqueado/pendente/removido): derruba o acesso em tempo real
    if (novoStatus !== "ativo") {
      await expulsarMembroDaCampanha(req.params.campaignId, alvo.userId);
    }
    // Notificação privada pós-persistência: papel/status/permissões atuais
    notificarPermissaoAtualizada(req.params.campaignId, {
      userId: alvo.userId, role: novoPapel, status: novoStatus, permissions: permissoesNovas,
    });
    emitirCampanha(req.params.campaignId, "membros:atualizados", { membershipId: alvo.id });
    res.json({ ok: true });
  }
);

/** DELETE /api/campaigns/:campaignId/members/:membershipId — remoção (soft delete) */
campanhasRouter.delete(
  "/:campaignId/members/:membershipId",
  requirePapel("mestre"),
  async (req, res) => {
    const [alvo] = await db
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.id, req.params.membershipId),
          eq(memberships.campaignId, req.params.campaignId)
        )
      )
      .limit(1);
    if (!alvo) {
      res.status(404).json({ erro: "Participante não encontrado" });
      return;
    }
    if (alvo.role === "mestre" && alvo.status === "ativo" && (await contarMestres(req.params.campaignId)) <= 1) {
      res.status(400).json({ erro: "Não é possível remover o único mestre da campanha." });
      return;
    }
    const remocao = await db
      .update(memberships)
      .set({ status: "removido", updatedAt: new Date() })
      .where(and(
        eq(memberships.id, alvo.id),
        sql`NOT (
          memberships.role = 'mestre'
          AND memberships.status = 'ativo'
          AND (
            SELECT count(*)
            FROM memberships m2
            WHERE m2.campaign_id = ${req.params.campaignId}
              AND m2.role = 'mestre'
              AND m2.status = 'ativo'
          ) <= 1
        )`
      ));
    if (remocao.changes === 0) {
      res.status(400).json({ erro: "Não é possível remover o único mestre da campanha." });
      return;
    }
    await expulsarMembroDaCampanha(req.params.campaignId, alvo.userId);
    notificarPermissaoAtualizada(req.params.campaignId, {
      userId: alvo.userId, role: alvo.role, status: "removido", permissions: alvo.permissions,
    });
    emitirCampanha(req.params.campaignId, "membros:atualizados", { membershipId: alvo.id });
    res.json({ ok: true });
  }
);

/** POST /api/campaigns/:campaignId/transferir — transfere titularidade para outro mestre */
campanhasRouter.post(
  "/:campaignId/transferir/:membershipId",
  requirePapel("mestre"),
  async (req, res) => {
    const [alvo] = await db
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.id, req.params.membershipId),
          eq(memberships.campaignId, req.params.campaignId)
        )
      )
      .limit(1);
    if (!alvo || alvo.role !== "mestre" || alvo.status !== "ativo") {
      res.status(400).json({ erro: "O novo titular precisa ser um mestre ativo da campanha" });
      return;
    }
    await db
      .update(campaigns)
      .set({ ownerId: alvo.userId, updatedAt: new Date() })
      .where(eq(campaigns.id, req.params.campaignId));
    emitirCampanha(req.params.campaignId, "campanha:atualizada", {});
    res.json({ ok: true });
  }
);

// ---- Convites ----

function hashConvite(codigo: string): string {
  return createHash("sha256").update(codigo).digest("hex");
}

function gerarCodigo(): string {
  // Código legível: XXXX-XXXX-XXXX (base32 sem caracteres ambíguos)
  const alfabeto = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(12);
  const chars = [...bytes].map((b) => alfabeto[b % alfabeto.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

const conviteSchema = z.object({
  role: z.enum(["jogador", "espectador"]).default("jogador"),
  maxUses: z.number().int().positive().max(500).optional(),
  expiresInHours: z.number().positive().max(24 * 365).optional(),
  requiresApproval: z.boolean().default(false),
});

function statusConvite(inv: typeof invitations.$inferSelect): string {
  if (inv.revokedAt) return "revogado";
  if (inv.expiresAt && inv.expiresAt < new Date()) return "expirado";
  if (inv.maxUses !== null && inv.uses >= inv.maxUses) return "esgotado";
  return "ativo";
}

function convitePublico(inv: typeof invitations.$inferSelect) {
  return {
    id: inv.id,
    role: inv.role,
    maxUses: inv.maxUses,
    uses: inv.uses,
    expiresAt: inv.expiresAt,
    requiresApproval: inv.requiresApproval,
    status: statusConvite(inv),
    createdAt: inv.createdAt,
  };
}

const limiteCriarConvite = limiteUsuario({ nome: "convite-criar", janelaMs: 5 * 60_000, max: 20 });

/** POST /api/campaigns/:campaignId/invitations — cria convite (mestre) */
campanhasRouter.post(
  "/:campaignId/invitations",
  requirePapel("mestre"),
  limiteCriarConvite,
  async (req, res) => {
    const body = conviteSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
      return;
    }
    const codigo = gerarCodigo();
    const agora = new Date();
    const id = crypto.randomUUID();
    await db.insert(invitations).values({
      id,
      campaignId: req.params.campaignId,
      code: hashConvite(codigo), // nunca armazenamos o código em texto puro
      role: body.data.role,
      createdBy: req.usuario!.id,
      maxUses: body.data.maxUses ?? null,
      uses: 0,
      expiresAt: body.data.expiresInHours ? new Date(agora.getTime() + body.data.expiresInHours * 3600_000) : null,
      requiresApproval: body.data.requiresApproval,
      createdAt: agora,
      updatedAt: agora,
    });
    // O código em claro só é retornado aqui, uma única vez.
    emitirCampanha(req.params.campaignId, "convites:atualizados", {});
    res.status(201).json({ convite: { id, code: codigo } });
  }
);

/** GET /api/campaigns/:campaignId/invitations — lista convites (mestre) */
campanhasRouter.get(
  "/:campaignId/invitations",
  requirePapel("mestre"),
  async (req, res) => {
    const rows = await db
      .select()
      .from(invitations)
      .where(eq(invitations.campaignId, req.params.campaignId))
      .orderBy(desc(invitations.createdAt));
    res.json({ convites: rows.map(convitePublico) });
  }
);

/** PATCH /api/campaigns/:campaignId/invitations/:invitationId — revogar */
campanhasRouter.patch(
  "/:campaignId/invitations/:invitationId",
  requirePapel("mestre"),
  async (req, res) => {
    const parsed = z.object({ action: z.literal("revogar") }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ erro: "Ação inválida" });
      return;
    }
    const [inv] = await db
      .select()
      .from(invitations)
      .where(
        and(eq(invitations.id, req.params.invitationId), eq(invitations.campaignId, req.params.campaignId))
      )
      .limit(1);
    if (!inv) {
      res.status(404).json({ erro: "Convite não encontrado" });
      return;
    }
    await db.update(invitations).set({ revokedAt: new Date(), updatedAt: new Date() }).where(eq(invitations.id, inv.id));
    emitirCampanha(req.params.campaignId, "convites:atualizados", {});
    res.json({ ok: true });
  }
);
