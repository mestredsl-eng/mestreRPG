// F9g-1 (#411, contrato TG 7357831709 + geral 7353982634): corridas por
// aplicativo — passageiro solicita, motorista NPC (F9g-1) executa o
// ciclo via ações do mestre. Tudo NaTx: plataforma-empresa única,
// tarifa snapshot server-side, máquina de estados pinada, cobrança
// atômica no concluir/no_show_passageiro, eventos civis públicos
// SANITIZADOS (sem valores — só em audit_logs), idempotência
// requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, employments, financialAccounts, memberships, rideRequests,
  worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { pernaFolha } from "../lib/folha.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  campanhaDataNaTx, cobrarTarifaCorridaNaTx, contaCorridaNaTx, contaPlataformaNaTx, taxaCancelamentoPassageiroNaTx, taxaNoShowMotoristaNaTx, personagemEmModoMotoristaNaTx,
  motoristaNpcDisponivelNaTx, passageiroDoUsuarioNaTx, plataformaNaTx,
  STATUS_CORRIDA_ATIVOS, veiculosElegiveisMotoristaNaTx,
  tarifaCentsNaTx, tarifaParamsNaTx, kmEstimadoNaTx,
} from "../lib/corridas.js";

const db = getDb();
export const corridasRouter = Router({ mergeParams: true });
corridasRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

