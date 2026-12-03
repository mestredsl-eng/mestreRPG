// C-J1 (#411, contrato TG 7361594371): processos judiciais —
// abertura pelo mestre (cidadão peticiona via procedure_request
// existente), audiência agendada via booking F1 em place judicial,
// sentença com efeitos NaTx (multa ledger + pena_privativa),
// cumprimento e arquivamento. Eventos civis públicos SANITIZADOS
// (sem valores/descrição — só em detalhe restrito e audit_logs).
// Idempotência requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, bookings, characters, companies, legalCases, memberships,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx, DIA_MUNDO_MS } from "../lib/relogio-mundo.js";
import {
  aplicarCumprimentoNaTx, aplicarSentencaNaTx, lugarJudicialNaTx,
  proximaTransicaoCaso, TIPOS_CASO,
} from "../lib/justica.js";

const db = getDb();
export const processosRouter = Router({ mergeParams: true });
processosRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbLike = Tx | typeof db;
type CasoRow = typeof legalCases.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const createSchema = z.object({
  tipo: z.enum(TIPOS_CASO),
  titulo: z.string().trim().min(1).max(300),
  descricao: z.string().max(5000).optional(),
  autorCharacterId: z.string().trim().min(1).max(200).optional(),
  reuCharacterId: z.string().trim().min(1).max(200).optional(),
  reuCompanyId: z.string().trim().min(1).max(200).optional(),
  territoryId: z.string().trim().min(1).max(200).optional(),
  procedureId: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const audienciaSchema = z.object({
  placeId: z.string().trim().min(1).max(200),
  audienciaEmMundoMs: z.number().int().positive().optional(),
  duracaoMinutos: z.number().int().positive().max(24 * 60).optional(),
  juizCharacterId: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const sentencaSchema = z.object({
  decisao: z.string().trim().min(1).max(5000),
  multa_cents: z.number().int().positive().max(100_000_000).optional(),
  pena_mundo_horas: z.number().int().positive().max(24 * 365 * 50).optional(),
  juiz_character_id: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const verboSchema = z.object({
  motivo: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashCaso(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

/** Evento civil PÚBLICO sanitizado — sem valores, descrição ou ids
 *  de partes (só audit_logs e detalhe restrito carregam isso). */
function eventoCaso(tx: Tx, campaignId: string, acao: string, caso: CasoRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao: acao as never,
    entidade: "legal_case" as never,
    entidadeId: caso.id,
    antes: null,
    depois: { status: caso.status, tipo: caso.tipo, territoryId: caso.territoryId },
  });
}

/** Projeção pública — tramitação é fato do mundo; partes/valores não. */
function casoPublicoJson(c: CasoRow) {
  return {
    id: c.id, tipo: c.tipo, status: c.status,
    createdAt: c.createdAt, updatedAt: c.updatedAt,
  };
}

/** Detalhe restrito a partes envolvidas/mestre. */
function casoDetalheJson(c: CasoRow) {
  const d = (c.data ?? {}) as Record<string, unknown>;
  return {
    ...casoPublicoJson(c),
    titulo: c.titulo, descricao: c.descricao,
    autorCharacterId: c.autorCharacterId,
    reuCharacterId: c.reuCharacterId, reuCompanyId: c.reuCompanyId,
    territoryId: c.territoryId, procedureId: c.procedureId,
    decisao: c.decisao, multaCents: c.multaCents, penaMundoHoras: c.penaMundoHoras,
    audienciaMundoMs: (d.audiencia_mundo_ms as number | undefined) ?? null,
    audienciaBookingId: (d.audiencia_booking_id as string | undefined) ?? null,
    multaPendente: d.multa_pendente === true,
  };
}

function casoNaTx(tx: Tx, campaignId: string, casoId: string): CasoRow {
  const c = tx.select().from(legalCases)
    .where(and(eq(legalCases.id, casoId), eq(legalCases.campaignId, campaignId))).get();
  if (!c) fail(404, "processo_inexistente");
  return c;
}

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

/** Envolvimento: autor ou réu-personagem do usuário. Réu-empresa não
 *  vincula jogador diretamente (gestão via empresa — mestre resolve). */
function envolvidoNaTx(tx: DbLike, campaignId: string, caso: CasoRow, userId: string): boolean {
  const meus = personagensDoUsuarioNaTx(tx, campaignId, userId);
  return (caso.autorCharacterId != null && meus.includes(caso.autorCharacterId)) ||
    (caso.reuCharacterId != null && meus.includes(caso.reuCharacterId));
}

function personagemValidoNaTx(tx: Tx, campaignId: string, characterId: string): boolean {
  const ch = tx.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
  return !!ch && !ch.isNpc && (ch.status === "aprovada" || ch.status === "reaberta");
}

// ---------------------------------------------------------------- POST /
processosRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = createSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  const hash = d.requestId ? hashCaso(membership.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(legalCases)
          .where(and(eq(legalCases.campaignId, campaignId), eq(legalCases.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, caso: ex };
          fail(409, "request_divergente");
        }
      }
      if (d.autorCharacterId && !personagemValidoNaTx(tx, campaignId, d.autorCharacterId)) fail(422, "autor_invalido");
      if (d.reuCharacterId && !personagemValidoNaTx(tx, campaignId, d.reuCharacterId)) fail(422, "reu_invalido");
      if (d.reuCompanyId) {
        const emp = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, d.reuCompanyId), eq(companies.campaignId, campaignId))).get();
        if (!emp) fail(422, "reu_empresa_invalida");
      }
      if (!d.autorCharacterId && !d.reuCharacterId && !d.reuCompanyId) fail(422, "sem_partes");
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(legalCases).values({
        id, campaignId,
        territoryId: d.territoryId ?? null,
        autorCharacterId: d.autorCharacterId ?? null,
        reuCharacterId: d.reuCharacterId ?? null,
        reuCompanyId: d.reuCompanyId ?? null,
        tipo: d.tipo, status: "aberto",
        titulo: d.titulo, descricao: d.descricao ?? null,
        procedureId: d.procedureId ?? null,
        requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [caso] = tx.select().from(legalCases).where(eq(legalCases.id, id)).all();
      eventoCaso(tx, campaignId, "justica.acao_aberta", caso);
      auditNaTx(tx, req.usuario!.id, campaignId, "justica.acao_aberta", {
        casoId: id, tipo: d.tipo, titulo: d.titulo,
        autorCharacterId: d.autorCharacterId ?? null,
        reuCharacterId: d.reuCharacterId ?? null, reuCompanyId: d.reuCompanyId ?? null,
      });
      return { replay: false, caso };
    });
    res.status(out.replay ? 200 : 201).json({
      processo: casoDetalheJson(out.caso),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ---------------------------------------------------------------- GETs
processosRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(legalCases)
    .where(eq(legalCases.campaignId, campaignId)).all();
  const meus = personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id);
  res.json({
    processos: rows.map((c) => (isMestre(req) ||
      (c.autorCharacterId != null && meus.includes(c.autorCharacterId)) ||
      (c.reuCharacterId != null && meus.includes(c.reuCharacterId)))
      ? casoDetalheJson(c) : casoPublicoJson(c)),
  });
});

processosRouter.get("/:casoId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const caso = db.select().from(legalCases)
    .where(and(eq(legalCases.id, req.params.casoId), eq(legalCases.campaignId, campaignId))).get();
  if (!caso) return erro(res, 404, "processo_inexistente");
  const detalhe = isMestre(req) || envolvidoNaTx(db, campaignId, caso, req.usuario!.id);
  res.json({ processo: detalhe ? casoDetalheJson(caso) : casoPublicoJson(caso) });
});

// ------------------------------------------------------------- audiência
// POST /:casoId/audiencia — mestre agenda audiência: cria booking F1
// (resourceType='world_place', resourceId=tribunal) + status
// em_audiencia + data.audiencia_mundo_ms/booking_id.
processosRouter.post("/:casoId/audiencia", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = audienciaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashCaso(req.membership!.id, { caso: req.params.casoId, ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const caso = casoNaTx(tx, campaignId, req.params.casoId);
      const dataAtual = (caso.data ?? {}) as Record<string, unknown>;
      const aud = dataAtual.audiencia as { request_id?: string; payload_hash?: string } | undefined;
      if (d.requestId && aud?.request_id === d.requestId) {
        if (aud.payload_hash === hash) return { replay: true, caso };
        fail(409, "request_divergente");
      }
      const proximo = proximaTransicaoCaso(caso.status, "audiencia");
      if (!proximo) fail(409, "transicao_invalida");
      const lugar = lugarJudicialNaTx(tx, campaignId, d.placeId);
      if (!lugar) fail(404, "lugar_inexistente");
      if (lugar === "nao_judicial") fail(422, "lugar_nao_judicial");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const inicio = d.audienciaEmMundoMs ?? mundoMs + DIA_MUNDO_MS;
      const fim = inicio + (d.duracaoMinutos ?? 60) * 60 * 1000;
      // Slot de audiência = booking F1 no tribunal (resource world_place).
      // customerId: autor → réu-personagem → réu-empresa (customerType
      // coerente); sem partes aproveitáveis já foi barrado na criação.
      const customerType = caso.autorCharacterId ? "personagem" : caso.reuCharacterId ? "personagem" : "empresa";
      const customerId = caso.autorCharacterId ?? caso.reuCharacterId ?? caso.reuCompanyId!;
      const bookingId = crypto.randomUUID();
      const agora = new Date();
      tx.insert(bookings).values({
        id: bookingId, campaignId,
        requestId: d.requestId ? `audiencia:${caso.id}` : null,
        payloadHash: hash,
        resourceType: "world_place", resourceId: lugar.id,
        resourceLabel: `Audiência — ${caso.titulo}`,
        customerType, customerId,
        vagas: 1, capacidade: 1,
        startMundoMs: inicio, endMundoMs: fim,
        status: "confirmada",
        dados: { legal_case_id: caso.id, tipo: "audiencia" },
        dadosRestritos: false,
        createdAt: agora, updatedAt: agora,
      }).run();
      const data = {
        ...dataAtual,
        audiencia_booking_id: bookingId,
        audiencia_mundo_ms: inicio,
        ...(d.juizCharacterId ? { juiz_character_id: d.juizCharacterId } : {}),
        ...(d.requestId ? { audiencia: { request_id: d.requestId, payload_hash: hash } } : {}),
      };
      const upd = tx.update(legalCases).set({
        status: proximo, data, updatedAt: new Date(),
      }).where(and(eq(legalCases.id, caso.id), eq(legalCases.status, caso.status))).returning().all();
      if (!upd.length) fail(409, "transicao_invalida");
      eventoCaso(tx, campaignId, "justica.audiencia", upd[0]);
      auditNaTx(tx, req.usuario!.id, campaignId, "justica.audiencia", {
        casoId: caso.id, bookingId, placeId: lugar.id, inicioMundoMs: inicio,
      });
      return { replay: false, caso: upd[0] };
    });
    res.status(200).json({
      processo: casoDetalheJson(out.caso),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ------------------------------------------------------------- sentença
// POST /:casoId/sentenca — mestre profere (NPC-juiz registrado via
// juiz_character_id). Requer em_audiencia; efeitos NaTx: multa ledger
// réu→erário/autor fail-soft + pena_privativa no réu-personagem.
processosRouter.post("/:casoId/sentenca", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = sentencaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashCaso(req.membership!.id, { caso: req.params.casoId, ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const caso = casoNaTx(tx, campaignId, req.params.casoId);
      const dataAtual = (caso.data ?? {}) as Record<string, unknown>;
      const sent = dataAtual.sentenca as { request_id?: string; payload_hash?: string } | undefined;
      if (d.requestId && sent?.request_id === d.requestId) {
        if (sent.payload_hash === hash) return { replay: true, caso };
        fail(409, "request_divergente");
      }
      const proximo = proximaTransicaoCaso(caso.status, "sentenciar");
      if (!proximo) fail(409, "transicao_invalida");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const data = aplicarSentencaNaTx(tx, caso, {
        decisao: d.decisao,
        multaCents: d.multa_cents,
        penaMundoHoras: d.pena_mundo_horas,
        juizCharacterId: d.juiz_character_id,
      }, mundoMs, req.usuario!.id);
      if (d.requestId) data.sentenca = { request_id: d.requestId, payload_hash: hash };
      const upd = tx.update(legalCases).set({
        status: proximo, decisao: d.decisao,
        multaCents: d.multa_cents ?? null,
        penaMundoHoras: d.pena_mundo_horas ?? null,
        data, updatedAt: new Date(),
      }).where(and(eq(legalCases.id, caso.id), eq(legalCases.status, caso.status))).returning().all();
      if (!upd.length) fail(409, "transicao_invalida");
      eventoCaso(tx, campaignId, "justica.sentenca", upd[0]);
      auditNaTx(tx, req.usuario!.id, campaignId, "justica.sentenca", {
        casoId: caso.id, multaCents: d.multa_cents ?? null,
        penaMundoHoras: d.pena_mundo_horas ?? null,
        multaPendente: data.multa_pendente === true,
      });
      return { replay: false, caso: upd[0] };
    });
    res.status(200).json({
      processo: casoDetalheJson(out.caso),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ------------------------------------------------- cumprir / arquivar
function rotaVerbo(verbo: "cumprir" | "arquivar", acao: string) {
  return async (req: Request, res: Response) => {
    const campaignId = cid(req);
    const b = verboSchema.safeParse(req.body ?? {});
    if (!b.success) return erro(res, 400, "dados_invalidos");
    const d = b.data;
    const hash = d.requestId ? hashCaso(req.membership!.id, { caso: req.params.casoId, verbo, ...d }) : null;
    try {
      const out = db.transaction((tx) => {
        const caso = casoNaTx(tx, campaignId, req.params.casoId);
        const dataAtual = (caso.data ?? {}) as Record<string, unknown>;
        const marca = dataAtual[`${verbo}do` as "cumprido" | "arquivado"] as
          { request_id?: string; payload_hash?: string } | undefined;
        if (d.requestId && marca?.request_id === d.requestId) {
          if (marca.payload_hash === hash) return { replay: true, caso };
          fail(409, "request_divergente");
        }
        const proximo = proximaTransicaoCaso(caso.status, verbo);
        if (!proximo) fail(409, "transicao_invalida");
        const data = verbo === "cumprir"
          ? aplicarCumprimentoNaTx(tx, caso)
          : { ...dataAtual };
        if (verbo === "arquivar" && d.motivo) data.motivo_arquivamento = d.motivo;
        if (d.requestId) data[`${verbo}do`] = { request_id: d.requestId, payload_hash: hash };
        const upd = tx.update(legalCases).set({
          status: proximo, data, updatedAt: new Date(),
        }).where(and(eq(legalCases.id, caso.id), eq(legalCases.status, caso.status))).returning().all();
        if (!upd.length) fail(409, "transicao_invalida");
        eventoCaso(tx, campaignId, acao, upd[0]);
        auditNaTx(tx, req.usuario!.id, campaignId, acao, { casoId: caso.id, status: proximo });
        return { replay: false, caso: upd[0] };
      });
      res.status(200).json({
        processo: casoDetalheJson(out.caso),
        ...(out.replay ? { replay: true } : {}),
      });
    } catch (e) {
      const s = (e as { status?: number }).status;
      const msg = (e as Error).message;
      if (s === 404) return erro(res, 404, msg);
      if (s === 400) return erro(res, 400, msg);
      if (s === 409) return erro(res, 409, msg);
      if (s === 422) return erro(res, 422, msg);
      throw e;
    }
  };
}

processosRouter.post("/:casoId/cumprir", requirePapel("mestre"), rotaVerbo("cumprir", "justica.cumprida"));
processosRouter.post("/:casoId/arquivar", requirePapel("mestre"), rotaVerbo("arquivar", "justica.arquivada"));
