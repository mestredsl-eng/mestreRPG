// C-V2 (#411, contrato TG 7361594371): chamados de emergência —
// qualquer personagem no place (ou mestre) abre chamado; despacho de
// NPC empregado da empresa-operadora; resolução por ticks do relógio
// com rateio de custo fail-soft. Eventos civis públicos SANITIZADOS
// (sem descrição/custos — só em detalhe de envolvidos/mestre e
// audit_logs). Idempotência requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, emergencyCalls, memberships, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { reconciliarDespachosEncerradosNaTx } from "../lib/pol2-despacho.js";
import {
  celularPresenteNaTx, custoEmergenciaCentsNaTx, despacharEmergenciaNaTx,
  operadoraEmergenciaNaTx, ratearCustoEmergenciaNaTx, TIPOS_EMERGENCIA,
} from "../lib/emergencia.js";
import { passageiroDoUsuarioNaTx } from "../lib/corridas.js";
import { liberarDespachoIncendioNaTx, marcarIncendioEmCampoNaTx } from "../lib/resgate-despacho.js";
import { criarIncendioReportadoNaTx, definirEstadoIncendioNaTx } from "../lib/incendios.js";

const db = getDb();
export const emergenciaRouter = Router({ mergeParams: true });
emergenciaRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbLike = Tx | typeof db;
type CallRow = typeof emergencyCalls.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const createSchema = z.object({
  tipo: z.enum(TIPOS_EMERGENCIA),
  placeId: z.string().trim().min(1).max(200).optional(),
  characterId: z.string().trim().min(1).max(200).optional(),
  descricao: z.string().max(1000).optional(),
  cobrar_cidadao: z.boolean().optional(),
  /** Chamadas pelo aplicativo do telefone exigem posse real de celular. */
  origem: z.enum(["telefone"]).optional(),
  requestId: requestIdCampo,
}).strict();