function lerPaginacao(req: Request, res: Response) {
  const ler = (raw: unknown, padrao: number, maximo: number) => {
    if (raw === undefined) return padrao;
    if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 0 && n <= maximo ? n : null;
  };
  const limite = ler(req.query.limite, 50, 100);
  const offset = ler(req.query.offset, 0, 100000);
  if (limite === null || limite < 1 || offset === null) {
    erro(res, 400, "paginacao_invalida");
    return null;
  }
  return { limite, offset };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbLike = Tx | typeof db;
type RideRow = typeof rideRequests.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const createSchema = z.object({
  destinoPlaceId: z.string().trim().min(1).max(200),
  origemPlaceId: z.string().trim().min(1).max(200).optional(),
  passageiroCharacterId: z.string().trim().min(1).max(200).optional(),
  contaId: z.string().min(1).optional(),
  requestId: requestIdCampo,
}).strict();

const aceitarSchema = z.object({
  motoristaCharacterId: z.string().trim().min(1).max(200).optional(),
  // F9g-2: veículo próprio/locado — omisso só quando há exatamente 1
  // elegível; múltiplos → 422 veiculo_ambiguo.
  veiculoId: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const noShowSchema = z.object({
  lado: z.enum(["passageiro", "motorista"]),
  motivo: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

const cancelarSchema = z.object({
  motivo: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

const resolverSchema = z.object({
  destino: z.enum(["concluida", "cancelada"]),
  motivo: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

const contaIdSchema = z.object({ contaId: z.string().min(1).optional(), requestId: requestIdCampo }).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashCorrida(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

/** Evento civil PÚBLICO sanitizado — depois NUNCA carrega valores
 *  monetários nem ids de conta (tarifa/comissão ficam só em
 *  audit_logs). */
function eventoCorrida(tx: Tx, campaignId: string, acao: string, ride: RideRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao: acao as never,
    entidade: "ride_request" as never,
    entidadeId: ride.id,
    antes: null,
    depois: {
      status: ride.status,
      passageiroCharacterId: ride.passageiroCharacterId,
      motoristaCharacterId: ride.motoristaCharacterId,
      origemPlaceId: ride.origemPlaceId,
      destinoPlaceId: ride.destinoPlaceId,
    },
  });
}

/** Projeção pública sanitizada — sem nenhum valor monetário. */
function corridaPublicaJson(r: RideRow) {
  const d = (r.data ?? {}) as Record<string, unknown>;
  return {
    id: r.id, status: r.status,
    passageiroCharacterId: r.passageiroCharacterId,
    motoristaCharacterId: r.motoristaCharacterId,
    origemPlaceId: r.origemPlaceId, destinoPlaceId: r.destinoPlaceId,
    distanciaKm: r.distanciaKm,
    aceiteAteMundoMs: r.aceiteAteMundoMs,
    inicioMundoMs: r.inicioMundoMs, fimPrevistoMundoMs: r.fimPrevistoMundoMs,
    startedMundoMs: r.startedMundoMs, endedMundoMs: r.endedMundoMs,
    motivo: r.motivo,
    noShowLado: (d.no_show_lado as string | undefined) ?? null,
    createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}

/** Detalhe restrito a envolvidos/mestre — inclui valores. */
function corridaDetalheJson(r: RideRow) {
  return {
    ...corridaPublicaJson(r),
    tarifaCents: r.tarifaCents, comissaoCents: r.comissaoCents,
    cancelamentoCents: r.cancelamentoCents,
    plataformaCompanyId: r.plataformaCompanyId,
  };
}

/** Projeção da fila aberta (F9g-2 §2): pública + valores que o
 *  motorista precisa para decidir (tarifa/comissão) + nomes dos
 *  lugares — nunca ids de conta nem dados do passageiro. */
function corridaOfertaJson(r: RideRow, nomes: Map<string, string>) {
  return {
    ...corridaPublicaJson(r),
    tarifaCents: r.tarifaCents, comissaoCents: r.comissaoCents,
    origemNome: nomes.get(r.origemPlaceId) ?? null,
    destinoNome: nomes.get(r.destinoPlaceId) ?? null,
  };
}

function corridaNaTx(tx: Tx, campaignId: string, rideId: string): RideRow {
  const r = tx.select().from(rideRequests)
    .where(and(eq(rideRequests.id, rideId), eq(rideRequests.campaignId, campaignId))).get();
  if (!r) fail(404, "corrida_inexistente");
  return r;
}

/** Personagens do usuário na campanha (para filtro de envolvimento). */
function personagensDoUsuarioNaTx(tx: DbLike, campaignId: string, userId: string): string[] {
  return tx.select({ id: characters.id }).from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.campaignId, campaignId),
      eq(memberships.campaignId, campaignId),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    )).all().map((r) => r.id);
}

/** Envolvimento: passageiro ou motorista é personagem do usuário. */
function envolvidoNaTx(tx: DbLike, campaignId: string, ride: RideRow, userId: string): boolean {
  const meus = personagensDoUsuarioNaTx(tx, campaignId, userId);
  return meus.includes(ride.passageiroCharacterId) ||
    (ride.motoristaCharacterId != null && meus.includes(ride.motoristaCharacterId));
}

/** Lado do requisitante na corrida — passageiro titular, motorista
 *  titular ou mestre. Jogador-motorista só existe na F9g-2; na F9g-1
 *  o motorista é NPC → na prática mestre executa os verbos de ciclo. */
function ladoNaTx(tx: DbLike, campaignId: string, ride: RideRow, userId: string, mestre: boolean): "passageiro" | "motorista" | "mestre" | null {
  if (mestre) return "mestre";
  const meus = personagensDoUsuarioNaTx(tx, campaignId, userId);
  if (meus.includes(ride.passageiroCharacterId)) return "passageiro";
  if (ride.motoristaCharacterId && meus.includes(ride.motoristaCharacterId)) return "motorista";
  return null;
}

/** Passageiro mestre pode designar qualquer personagem jogável da
 *  campanha; sem id → passageiroDoUsuarioNaTx (personagem do próprio
 *  usuário — mestre incluído se tiver personagem). */
function passageiroNaTx(tx: Tx, campaignId: string, userId: string, characterId: string | undefined, mestre: boolean) {
  if (characterId && mestre) {
    const ch = tx.select().from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
    if (!ch || ch.isNpc || (ch.status !== "aprovada" && ch.status !== "reaberta")) return null;
    return ch;
  }
  return passageiroDoUsuarioNaTx(tx, campaignId, userId, characterId);
}

// ---------------------------------------------------------------- POST /
corridasRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = createSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  const hash = d.requestId ? hashCorrida(membership.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(rideRequests)
          .where(and(eq(rideRequests.campaignId, campaignId), eq(rideRequests.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, ride: ex };
          fail(409, "request_divergente");
        }
      }
      const passageiro = passageiroNaTx(tx, campaignId, req.usuario!.id, d.passageiroCharacterId, isMestre(req));
      if (!passageiro) fail(422, d.passageiroCharacterId ? "personagem_invalido" : "personagem_ambiguo");
      // Origem default = currentPlaceId do passageiro; destino sempre
      // explícito. Ambos world_places da campanha, não-arquivados,
      // com coordenada — coordenada avulsa rejeitada (pin contrato).
      const origemId = d.origemPlaceId ?? passageiro.currentPlaceId;
      if (!origemId) fail(422, "origem_nao_fixada");
      const places = tx.select().from(worldPlaces)
        .where(and(eq(worldPlaces.campaignId, campaignId), inArray(worldPlaces.id, [origemId, d.destinoPlaceId]))).all();
      const origem = places.find((p) => p.id === origemId);
      const destino = places.find((p) => p.id === d.destinoPlaceId);
      if (!origem || origem.arquivado) fail(404, "origem_inexistente");
      if (!destino || destino.arquivado) fail(404, "destino_inexistente");
      if (origem.id === destino.id) fail(422, "origem_igual_destino");
      const km = kmEstimadoNaTx(tx, campaignId, origem.id, destino.id);
      if (km == null) fail(422, "localizacao_insuficiente");
      // Plataforma-empresa obrigatória e única (pin: ausente→422,
      // múltipla→409, sem conta→422).
      const plat = plataformaNaTx(tx, campaignId);
      if (plat === "ausente") fail(422, "plataforma_ausente");
      if (plat === "ambigua") fail(409, "plataforma_ambigua");
      if (plat === "sem_conta") fail(422, "plataforma_sem_conta");
      const params = tarifaParamsNaTx(tx, campaignId, plat.company);
      const { tarifaCents, comissaoCents, minEstimado } = tarifaCentsNaTx(km, params);
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      // Motorista NPC determinístico (mesmo padrão processarComoNpcNaTx,
      // sem LLM): employment ativo na plataforma + is_npc + nenhuma
      // corrida ativa designada. Pool vazio → solicitada sem motorista.
      const motorista = motoristaNpcDisponivelNaTx(tx, campaignId, plat.company.id);
      const id = crypto.randomUUID();
      const agora = new Date();
      const data = {
        min_estimado: Math.round(minEstimado * 10) / 10,
        velocidade_kmh: params.velocidadeKmh,
        cancelamento_bp: params.cancelamentoBp,
        tarifa_params: {
          base_cents: params.baseCents, por_km_cents: params.porKmCents,
          por_min_cents: params.porMinCents, comissao_bp: params.comissaoBp,
          velocidade_kmh: params.velocidadeKmh,
          janela_aceite_mundo_ms: params.janelaAceiteMs,
          janela_embarque_mundo_ms: params.janelaEmbarqueMs,
        },
      };
      tx.insert(rideRequests).values({
        id, campaignId,
        passageiroCharacterId: passageiro.id,
        motoristaCharacterId: motorista?.id ?? null,
        origemPlaceId: origem.id, destinoPlaceId: destino.id,
        distanciaKm: km, tarifaCents, comissaoCents,
        status: "solicitada",
        aceiteAteMundoMs: mundoMs + params.janelaAceiteMs,
        cancelamentoCents: Math.round(tarifaCents * params.cancelamentoBp / 10000),
        plataformaCompanyId: plat.company.id,
        requestId: d.requestId ?? null, payloadHash: hash,
        data, createdAt: agora, updatedAt: agora,
      }).run();
      const [row] = tx.select().from(rideRequests).where(eq(rideRequests.id, id)).all();
      eventoCorrida(tx, campaignId, "corrida.solicitada", row);
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.criada", {
        rideId: id, passageiroCharacterId: passageiro.id,
        motoristaCharacterId: motorista?.id ?? null,
        origemPlaceId: origem.id, destinoPlaceId: destino.id,
        distanciaKm: km, tarifaCents, comissaoCents,
      });
      return { replay: false, ride: row };
    });
    const detalhado = isMestre(req) || envolvidoNaTx(db, campaignId, out.ride, req.usuario!.id);
    res.status(out.replay ? 200 : 201).json({
      corrida: out.replay || detalhado ? corridaDetalheJson(out.ride) : corridaPublicaJson(out.ride),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ------------------------------------------------- PRESENÇA (F9g-3c)
// modo_motorista: jogador "fica online" como motorista — flag em
// characters.data (default OFF). Titular liga/desliga o próprio
// personagem; mestre pode marcar qualquer não-NPC da campanha.
const presencaSchema = z.object({
  character_id: z.string().trim().min(1).max(200),
  modo_motorista: z.boolean(),
}).strict();

// Leitura mínima do modo motorista — nunca expõe data da ficha.
const presencaQuerySchema = z.object({ character_id: z.string().trim().min(1).max(200) }).strict();
corridasRouter.get("/presenca", requirePapel("mestre", "jogador"), async (req, res) => {
  const q = presencaQuerySchema.safeParse(req.query ?? {});
  if (!q.success) return erro(res, 400, "dados_invalidos");
  const campaignId = cid(req);
  const ch = db.select().from(characters).where(and(
    eq(characters.id, q.data.character_id),
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, false),
  )).get();
  if (!ch) return erro(res, 404, "personagem_inexistente");
  if (!isMestre(req)) {
    const meu = db.select({ id: memberships.id }).from(memberships).where(and(
      eq(memberships.id, ch.membershipId!),
      eq(memberships.userId, req.usuario!.id),
      eq(memberships.status, "ativo"),
    )).get();
    if (!meu) return erro(res, 403, "sem_titularidade");
  }
  const dados = (ch.data ?? {}) as Record<string, unknown>;
  res.json({ characterId: ch.id, modo_motorista: dados.modo_motorista === true });
});

corridasRouter.post("/presenca", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = presencaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const ch = tx.select().from(characters)
        .where(and(eq(characters.id, d.character_id), eq(characters.campaignId, campaignId))).get();
      if (!ch || ch.isNpc) fail(404, "personagem_inexistente");
      if (!isMestre(req)) {
        const meu = tx.select({ id: memberships.id }).from(memberships)
          .where(and(
            eq(memberships.id, ch.membershipId!),
            eq(memberships.userId, req.usuario!.id),
            eq(memberships.status, "ativo"),
          )).get();
        if (!meu) fail(403, "sem_titularidade");
      }
      const dados = { ...((ch.data ?? {}) as Record<string, unknown>) };
      if (d.modo_motorista) dados.modo_motorista = true; else delete dados.modo_motorista;
      tx.update(characters).set({ data: dados, updatedAt: new Date() })
        .where(eq(characters.id, ch.id)).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.presenca", {
        characterId: ch.id, modo_motorista: d.modo_motorista,
      });
      return { characterId: ch.id, modo_motorista: d.modo_motorista };
    });
    res.json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 403) return erro(res, s, (e as Error).message);
    throw e;
  }
});

// ---------------------------------------------------------------- GETs
corridasRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const pediuPaginacao = req.query.limite !== undefined || req.query.offset !== undefined;
  const pagina = pediuPaginacao ? lerPaginacao(req, res) : null;
  if (pediuPaginacao && !pagina) return;
  const meus = personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id);
  const filaAbertas = req.query.fila === "abertas";
  if (filaAbertas) {
    if (!isMestre(req)) {
      const emModo = meus.some((cid2) => personagemEmModoMotoristaNaTx(db as never, campaignId, cid2));
      if (!emModo) return res.json(pagina
        ? { corridas: [], paginacao: { total: 0, limite: pagina.limite, offset: pagina.offset, temMais: false } }
        : { corridas: [] });
    }
    const filtro = and(
      eq(rideRequests.campaignId, campaignId),
      eq(rideRequests.status, "solicitada"),
      sql`${rideRequests.motoristaCharacterId} IS NULL`,
    );
    const contagem = pagina
      ? db.select({ total: sql<number>`count(*)` }).from(rideRequests).where(filtro).get()
      : undefined;
    let consultaAbertas = db.select().from(rideRequests).where(filtro)
      .orderBy(desc(rideRequests.createdAt), desc(rideRequests.id));
    const abertas = pagina
      ? consultaAbertas.limit(pagina.limite).offset(pagina.offset).all()
      : consultaAbertas.all();
    const placeIds = [...new Set(abertas.flatMap((r) => [r.origemPlaceId, r.destinoPlaceId]))];
    const nomes = new Map(
      (placeIds.length
        ? db.select({ id: worldPlaces.id, nome: worldPlaces.nome }).from(worldPlaces)
            .where(and(eq(worldPlaces.campaignId, campaignId), inArray(worldPlaces.id, placeIds))).all()
        : []
      ).map((p) => [p.id, p.nome]),
    );
    const lista = abertas.map((r) => isMestre(req) ? corridaDetalheJson(r) : corridaOfertaJson(r, nomes));
    if (!pagina) return res.json({ corridas: lista });
    const total = contagem?.total ?? 0;
    return res.json({
      corridas: lista,
      paginacao: { total, limite: pagina.limite, offset: pagina.offset, temMais: pagina.offset + abertas.length < total },
    });
  }
  const filtroEnvolvimento = isMestre(req)
    ? undefined
    : meus.length
      ? or(inArray(rideRequests.passageiroCharacterId, meus), inArray(rideRequests.motoristaCharacterId, meus))
      : sql`0 = 1`;
  const filtro = and(eq(rideRequests.campaignId, campaignId), filtroEnvolvimento);
  const contagem = pagina
    ? db.select({ total: sql<number>`count(*)` }).from(rideRequests).where(filtro).get()
    : undefined;
  let consultaMinhas = db.select().from(rideRequests).where(filtro)
    .orderBy(desc(rideRequests.createdAt), desc(rideRequests.id));
  const rows = pagina
    ? consultaMinhas.limit(pagina.limite).offset(pagina.offset).all()
    : consultaMinhas.all();
  const lista = rows.map((r) => corridaDetalheJson(r));
  if (!pagina) {
    res.json({ corridas: lista });
    return;
  }
  const total = contagem?.total ?? 0;
  res.json({
    corridas: lista,
    paginacao: { total, limite: pagina.limite, offset: pagina.offset, temMais: pagina.offset + rows.length < total },
  });
});