const cancelarSchema = z.object({
  motivo: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashChamada(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

/** Evento civil PÚBLICO sanitizado — nunca descrição, custos ou ids
 *  de conta (valores só em audit_logs e no detalhe restrito). */
function eventoEmergencia(tx: Tx, campaignId: string, acao: string, call: CallRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao: acao as never,
    entidade: "emergency_call" as never,
    entidadeId: call.id,
    antes: null,
    depois: {
      status: call.status,
      tipo: call.tipo,
      placeId: call.placeId,
    },
  });
}

/** Projeção pública — fato do mundo, sem dados do chamador nem valores. */
function chamadaPublicaJson(c: CallRow) {
  return {
    id: c.id, tipo: c.tipo, status: c.status,
    placeId: c.placeId,
    despachadoParaTipo: c.despachadoParaTipo,
    abertoMundoMs: c.abertoMundoMs, fimMundoMs: c.fimMundoMs,
    createdAt: c.createdAt, updatedAt: c.updatedAt,
  };
}

/** Detalhe restrito a chamador/mestre — inclui descrição e custos. */
function chamadaDetalheJson(c: CallRow) {
  return {
    ...chamadaPublicaJson(c),
    characterId: c.characterId,
    despachadoParaId: c.despachadoParaId,
    custoCents: c.custoCents,
    cobrarCidadao: c.cobrarCidadao,
    descricao: c.descricao,
  };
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

function chamadaNaTx(tx: Tx, campaignId: string, callId: string): CallRow {
  const c = tx.select().from(emergencyCalls)
    .where(and(eq(emergencyCalls.id, callId), eq(emergencyCalls.campaignId, campaignId))).get();
  if (!c) fail(404, "chamada_inexistente");
  return c;
}

/** Chamador: personagem do usuário; mestre pode indicar qualquer
 *  personagem jogável da campanha (mesma régua do passageiro F9g). */
function chamadorNaTx(tx: Tx, campaignId: string, userId: string, characterId: string | undefined, mestre: boolean) {
  if (characterId && mestre) {
    const ch = tx.select().from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
    if (!ch || ch.isNpc || (ch.status !== "aprovada" && ch.status !== "reaberta")) return null;
    return ch;
  }
  return passageiroDoUsuarioNaTx(tx, campaignId, userId, characterId);
}

// ---------------------------------------------------------------- POST /
emergenciaRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = createSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  const hash = d.requestId ? hashChamada(membership.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(emergencyCalls)
          .where(and(eq(emergencyCalls.campaignId, campaignId), eq(emergencyCalls.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, call: ex };
          fail(409, "request_divergente");
        }
      }
      const chamador = chamadorNaTx(tx, campaignId, req.usuario!.id, d.characterId, isMestre(req));
      if (!chamador) fail(422, d.characterId ? "personagem_invalido" : "personagem_ambiguo");
      // Jogador sempre precisa ter um telefone real, mesmo que tente
      // chamar a rota diretamente omitindo origem. Mestre mantém a
      // possibilidade de registrar chamados narrativos sem aparelho.
      if (!isMestre(req) && !celularPresenteNaTx(tx, campaignId, chamador.id)) {
        fail(403, "celular_ausente");
      }
      const placeId = d.placeId ?? chamador.currentPlaceId;
      if (!placeId) fail(422, "local_nao_fixado");
      const place = tx.select().from(worldPlaces)
        .where(and(eq(worldPlaces.id, placeId), eq(worldPlaces.campaignId, campaignId))).get();
      if (!place || place.arquivado) fail(404, "lugar_inexistente");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      // Custo snapshot: operadora quando existe; sem operadora o
      // chamado ainda nasce (socorro manual/mestre resolve depois) —
      // custo null = sem valor inventado.
      const op = operadoraEmergenciaNaTx(tx, campaignId, d.tipo);
      const operadoraCompany = op !== "ausente" && op !== "ambigua" && op !== "sem_conta" ? op.company : null;
      const custoCents = operadoraCompany ? custoEmergenciaCentsNaTx(tx, campaignId, operadoraCompany, d.tipo) : null;
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(emergencyCalls).values({
        id, campaignId,
        placeId: place.id, characterId: chamador.id,
        tipo: d.tipo, status: "aberto",
        custoCents, cobrarCidadao: d.cobrar_cidadao ?? false,
        descricao: d.descricao ?? null,
        abertoMundoMs: mundoMs,
        requestId: d.requestId ?? null, payloadHash: hash,
        data: { custo_params_origem: operadoraCompany ? "operadora" : "campanha" },
        createdAt: agora, updatedAt: agora,
      }).run();
      let [call] = tx.select().from(emergencyCalls).where(eq(emergencyCalls.id, id)).all();
      if (d.tipo === "incendio") {
        criarIncendioReportadoNaTx(tx, call, mundoMs);
        [call] = tx.select().from(emergencyCalls).where(eq(emergencyCalls.id, id)).all();
      }
      eventoEmergencia(tx, campaignId, "emergencia.chamado", call);
      // Despacho imediato NaTx (mesmo padrão das corridas): operadora
      // ausente/ambígua/sem conta ou NPC ocupado → fica 'aberto' e o
      // hook do relógio tenta de novo a cada avanço.
      if (despacharEmergenciaNaTx(tx, call, mundoMs)) {
        [call] = tx.select().from(emergencyCalls).where(eq(emergencyCalls.id, id)).all();
        eventoEmergencia(tx, campaignId, "emergencia.despachado", call);
      }
      auditNaTx(tx, req.usuario!.id, campaignId, "emergencia.chamado", {
        callId: id, tipo: d.tipo, placeId: place.id,
        characterId: chamador.id, custoCents, status: call.status,
      });
      return { replay: false, call };
    });
    const detalhado = isMestre(req) || out.call.characterId != null &&
      personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id).includes(out.call.characterId);
    res.status(out.replay ? 200 : 201).json({
      chamada: out.replay || detalhado ? chamadaDetalheJson(out.call) : chamadaPublicaJson(out.call),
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

// ---------------------------------------------------------------- GETs
/** Elegibilidade telefônica independente do gate de Internet/Computador. */
emergenciaRouter.get("/telefone", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const characterId = typeof req.query.characterId === "string" ? req.query.characterId : undefined;
  if (!characterId) return erro(res, 400, "personagem_obrigatorio");
  const resultado = db.transaction((tx) => {
    const chamador = chamadorNaTx(tx, campaignId, req.usuario!.id, characterId, isMestre(req));
    if (!chamador) return null;
    return { disponivel: celularPresenteNaTx(tx, campaignId, chamador.id) };
  });
  if (!resultado) return erro(res, 403, "personagem_invalido");
  return res.json(resultado);
});

emergenciaRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(emergencyCalls)
    .where(eq(emergencyCalls.campaignId, campaignId)).all();
  const meus = personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id);
  res.json({
    chamadas: rows.map((c) => {
      const podeVerDetalhe = isMestre(req) ||
        (c.characterId != null && meus.includes(c.characterId));
      return podeVerDetalhe ? chamadaDetalheJson(c) : chamadaPublicaJson(c);
    }),
  });
});