corridasRouter.get("/:rideId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const ride = db.select().from(rideRequests)
    .where(and(eq(rideRequests.id, req.params.rideId), eq(rideRequests.campaignId, campaignId))).get();
  if (!ride) return erro(res, 404, "corrida_inexistente");
  const detalhe = isMestre(req) || envolvidoNaTx(db, campaignId, ride, req.usuario!.id);
  if (!detalhe && req.membership?.role !== "mestre") {
    // Detalhe restrito a envolvidos (contrato §rotas): não-envolvido
    // recebe a projeção sanitizada — nunca os valores.
    return res.json({ corrida: corridaPublicaJson(ride) });
  }
  res.json({ corrida: corridaDetalheJson(ride) });
});

// ------------------------------------------------------------- verbos
function transicaoOuErro(atual: string, proximo: string, papelOk: boolean, rideId: string) {
  if (!papelOk) fail(403, "sem_papel_motorista");
  const permitidos: Record<string, string[]> = {
    solicitada: ["aceita", "cancelada_pelo_passageiro", "expirada", "disputada"],
    aceita: ["a_caminho", "cancelada_pelo_passageiro", "cancelada_pelo_motorista", "no_show", "disputada"],
    a_caminho: ["em_andamento", "cancelada_pelo_passageiro", "cancelada_pelo_motorista", "no_show", "disputada"],
    em_andamento: ["concluida", "cancelada_pelo_motorista", "disputada"],
    disputada: ["resolvida_pelo_mestre"],
  };
  if (!(permitidos[atual] ?? []).includes(proximo)) fail(409, "transicao_invalida");
  void rideId;
}

// POST /:rideId/aceitar — mestre designa/executa NPC (F9g-1, inalterado)
// ou jogador aceita da fila aberta como motorista (F9g-2, contrato TG
// 7360322246): personagem próprio + veículo autorizado + habilitação.
corridasRouter.post("/:rideId/aceitar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = aceitarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const mestre = isMestre(req);
  const hash = d.requestId ? hashCorrida(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      // Idempotência do aceite (F9g-2 §2): requestId+payloadHash por
      // membership gravados em data.aceite — replay devolve a corrida,
      // payload divergente → 409 (requestId da criação não se aplica).
      if (d.requestId) {
        const ace = ((ride.data ?? {}) as Record<string, unknown>).aceite as
          { request_id?: string; payload_hash?: string } | undefined;
        if (ace?.request_id === d.requestId) {
          if (ace.payload_hash === hash) return { replay: true, ride };
          fail(409, "request_divergente");
        }
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      let motoristaId: string;
      let motoristaTipo: "npc" | "jogador";
      let veiculoId: string | null = null;
      let aceitoPor: string;
      if (mestre) {
        transicaoOuErro(ride.status, "aceita", true, ride.id);
        if (ride.aceiteAteMundoMs != null && ride.aceiteAteMundoMs < mundoMs) fail(409, "janela_aceite_vencida");
        // Motorista: explícito (NPC empregado da plataforma, sem corrida
        // ativa — checado direto, não via "primeiro livre" que pode ser
        // outro), o designado na criação, ou auto-designação do pool
        // (corrida ficou 'solicitada' sem motorista = pool aberto).
        let id = ride.motoristaCharacterId;
        if (d.motoristaCharacterId) {
          const ch = tx.select().from(characters)
            .where(and(eq(characters.id, d.motoristaCharacterId), eq(characters.campaignId, campaignId))).get();
          if (!ch || !ch.isNpc) fail(422, "motorista_invalido");
          const empregado = tx.select({ id: employments.id }).from(employments)
            .where(and(
              eq(employments.campaignId, campaignId),
              eq(employments.companyId, ride.plataformaCompanyId),
              eq(employments.characterId, ch.id),
              eq(employments.status, "ativo"),
            )).limit(1).get();
          if (!empregado) fail(422, "motorista_fora_da_frota");
          const ocupada = tx.select({ id: rideRequests.id }).from(rideRequests)
            .where(and(
              eq(rideRequests.campaignId, campaignId),
              eq(rideRequests.motoristaCharacterId, ch.id),
              inArray(rideRequests.status, [...STATUS_CORRIDA_ATIVOS]),
              sql`${rideRequests.id} != ${ride.id}`,
            )).limit(1).get();
          if (ocupada) fail(409, "motorista_indisponivel");
          id = ch.id;
        }
        if (!id) {
          id = motoristaNpcDisponivelNaTx(tx, campaignId, ride.plataformaCompanyId, ride.id)?.id ?? null;
        }
        if (!id) fail(409, "sem_motorista_disponivel");
        motoristaId = id;
        motoristaTipo = "npc";
        aceitoPor = "mestre";
      } else {
        // F9g-2 — motorista-jogador. Corrida já designada (NPC na
        // criação ou aceite anterior) não entra na fila do jogador.
        if (ride.motoristaCharacterId != null) fail(409, "corrida_designada");
        transicaoOuErro(ride.status, "aceita", true, ride.id);
        if (ride.aceiteAteMundoMs != null && ride.aceiteAteMundoMs < mundoMs) fail(409, "janela_aceite_vencida");
        // Titularidade: motoristaCharacterId deve ser personagem do
        // próprio requisitante (is_npc=false + membership ativo).
        const motorista = passageiroDoUsuarioNaTx(tx, campaignId, req.usuario!.id, d.motoristaCharacterId);
        if (!motorista) fail(422, "motorista_invalido");
        // E1 anti-self-ride — jogador não aceita a própria corrida.
        if (motorista.id === ride.passageiroCharacterId) fail(409, "self_corrida");
        // F9g-3c: motorista-jogador precisa estar em modo_motorista.
        if (!personagemEmModoMotoristaNaTx(tx, campaignId, motorista.id)) {
          fail(403, "modo_motorista_off");
        }
        // E2 zero corrida ativa do candidato.
        const ocupada = tx.select({ id: rideRequests.id }).from(rideRequests)
          .where(and(
            eq(rideRequests.campaignId, campaignId),
            eq(rideRequests.motoristaCharacterId, motorista.id),
            inArray(rideRequests.status, [...STATUS_CORRIDA_ATIVOS]),
            sql`${rideRequests.id} != ${ride.id}`,
          )).limit(1).get();
        if (ocupada) fail(409, "motorista_ocupado");
        // E3 veículo autorizado: próprio ou locação vigente; terceiro
        // negado (ordem Dono). Sem veiculoId: 1 elegível → usa;
        // >1 → veiculo_ambiguo; 0 → veiculo_ausente.
        const elegiveis = veiculosElegiveisMotoristaNaTx(tx, campaignId, motorista.id, mundoMs);
        if (d.veiculoId) {
          if (!elegiveis.has(d.veiculoId)) fail(422, "veiculo_nao_autorizado");
          veiculoId = d.veiculoId;
        } else if (elegiveis.size === 1) {
          veiculoId = [...elegiveis][0];
        } else if (elegiveis.size > 1) {
          fail(422, "veiculo_ambiguo");
        } else {
          fail(422, "veiculo_ausente");
        }
        // E4 habilitação — somente quando a campanha exige CNH
        // (settings.regras.conducao_exigida); isenção = mestre marca
        // habilitado:true via PATCH existente.
        const settings = campanhaDataNaTx(tx, campaignId);
        const regras = (settings.regras ?? {}) as Record<string, unknown>;
        if (regras.conducao_exigida === true) {
          const hab = ((motorista.data ?? {}) as Record<string, unknown>).habilitacao_conducao as
            Record<string, unknown> | undefined;
          if (hab?.habilitado !== true) fail(409, "habilitacao_exigida");
        }
        motoristaId = motorista.id;
        motoristaTipo = "jogador";
        aceitoPor = "jogador";
      }
      // Aceite exige saldo do passageiro ≥ tarifa (verificação, não
      // hold — contrato §6). Resolve a conta determinística.
      const pagadora = contaCorridaNaTx(tx, campaignId, ride.passageiroCharacterId);
      if (typeof pagadora === "string") fail(422, pagadora === "conta_ambigua" ? "pagador_ambiguo" : pagadora);
      if (pagadora.balanceCents < ride.tarifaCents) fail(422, "saldo_insuficiente");
      const params = (ride.data as Record<string, unknown> | null)?.tarifa_params as { cancelamento_bp?: number } | undefined;
      const data = {
        ...((ride.data ?? {}) as Record<string, unknown>),
        aceito_por: aceitoPor, aceite_mundo_ms: mundoMs,
        motorista_tipo: motoristaTipo,
        ...(veiculoId ? { veiculo_id: veiculoId } : {}),
        ...(d.requestId ? { aceite: { request_id: d.requestId, payload_hash: hash } } : {}),
        cancelamento_bp: params?.cancelamento_bp ?? 2000,
      };
      tx.update(rideRequests).set({
        status: "aceita", motoristaCharacterId: motoristaId,
        data, updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), eq(rideRequests.status, "solicitada"))).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.aceita", atual);
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.aceita", {
        rideId: ride.id, motoristaCharacterId: motoristaId,
        motoristaTipo, veiculoId,
      });
      return { replay: false, ride: atual };
    });
    res.json({
      corrida: corridaDetalheJson(out.ride), ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 422) return erro(res, 422, (e as Error).message);
    if (s === 403) return erro(res, 403, (e as Error).message);
    throw e;
  }
});