emergenciaRouter.get("/:callId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const call = db.select().from(emergencyCalls)
    .where(and(eq(emergencyCalls.id, req.params.callId), eq(emergencyCalls.campaignId, campaignId))).get();
  if (!call) return erro(res, 404, "chamada_inexistente");
  const meus = personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id);
  const detalhe = isMestre(req) || (call.characterId != null && meus.includes(call.characterId));
  res.json({ chamada: detalhe ? chamadaDetalheJson(call) : chamadaPublicaJson(call) });
});

  operadoraEmergenciaNaTx, ratearCustoEmergenciaNaTx, TIPOS_EMERGENCIA,
import { liberarDespachoIncendioNaTx, marcarIncendioEmCampoNaTx } from "../lib/resgate-despacho.js";
const chegadaIncendioSchema = z.object({
  requestId: z.string().trim().min(8).max(100),
  motivo: z.string().max(500).optional(),
}).strict();

const resolverIncendioSchema = z.object({
  resultado: z.enum(["controlado", "falso_alarme", "encerrado_manual", "inconclusivo"]),
  motivo: z.string().trim().min(1).max(500),
  requestId: z.string().trim().min(8).max(100),
}).strict();

      // RESGATE-4 não cobra incêndio pela operadora genérica C-V2.
      // Tarifação de bombeiros será vinculada à operadora/base no contrato
      // de custos de combate, sem atribuir receita à empresa errada.
      const custoCents = d.tipo === "incendio" ? null
        : operadoraCompany ? custoEmergenciaCentsNaTx(tx, campaignId, operadoraCompany, d.tipo) : null;