// POST /:rideId/a-caminho — motorista designado ou mestre.
corridasRouter.post("/:rideId/a-caminho", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = contaIdSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      const lado = ladoNaTx(tx, campaignId, ride, req.usuario!.id, isMestre(req));
      transicaoOuErro(ride.status, "a_caminho", lado === "motorista" || lado === "mestre", ride.id);
      if (!ride.motoristaCharacterId) fail(409, "sem_motorista");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const tp = (ride.data as Record<string, unknown> | null)?.tarifa_params as Record<string, unknown> | undefined;
      const janelaEmbarque = typeof tp?.janela_embarque_mundo_ms === "number" ? tp.janela_embarque_mundo_ms : 30 * 60 * 1000;
      const data = {
        ...((ride.data ?? {}) as Record<string, unknown>),
        embarque_ate_mundo_ms: mundoMs + janelaEmbarque,
      };
      tx.update(rideRequests).set({
        status: "a_caminho", inicioMundoMs: ride.inicioMundoMs ?? mundoMs,
        data, updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), eq(rideRequests.status, "aceita"))).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.a_caminho", atual);
      return { ride: atual };
    });
    res.json({ corrida: corridaDetalheJson(out.ride) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 422) return erro(res, 422, (e as Error).message);
    if (s === 403) return erro(res, 403, (e as Error).message);
    throw e;
  }
});

// POST /:rideId/iniciar — embarque confirmado → em_andamento.
corridasRouter.post("/:rideId/iniciar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = contaIdSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      const lado = ladoNaTx(tx, campaignId, ride, req.usuario!.id, isMestre(req));
      transicaoOuErro(ride.status, "em_andamento", lado === "motorista" || lado === "mestre", ride.id);
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const minEstimado = typeof ((ride.data as Record<string, unknown> | null)?.min_estimado) === "number"
        ? ((ride.data as Record<string, unknown>).min_estimado as number) : 0;
      tx.update(rideRequests).set({
        status: "em_andamento", startedMundoMs: mundoMs,
        fimPrevistoMundoMs: mundoMs + Math.round(minEstimado * 60 * 1000),
        updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), eq(rideRequests.status, "a_caminho"))).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.iniciada", atual);
      return { ride: atual };
    });
    res.json({ corrida: corridaDetalheJson(out.ride) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 403) return erro(res, 403, (e as Error).message);
    throw e;
  }
});

// POST /:rideId/concluir — cobrança atômica integral.
corridasRouter.post("/:rideId/concluir", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = contaIdSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      const lado = ladoNaTx(tx, campaignId, ride, req.usuario!.id, isMestre(req));
      transicaoOuErro(ride.status, "concluida", lado === "motorista" || lado === "mestre", ride.id);
      const contaPlataformaId = contaPlataformaNaTx(tx, campaignId, ride.plataformaCompanyId);
      const base = d.requestId ?? `concluir:${ride.id}`;
      cobrarTarifaCorridaNaTx(tx, campaignId, ride, d.contaId, req.usuario!.id, base, contaPlataformaId);
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      tx.update(rideRequests).set({
        status: "concluida", endedMundoMs: mundoMs, updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), eq(rideRequests.status, "em_andamento"))).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.concluida", atual);
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.concluida", {
        rideId: ride.id, tarifaCents: ride.tarifaCents, comissaoCents: ride.comissaoCents,
      });
      return { ride: atual };
    });
    res.json({ corrida: corridaDetalheJson(out.ride) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 422) return erro(res, 422, (e as Error).message);
    if (s === 403) return erro(res, 403, (e as Error).message);
    throw e;
  }
});

// POST /:rideId/cancelar — passageiro titular (antes de em_andamento)
// ou mestre; taxa cancelamento_bp quando já aceita/a_caminho.
corridasRouter.post("/:rideId/cancelar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = cancelarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      const lado = ladoNaTx(tx, campaignId, ride, req.usuario!.id, isMestre(req));
      // Passageiro só cancela antes de em_andamento (contrato §7) —
      // check antes da máquina p/ erro específico.
      if (lado === "passageiro" && ride.status === "em_andamento") fail(403, "cancelamento_fora_de_prazo");
      const ehPassageiro = lado === "passageiro" || lado === "mestre";
      const proximo = ehPassageiro ? "cancelada_pelo_passageiro" : "cancelada_pelo_motorista";
      transicaoOuErro(ride.status, proximo, lado != null, ride.id);
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const data = { ...((ride.data ?? {}) as Record<string, unknown>), motivo: d.motivo ?? null };
      // Taxa: passageiro paga cancelamento_bp após aceita; motorista
      // cancelando gera taxa ao passageiro (mesmo bp, direção oposta —
      // best-effort: sem saldo do NPC não bloqueia o cancelamento).
      let cancelamentoCents = 0;
      const base = d.requestId ?? `cancelar:${ride.id}`;
      if (proximo === "cancelada_pelo_passageiro" && (ride.status === "aceita" || ride.status === "a_caminho")) {
        cancelamentoCents = ride.cancelamentoCents;
        taxaCancelamentoPassageiroNaTx(tx, campaignId, ride, req.usuario!.id, base);
      } else if (proximo === "cancelada_pelo_motorista") {
        // Taxa ao passageiro: crédito passageiro ← débito motorista,
        // mesmo valor da taxa — best-effort igual.
        const taxa = ride.cancelamentoCents;
        if (taxa > 0 && ride.motoristaCharacterId) {
          const mot = contaCorridaNaTx(tx, campaignId, ride.motoristaCharacterId);
          const pag = contaCorridaNaTx(tx, campaignId, ride.passageiroCharacterId);
          if (typeof mot !== "string" && typeof pag !== "string" && mot.balanceCents >= taxa) {
            pernaFolha(tx, mot.id, campaignId, {
              kind: "corrida_cancelamento", amountCents: -taxa,
              requestId: `${base}:cancelmot:debito`, counterparty: ride.passageiroCharacterId, createdBy: req.usuario!.id,
            });
            pernaFolha(tx, pag.id, campaignId, {
              kind: "corrida_cancelamento", amountCents: taxa,
              requestId: `${base}:cancelmot:credito`, counterparty: ride.motoristaCharacterId, createdBy: req.usuario!.id,
            });
            cancelamentoCents = taxa;
          }
        }
      }
      tx.update(rideRequests).set({
        status: proximo, cancelamentoCents, motivo: d.motivo ?? null,
        endedMundoMs: mundoMs, data, updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), sql`${rideRequests.status} NOT IN ('concluida','cancelada_pelo_passageiro','cancelada_pelo_motorista','expirada','no_show','resolvida_pelo_mestre')`)).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.cancelada", atual);
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.cancelada", {
        rideId: ride.id, status: proximo, cancelamentoCents, motivo: d.motivo ?? null,
      });
      return { ride: atual };
    });
    res.json({ corrida: corridaDetalheJson(out.ride) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 403) return erro(res, 403, (e as Error).message);
    if (s === 422) return erro(res, 422, (e as Error).message);
    throw e;
  }
});