// -------------------------------------------------------- chegada incêndio
// A API não estima ETA: o Mestre confirma a chegada da guarnição quando a
// operação realmente alcança a ocorrência no estado atual do mapa.
emergenciaRouter.post("/:callId/chegada", requirePapel("mestre"), (req, res) => {
  const parsed = chegadaIncendioSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const hash = hashChamada(req.membership!.id, { call: req.params.callId, ...d });

  try {
    const out = db.transaction((tx) => {
      const call = chamadaNaTx(tx, campaignId, req.params.callId);
      if (call.tipo !== "incendio") fail(409, "chamada_nao_e_incendio");
      const atualData = (call.data ?? {}) as Record<string, unknown>;
      const chegada = atualData.chegada as { request_id?: string; payload_hash?: string } | undefined;
      if (chegada?.request_id === d.requestId) {
        if (chegada.payload_hash !== hash) fail(409, "request_divergente");
        return { replay: true, call };
      }
      if (call.status !== "despachado") fail(409, "chamada_nao_aguarda_chegada");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const marcado = marcarIncendioEmCampoNaTx(tx, call, mundoMs);
      if (!marcado) fail(409, "despacho_indisponivel");
      tx.update(emergencyCalls).set({
        data: {
          ...((marcado.data ?? {}) as Record<string, unknown>),
          chegada: { request_id: d.requestId, payload_hash: hash, motivo: d.motivo ?? null },
        },
        updatedAt: new Date(),
      }).where(eq(emergencyCalls.id, call.id)).run();
      const final = tx.select().from(emergencyCalls).where(eq(emergencyCalls.id, call.id)).get()!;
      eventoEmergencia(tx, campaignId, "emergencia.em_campo", final);
      auditNaTx(tx, req.usuario!.id, campaignId, "resgate.incendio.chegada", {
        callId: call.id, motivo: d.motivo ?? null, mundoMs,
      });
      return { replay: false, call: final };
    });
    res.status(200).json({
      chamada: chamadaDetalheJson(out.call),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    const mensagem = (e as Error).message;
    if (status === 404 || status === 400 || status === 403 || status === 409 || status === 422) {
      return erro(res, status, mensagem);
    }
    throw e;
  }
});

// ------------------------------------------------------ resolver incêndio
// Encerramento manual e auditável até RESGATE-6 materializar o combate.
emergenciaRouter.post("/:callId/resolver", requirePapel("mestre"), (req, res) => {
  const parsed = resolverIncendioSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const hash = hashChamada(req.membership!.id, { call: req.params.callId, ...d });

  try {
    const out = db.transaction((tx) => {
      const call = chamadaNaTx(tx, campaignId, req.params.callId);
      if (call.tipo !== "incendio") fail(409, "chamada_nao_e_incendio");
      const atualData = (call.data ?? {}) as Record<string, unknown>;
      const resolucao = atualData.resolucao_incendio as
        { request_id?: string; payload_hash?: string } | undefined;
      if (resolucao?.request_id === d.requestId) {
        if (resolucao.payload_hash !== hash) fail(409, "request_divergente");
        return { replay: true, call };
      }
      if (!["despachado", "em_campo"].includes(call.status)) {
        fail(409, "incendio_nao_despachado_ou_ja_encerrado");
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const despachoId = liberarDespachoIncendioNaTx(
        tx, call, mundoMs, "concluido", d.resultado,
      );
      if (!despachoId) fail(409, "despacho_inexistente_ou_encerrado");

      const dados = {
        ...atualData,
        resolucao_incendio: {
          request_id: d.requestId, payload_hash: hash,
          resultado: d.resultado, motivo: d.motivo, mundo_ms: mundoMs,
        },
      };
      const atualizada = tx.update(emergencyCalls).set({
        status: "resolvido", fimMundoMs: mundoMs, data: dados, updatedAt: new Date(),
      }).where(and(
        eq(emergencyCalls.id, call.id),
        inArray(emergencyCalls.status, ["despachado", "em_campo"]),
      )).returning().all();
      if (!atualizada.length) fail(409, "chamada_encerrada");
      if (d.resultado === "controlado") {
        definirEstadoIncendioNaTx(tx, call, "contido", mundoMs, d.motivo);
      } else if (d.resultado === "falso_alarme") {
        definirEstadoIncendioNaTx(tx, call, "extinto", mundoMs, d.motivo);
      } else if (d.resultado === "encerrado_manual") {
        definirEstadoIncendioNaTx(tx, call, "encerrado", mundoMs, d.motivo);
      }
      ratearCustoEmergenciaNaTx(tx, atualizada[0], req.usuario!.id ?? null);
      const final = tx.select().from(emergencyCalls).where(eq(emergencyCalls.id, call.id)).get()!;
      eventoEmergencia(tx, campaignId, "emergencia.resolvido", final);
      auditNaTx(tx, req.usuario!.id, campaignId, "resgate.incendio.resolvido", {
        callId: call.id, despachoId, resultado: d.resultado,
        motivo: d.motivo, mundoMs,
      });
      return { replay: false, call: final, despachoId };
    });
    res.status(200).json({
      chamada: chamadaDetalheJson(out.call),
      despachoId: "despachoId" in out ? out.despachoId : null,
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    const mensagem = (e as Error).message;
    if (status === 404 || status === 400 || status === 403 || status === 409 || status === 422) {
      return erro(res, status, mensagem);
    }
    throw e;
  }
});

      if (call.tipo === "incendio") {
        liberarDespachoIncendioNaTx(tx, call, mundoMs, "cancelado", d.motivo ?? "cancelado");
      }

// ------------------------------------------------------------- cancelar
emergenciaRouter.post("/:callId/cancelar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = cancelarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const mestre = isMestre(req);
  const hash = d.requestId ? hashChamada(req.membership!.id, { call: req.params.callId, ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const call = chamadaNaTx(tx, campaignId, req.params.callId);
      if (d.requestId) {
        const canc = ((call.data ?? {}) as Record<string, unknown>).cancelamento as
          { request_id?: string; payload_hash?: string } | undefined;
        if (canc?.request_id === d.requestId) {
          if (canc.payload_hash === hash) return { replay: true, call };
          fail(409, "request_divergente");
        }
      }
      // Chamador ou mestre; chamada já encerrada → 409.
      const meus = personagensDoUsuarioNaTx(tx, campaignId, req.usuario!.id);
      const ehChamador = call.characterId != null && meus.includes(call.characterId);
      if (!mestre && !ehChamador) fail(403, "sem_papel_chamador");
      if (!["aberto", "despachado", "em_campo"].includes(call.status)) fail(409, "chamada_encerrada");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const data = {
        ...((call.data ?? {}) as Record<string, unknown>),
        ...(d.requestId ? { cancelamento: { request_id: d.requestId, payload_hash: hash } } : {}),
        ...(d.motivo ? { motivo_cancelamento: d.motivo } : {}),
      };
      const upd = tx.update(emergencyCalls).set({
        status: "cancelado", fimMundoMs: mundoMs, data, updatedAt: new Date(),
      }).where(and(eq(emergencyCalls.id, call.id), inArray(emergencyCalls.status, ["aberto", "despachado", "em_campo"]))).returning().all();
      if (!upd.length) fail(409, "chamada_encerrada");
      eventoEmergencia(tx, campaignId, "emergencia.cancelado", upd[0]);
      // Libera equipes policiais na mesma transação da chamada cancelada.
      reconciliarDespachosEncerradosNaTx(tx, campaignId, mundoMs);
      auditNaTx(tx, req.usuario!.id, campaignId, "emergencia.cancelada", {
        callId: call.id, status: "cancelado", motivo: d.motivo ?? null,
      });
      return { replay: false, call: upd[0] };
    });
    const meus = personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id);
    const detalhe = isMestre(req) || (out.call.characterId != null && meus.includes(out.call.characterId));
    res.status(200).json({
      chamada: out.replay || detalhe ? chamadaDetalheJson(out.call) : chamadaPublicaJson(out.call),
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