// POST /:rideId/no-show — comparecimento manual (contrato §7):
// passageiro marca motorista; motorista/mestre marcam passageiro.
corridasRouter.post("/:rideId/no-show", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = noShowSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      const lado = ladoNaTx(tx, campaignId, ride, req.usuario!.id, isMestre(req));
      if (!lado) fail(403, "sem_envolvimento");
      // Quem marca: passageiro só marca 'motorista'; motorista/mestre
      // marcam qualquer lado.
      if (lado === "passageiro" && d.lado !== "motorista") fail(403, "lado_invalido");
      transicaoOuErro(ride.status, "no_show", true, ride.id);
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const data = {
        ...((ride.data ?? {}) as Record<string, unknown>),
        no_show_lado: d.lado, no_show_motivo: d.motivo ?? null,
      };
      const contaPlataformaId = contaPlataformaNaTx(tx, campaignId, ride.plataformaCompanyId);
      const base = d.requestId ?? `noshow:${ride.id}`;
      if (d.lado === "passageiro") cobrarTarifaCorridaNaTx(tx, campaignId, ride, undefined, req.usuario!.id, base, contaPlataformaId);
      // F9g-3b: no_show do motorista → taxa cancelamento_bp do
      // motorista ao passageiro (espelho best-effort).
      if (d.lado === "motorista") taxaNoShowMotoristaNaTx(tx, campaignId, ride, req.usuario!.id, base);
      tx.update(rideRequests).set({
        status: "no_show", endedMundoMs: mundoMs, data, updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), inArray(rideRequests.status, ["aceita", "a_caminho"]))).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.no_show", atual);
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.no_show", {
        rideId: ride.id, lado: d.lado, tarifaCents: d.lado === "passageiro" ? ride.tarifaCents : 0,
      });
      return { ride: atual };
    });
    res.json({ corrida: corridaDetalheJson(out.ride) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 403) return erro(res, 403, (e as Error).message);
    if (s === 422) return erro(res, 422, (e as Error).message);
    throw e;
  }
});

// POST /:rideId/disputar — qualquer parte ou mestre → freeze.
corridasRouter.post("/:rideId/disputar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = cancelarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      const lado = ladoNaTx(tx, campaignId, ride, req.usuario!.id, isMestre(req));
      if (!lado) fail(403, "sem_envolvimento");
      if (!["solicitada", "aceita", "a_caminho", "em_andamento"].includes(ride.status)) fail(409, "transicao_invalida");
      const data = { ...((ride.data ?? {}) as Record<string, unknown>), motivo_disputa: d.motivo ?? null, disputada_por: req.usuario!.id };
      tx.update(rideRequests).set({
        status: "disputada", motivo: d.motivo ?? null, data, updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), sql`${rideRequests.status} IN ('solicitada','aceita','a_caminho','em_andamento')`)).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.disputada", atual);
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.disputada", {
        rideId: ride.id, motivo: d.motivo ?? null,
      });
      return { ride: atual };
    });
    res.json({ corrida: corridaDetalheJson(out.ride) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 403) return erro(res, 403, (e as Error).message);
    throw e;
  }
});

// POST /:rideId/resolver — mestre: destino concluida|cancelada com
// pernas retroativas auditadas (contrato §6).
corridasRouter.post("/:rideId/resolver", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = resolverSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const ride = corridaNaTx(tx, campaignId, req.params.rideId);
      if (ride.status !== "disputada") fail(409, "transicao_invalida");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const data = {
        ...((ride.data ?? {}) as Record<string, unknown>),
        resolucao_destino: d.destino, resolucao_motivo: d.motivo ?? null,
      };
      const contaPlataformaId = contaPlataformaNaTx(tx, campaignId, ride.plataformaCompanyId);
      const base = d.requestId ?? `resolver:${ride.id}`;
      if (d.destino === "concluida") {
        cobrarTarifaCorridaNaTx(tx, campaignId, ride, undefined, req.usuario!.id, base, contaPlataformaId);
      }
      tx.update(rideRequests).set({
        status: "resolvida_pelo_mestre", endedMundoMs: mundoMs, data, updatedAt: new Date(),
      }).where(and(eq(rideRequests.id, ride.id), eq(rideRequests.status, "disputada"))).run();
      const atual = corridaNaTx(tx, campaignId, ride.id);
      eventoCorrida(tx, campaignId, "corrida.resolvida", atual);
      auditNaTx(tx, req.usuario!.id, campaignId, "corrida.resolvida", {
        rideId: ride.id, destino: d.destino, motivo: d.motivo ?? null,
        tarifaCents: d.destino === "concluida" ? ride.tarifaCents : 0,
      });
      return { ride: atual };
    });
    res.json({ corrida: corridaDetalheJson(out.ride) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    if (s === 409) return erro(res, 409, (e as Error).message);
    if (s === 422) return erro(res, 422, (e as Error).message);
    throw e;
  }
});
